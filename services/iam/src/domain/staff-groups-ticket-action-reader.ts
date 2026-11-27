import { createHmac, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { TLSSocket } from 'node:tls';
import { TcpContext } from '@nestjs/microservices';
import { ruleEpisodeHash } from '@veyviz/contracts/dist/rule-episode-v1';
import { z } from 'zod';
import { actionEligibilityRequestV3 } from './staff-groups.service';

const command = 'iam.staff-groups.ticket-action-eligibility.v3';
const purpose = 'api-gateway-core-to-iam:ticket-action-eligibility:v3';
const timestamp = z.number().int().nonnegative().safe();
const envelope = z.object({
  request: actionEligibilityRequestV3,
  proof: z.object({
    purpose: z.literal(purpose), issuedAt: timestamp, expiresAt: timestamp,
    mac: z.string().regex(/^[a-f0-9]{64}$/),
  }).strict(),
}).strict();

export function verifyTicketActionEligibilityCarrier(raw: unknown, context: TcpContext | undefined,
  env: NodeJS.ProcessEnv = process.env, readKey = (file: string) => readFileSync(file, 'utf8'), now = Date.now()) {
  const file = env.GATEWAY_IAM_TICKET_ACTION_TOKEN_FILE?.trim();
  const socket = context instanceof TcpContext ? context.getSocketRef()?.netSocket : undefined;
  const port = Number(env.IAM_PORT?.trim() || 7013);
  if (env.TICKETING_GROUP_ROUTING_ENABLED !== 'true' || !file || !(socket instanceof TLSSocket) ||
      !socket.encrypted || socket.localPort !== port) return null;

  const parsed = envelope.safeParse(raw);
  if (!parsed.success) return null;
  const { request, proof: { issuedAt, expiresAt, mac } } = parsed.data;
  const { scope: { tenantId, actorId }, sid, jti, sourceIp } = request;
  if (tenantId !== env.TICKETING_STAFF_GROUPS_TENANT_ID || (!sid && !jti) ||
      issuedAt > now || expiresAt <= now || expiresAt - issuedAt > 15_000) return null;

  const otherFiles = [env.IAM_INTERNAL_SERVICE_TOKEN_FILE, env.INTERNAL_SERVICE_TOKEN_FILE, env.IAM_TASK_ROLE_READER_TOKEN_FILE,
    env.ALERTS_IAM_STAFF_GROUP_ROUTING_TOKEN_FILE, env.LEDGER_IAM_ROUTING_AREA_TOKEN_FILE,
    env.COMMAND_TOWER_LEDGER_IAM_TOKEN_FILE, env.IAM_AUTHORIZATION_SNAPSHOT_SIGNING_SECRET_FILE,
    env.IAM_LIVE_READER_SECURITY_SIGNING_SECRET_FILE, env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE,
  ].map(value => value?.trim()).filter((value): value is string => Boolean(value));
  if (otherFiles.includes(file)) return null;
  const bindingDigest = ruleEpisodeHash(request);
  try {
    const key = readKey(file).trim();
    const otherKeys = [env.IAM_INTERNAL_SERVICE_TOKEN, env.INTERNAL_SERVICE_TOKEN, env.IAM_AUTHORIZATION_SNAPSHOT_SIGNING_SECRET,
      env.IAM_LIVE_READER_SECURITY_SIGNING_SECRET, env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN];
    if (Buffer.byteLength(key) < 32 || otherKeys.some(other => other?.trim() === key) ||
        otherFiles.some(other => readKey(other).trim() === key)) return null;
    const expected = createHmac('sha256', key)
      .update(JSON.stringify([purpose, command, issuedAt, expiresAt, bindingDigest])).digest();
    if (!timingSafeEqual(expected, Buffer.from(mac, 'hex'))) return null;
  } catch {
    return null;
  }
  return { actor: { tenantId, principalId: actorId, sid, jti, sourceIp }, request, bindingDigest, issuedAt, expiresAt };
}
