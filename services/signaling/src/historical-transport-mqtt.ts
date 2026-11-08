import { isDeepStrictEqual } from 'node:util';
import { connectorOfferTopic, parseConnectorTopic } from './connector-mqtt-routing.js';
import { HistoricalTransportError, type HistoricalTransportRequest } from './historical-transport.js';

type Pending = { request: HistoricalTransportRequest; operation: 'offer' | 'session'; resolve(value: Record<string, unknown>): void; reject(error: Error): void; release(): void };
type MqttPort = {
  connected: boolean;
  publish(topic: string, payload: string, options: { qos: 1; retain: false; properties: { messageExpiryInterval: number } }, callback: (error?: Error | null) => void): unknown;
};
const key = (request: HistoricalTransportRequest) => JSON.stringify([
  request.command.binding.tenantId, request.command.binding.agentId, request.command.binding.cameraId,
  request.command.sessionId, request.command.commandId, request.command.revision, request.route,
]);

/** Separate correlation space prevents historical answers from settling a Live offer. */
export class HistoricalMqttTransport {
  private readonly pending = new Map<string, Pending>();
  constructor(private readonly mqtt: () => MqttPort, private readonly timeoutMs = 10_000) {}
  dispatch(operation: 'offer' | 'session', request: HistoricalTransportRequest, signal?: AbortSignal): Promise<Record<string, unknown>> {
    const client = this.mqtt(), id = key(request), command = request.command;
    if (!client.connected) return Promise.reject(new HistoricalTransportError(503, 'historical_source_unavailable'));
    if (signal?.aborted) return Promise.reject(new HistoricalTransportError(499, 'cancelled'));
    if (this.pending.has(id)) return Promise.reject(new HistoricalTransportError(409, 'historical_command_pending'));
    const remaining = Math.min(command.expiresAt, command.action === 'close' ? command.expiresAt : command.leaseExpiresAt) - Date.now();
    if (remaining <= 0) return Promise.reject(new HistoricalTransportError(403, 'historical_grant_expired'));
    let topic: string;
    try { topic = connectorOfferTopic(command.binding.tenantId, { agentId: command.binding.agentId, cameraId: command.binding.cameraId, scope: 'camera' }); }
    catch { return Promise.reject(new HistoricalTransportError(400, 'historical_target_invalid')); }
    return new Promise((resolve, reject) => {
      const finish = (error?: Error, result?: Record<string, unknown>) => {
        const pending = this.pending.get(id);
        if (!pending) return;
        this.pending.delete(id);
        pending.release();
        if (error) reject(error); else resolve(result!);
      };
      const cancel = () => finish(new HistoricalTransportError(499, 'cancelled'));
      const timer = setTimeout(() => finish(new HistoricalTransportError(504, 'historical_offer_timeout')), Math.min(this.timeoutMs, remaining));
      this.pending.set(id, {
        request, operation, resolve: result => finish(undefined, result), reject: error => finish(error),
        release: () => { clearTimeout(timer); signal?.removeEventListener('abort', cancel); },
      });
      signal?.addEventListener('abort', cancel, { once: true });
      const payload = { command, access: request.access, route: request.route, ...(operation === 'offer' ? { sdp: request.sdp } : {}) };
      try {
        client.publish(topic, JSON.stringify(payload), { qos: 1, retain: false, properties: { messageExpiryInterval: Math.max(1, Math.min(30, Math.ceil(remaining / 1000))) } }, error => {
          if (error) finish(new HistoricalTransportError(503, 'historical_source_unavailable'));
        });
      } catch { finish(new HistoricalTransportError(503, 'historical_source_unavailable')); }
    });
  }

  /** True means this is a historical answer, including stale/mismatched answers that must not reach Live. */
  onAnswer(topic: string, bytes: Buffer): boolean {
    if (bytes.length > 131072) return false;
    let value: Record<string, unknown>;
    try { value = JSON.parse(bytes.toString('utf8')); }
    catch { return false; }
    if (!value || typeof value !== 'object' || !value.commandId || !value.binding) return false;
    const parsed = parseConnectorTopic(topic);
    if (!parsed || parsed.scope !== 'camera' || parsed.leaf !== 'webrtc/answer') return true;
    const id = JSON.stringify([parsed.tenantId, parsed.agentId, parsed.cameraId, value.sessionId, value.commandId, value.revision, value.route]);
    const pending = this.pending.get(id);
    if (!pending) return true;
    const command = pending.request.command;
    if (!isDeepStrictEqual(value.binding, command.binding) || value.tenantId !== parsed.tenantId || value.agentId !== parsed.agentId || value.cameraId !== parsed.cameraId ||
        Date.now() >= command.expiresAt || command.action !== 'close' && Date.now() >= command.leaseExpiresAt) return true;
    const expectedStates = command.action === 'close' ? ['closed'] : command.action === 'pause' ? ['paused'] : ['seek', 'rate'].includes(command.action) ? ['positioned'] : command.action === 'renew' ? ['opened', 'paused'] : ['opened'];
    if (value.error || !expectedStates.includes(String(value.state)) || value.readerClosed !== (command.action === 'close') || value.reason !== 'none') {
      pending.reject(new HistoricalTransportError(503, 'historical_source_refused'));
      return true;
    }
    if (pending.operation === 'offer') {
      if (typeof value.sdp !== 'string' || !value.sdp.startsWith('v=') || Buffer.byteLength(value.sdp) > 65536) {
        pending.reject(new HistoricalTransportError(503, 'historical_answer_invalid'));
        return true;
      }
      pending.resolve({ answer: { type: 'answer', sdp: value.sdp }, route: pending.request.route });
    } else pending.resolve({ accepted: true, sessionId: command.sessionId, commandId: command.commandId, revision: command.revision, route: pending.request.route });
    return true;
  }
  close() {
    for (const pending of [...this.pending.values()]) pending.reject(new HistoricalTransportError(503, 'historical_transport_unavailable'));
  }
}
