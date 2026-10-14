import type { IncomingMessage, ServerResponse } from 'node:http';
import type { IClientPublishOptions } from 'mqtt';
import {
  AiWakeNoticeSchema,
  AI_WAKE_MAX_BYTES,
  AI_WAKE_MQTT_OPTIONS,
  buildAiWakeTopic,
} from '@veyviz/contracts';

export const AI_WAKE_BRIDGE_MAX_BYTES = 4096;
export function buildAiWakePublish(raw: unknown, nowMs = Date.now()) {
  if (
    !raw ||
    typeof raw !== 'object' ||
    Array.isArray(raw) ||
    Object.keys(raw).some((k) => !['tenantId', 'topic', 'notice'].includes(k))
  )
    throw new Error('invalid AI wake envelope');
  const value = raw as Record<string, unknown>;
  const notice = AiWakeNoticeSchema.parse(value.notice);
  const { tenantId, connectorAgentId, serviceClientId } = notice;
  const topic = buildAiWakeTopic({ tenantId, connectorAgentId, serviceClientId });
  const payload = JSON.stringify(notice);
  if (
    !Number.isFinite(nowMs) ||
    value.tenantId !== tenantId ||
    value.topic !== topic ||
    Buffer.byteLength(payload, 'utf8') > AI_WAKE_MAX_BYTES ||
    Date.parse(notice.createdAt) > nowMs ||
    Date.parse(notice.expiresAt) <= nowMs
  )
    throw new Error('invalid AI wake route or time');
  return { topic, payload, notice, noticeId: notice.noticeId, options: AI_WAKE_MQTT_OPTIONS };
}

/** Existing authenticated Hub caller owns current-association authorization; payload cannot grant it. */
export async function handleAiWakePublish(
  req: IncomingMessage,
  res: ServerResponse,
  input: {
    enabled: boolean;
    authorized: boolean;
    topologyOnly?: boolean;
    publish: (topic: string, payload: string, options: IClientPublishOptions) => Promise<void>;
    nowMs?: number;
  },
) {
  const reply = (status: number, body: Record<string, unknown>) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  if (!input.authorized) {
    req.resume();
    reply(403, { error: 'internal token required' });
    return;
  }
  if (!input.enabled) {
    req.resume();
    reply(503, { error: 'AI wake publication disabled' });
    return;
  }
  const chunks: Buffer[] = [];
  let length = 0;
  try {
    for await (const chunk of req) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      length += bytes.byteLength;
      if (length > AI_WAKE_BRIDGE_MAX_BYTES) {
        reply(413, { error: 'AI wake envelope too large' });
        return;
      }
      chunks.push(bytes);
    }
    const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
    const message = buildAiWakePublish(JSON.parse(text), input.nowMs);
    if (
      input.topologyOnly &&
      (message.notice.kind !== 'ai.sync.changed' ||
        !['topology', 'watchlist'].includes(message.notice.family))
    ) {
      reply(503, { error: 'AI wake family disabled' });
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        input.publish(message.topic, message.payload, message.options),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('AI wake publish timeout')), 2000);
        }),
      ]);
    } catch {
      reply(503, { error: 'AI wake broker unavailable' });
      return;
    } finally {
      if (timer) clearTimeout(timer);
    }
    reply(200, { accepted: true, noticeId: message.noticeId });
  } catch {
    if (!res.writableEnded) reply(400, { error: 'invalid AI wake request' });
  }
}
