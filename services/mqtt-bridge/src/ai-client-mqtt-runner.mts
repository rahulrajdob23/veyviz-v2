import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { AiClientWakeSchema, type AiClientNoticeRecord } from '@veyviz/contracts';
import { createAiClientMqtt } from './ai-client-mqtt.mjs';

function required(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

async function main() {
  const gateway = required('API_GATEWAY_BASE').replace(/\/$/, '');
  const token = readFileSync(required('INTERNAL_SERVICE_TOKEN_FILE'), 'utf8').trim();
  const inbound = readFileSync(required('MQTT_BRIDGE_INBOUND_INTERNAL_SERVICE_TOKEN_FILE'), 'utf8').trim();
  if (!token || !inbound) throw new Error('AI MQTT internal credentials unavailable');
  const port = Number(required('AI_CLIENT_MQTT_LISTEN_PORT'));
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || port === 4000)
    throw new Error('Invalid isolated AI MQTT port');

  const post = async (endpoint: 'mqtt-grant' | 'mqtt-notices', body: unknown): Promise<unknown> => {
    const result = await fetch(`${gateway}/api/service-clients/internal/ai-delivery/${endpoint}`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-internal-token': token },
      body: JSON.stringify(body), signal: AbortSignal.timeout(3000), redirect: 'error',
    });
    if (!result.ok) throw new Error('AI MQTT owner authorization unavailable');
    return (await result.json() as { data?: unknown }).data;
  };

  const broker = await createAiClientMqtt({
    ca: readFileSync(required('AI_CLIENT_MQTT_CA_FILE')),
    cert: readFileSync(required('AI_CLIENT_MQTT_CERT_FILE')),
    key: readFileSync(required('AI_CLIENT_MQTT_KEY_FILE')),
  }, (peer) => post('mqtt-grant', peer), Number(required('AI_CLIENT_MQTT_RECHECK_MS')));
  broker.server.listen(port, '0.0.0.0');
  await once(broker.server, 'listening');

  const api = createServer(async (request, response) => {
    const reply = (status: number, body: unknown) => {
      response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      response.end(JSON.stringify(body));
    };
    if (request.method === 'GET' && request.url === '/healthz') {
      reply(broker.server.listening ? 200 : 503, { ready: broker.server.listening });
      return;
    }
    if (request.method !== 'POST' || request.url !== '/bridge/ai-client-notices' || request.headers['x-internal-token'] !== inbound) {
      request.resume();
      reply(403, { error: 'AI MQTT internal publication required' });
      return;
    }
    try {
      const chunks: Buffer[] = [];
      let bytes = 0;
      for await (const piece of request) {
        const chunk = Buffer.from(piece);
        bytes += chunk.length;
        if (bytes > 4096) {
          reply(413, { error: 'AI MQTT notice too large' });
          return;
        }
        chunks.push(chunk);
      }
      const notice = AiClientWakeSchema.parse(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      const record = async (stage: AiClientNoticeRecord['stage']) => {
        const value = await post('mqtt-notices', { notice, stage }) as { noticeId?: string; stage?: string } | undefined;
        if (value?.noticeId !== notice.noticeId || value.stage !== stage) throw new Error('AI MQTT owner receipt mismatch');
      };
      await record('publishing');
      let accepted;
      try {
        accepted = await broker.publish(notice);
      } catch (error) {
        await record('failed');
        throw error;
      }
      await record('broker_accepted');
      reply(200, accepted);
    } catch {
      if (!response.writableEnded) reply(503, { error: 'AI MQTT notice acceptance unavailable' });
    }
  });
  api.listen(4000, '0.0.0.0');
  await once(api, 'listening');
  process.once('SIGTERM', () => { api.close(); void broker.close(); });
}

main().catch(() => {
  console.error('Isolated AI MQTT listener startup failed');
  process.exit(1);
});
