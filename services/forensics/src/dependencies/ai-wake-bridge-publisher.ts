import { ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { AiWakeNoticeSchema, AiClientWakeSchema, AI_WAKE_MAX_BYTES, buildAiWakeTopic } from '@veyviz/contracts';
import { existsSync, readFileSync } from 'node:fs';
import { forensicsAiInboxEnabled } from '../common/ai-service-deployment-mode';

const APPROVED_BRIDGE_BASES = new Set([
  'http://mqtt-bridge:4000',
  'https://mqtt-bridge:4443',
  'https://mqtt-bridge-tls:4443',
]);

/** Caller must recheck the authoritative current association immediately before invoking this port. */
export async function publishAiWakeToBridge(
  tenantId: string,
  payload: Record<string, unknown>,
  fetchImpl: typeof fetch = fetch,
) {
  if (!forensicsAiInboxEnabled())
    throw new ServiceUnavailableException('AI wake transport is disabled');
  if (
    Object.keys(payload).some((key) => !['tenantId', 'topic', 'notice'].includes(key)) ||
    payload.tenantId !== tenantId
  )
    throw new ForbiddenException('AI wake envelope mismatch');
  const notice = AiWakeNoticeSchema.parse(payload.notice);
  const { connectorAgentId, serviceClientId } = notice;
  const topic = buildAiWakeTopic({ tenantId, connectorAgentId, serviceClientId });
  const serialized = JSON.stringify(notice);
  const now = Date.now();
  if (
    notice.tenantId !== tenantId ||
    payload.topic !== topic ||
    Buffer.byteLength(serialized, 'utf8') > AI_WAKE_MAX_BYTES ||
    Date.parse(notice.createdAt) > now ||
    Date.parse(notice.expiresAt) <= now
  )
    throw new ForbiddenException('AI wake notice invalid');
  return submitNoticeToBridge('/bridge/ai-notices', JSON.stringify({ tenantId, topic, notice }), notice.noticeId, fetchImpl);
}

export async function publishAiClientWakeToBridge(
  tenantId: string,
  payload: Record<string, unknown>,
  fetchImpl: typeof fetch = fetch,
) {
  if (!forensicsAiInboxEnabled())
    throw new ServiceUnavailableException('AI wake transport is disabled');
  const notice = AiClientWakeSchema.parse(payload);
  const serialized = JSON.stringify(notice);
  const now = Date.now();
  if (notice.tenantId !== tenantId || notice.family !== 'forensics' ||
      Buffer.byteLength(serialized, 'utf8') > AI_WAKE_MAX_BYTES ||
      Date.parse(notice.createdAt) > now || Date.parse(notice.expiresAt) <= now)
    throw new ForbiddenException('Forensics client wake notice invalid');
  return submitNoticeToBridge('/bridge/ai-client-notices', serialized, notice.noticeId, fetchImpl);
}

async function submitNoticeToBridge(pathname: string, serialized: string, noticeId: string, fetchImpl: typeof fetch) {
  const base = (
    process.env.MQTT_BRIDGE_INTERNAL_BASE?.trim() ||
    process.env.MQTT_BRIDGE_API_BASE?.trim() ||
    'http://mqtt-bridge:4000'
  ).replace(/\/$/, '');
  if (!APPROVED_BRIDGE_BASES.has(base))
    throw new ServiceUnavailableException('AI wake bridge target is not approved');
  const path = process.env.MQTT_BRIDGE_INBOUND_INTERNAL_SERVICE_TOKEN_FILE?.trim();
  const token =
    process.env.MQTT_BRIDGE_INBOUND_INTERNAL_SERVICE_TOKEN?.trim() ||
    (path && existsSync(path) ? readFileSync(path, 'utf8').trim() : '');
  if (!token) throw new ServiceUnavailableException('AI wake bridge credential is unavailable');
  let response: Response;
  try {
    response = await fetchImpl(`${base}${pathname}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-token': token },
      body: serialized,
      redirect: 'error',
      signal: AbortSignal.timeout(3000),
      cache: 'no-store',
    });
  } catch {
    throw new ServiceUnavailableException('AI wake bridge is unavailable');
  }
  if (!response.ok) throw new ServiceUnavailableException('AI wake bridge refused publication');
  const reply = (await response.json().catch(() => null)) as {
    accepted?: unknown;
    noticeId?: unknown;
  } | null;
  if (reply?.accepted !== true || reply.noticeId !== noticeId)
    throw new ServiceUnavailableException('AI wake bridge acknowledgement invalid');
  return { data: { accepted: true, noticeId } };
}
