import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import type { TcpContext } from '@nestjs/microservices';
import {
  TicketingLedgerRoutingAreaResultV3Schema, verifyTicketingLedgerAdmissionV3, type TicketingLedgerAdmissionRequestV3,
} from '@veyviz/contracts/dist/ticketing-ledger-admission-v3';
import { ruleEpisodeHash } from '@veyviz/contracts/dist/rule-episode-v1';
import { TICKETING_OPEN_RESERVATION_V3, verifyTicketingOpenReadV3 } from '@veyviz/contracts/dist/ticketing-open-reservation-v3';
import { isLedgerTicketingTlsContext } from '../ticketing-ledger-transport';

const readTokenFile = (path: string) => readFileSync(path, 'utf8');

function ticketingLedgerKey(context: TcpContext | undefined, env: NodeJS.ProcessEnv, readKey: (path: string) => string) {
  const tokenFile = env.LEDGER_FACT_INTERNAL_TOKEN_FILE?.trim();
  if (env.TICKETING_GROUP_ROUTING_ENABLED !== 'true' || !tokenFile || !env.TICKETING_STAFF_GROUPS_TENANT_ID ||
      !isLedgerTicketingTlsContext(context, env)) return null;
  try {
    return readKey(tokenFile).trim() || null;
  } catch {
    return null;
  }
}

export function readTicketingLedgerAdmissionV3(
  envelope: unknown,
  command: TicketingLedgerAdmissionRequestV3['command'],
  context: TcpContext | undefined,
  env: NodeJS.ProcessEnv = process.env,
  readKey = readTokenFile,
): TicketingLedgerAdmissionRequestV3 | null {
  const key = ticketingLedgerKey(context, env, readKey);
  const request = key ? verifyTicketingLedgerAdmissionV3(envelope, command, key) : null;
  return request?.tenantId === env.TICKETING_STAFF_GROUPS_TENANT_ID ? request : null;
}

export function readTicketingLedgerOpenLookupV3(envelope: unknown, context: TcpContext | undefined, env = process.env, readKey = readTokenFile) {
  const key = ticketingLedgerKey(context, env, readKey);
  const lookup = key ? verifyTicketingOpenReadV3(envelope, TICKETING_OPEN_RESERVATION_V3.readOutcome.command, key) : null;
  return lookup?.tenantId === env.TICKETING_STAFF_GROUPS_TENANT_ID ? lookup : null;
}

export function signTicketingLedgerRoutingAreaForIam(raw: unknown, context: TcpContext | undefined, env = process.env, readKey = readTokenFile, now = Date.now()) {
  const parsed = TicketingLedgerRoutingAreaResultV3Schema.safeParse(raw);
  if (!parsed.success || !parsed.data.available || !parsed.data.registryIds.includes(parsed.data.registryId)) return null;
  const keyFile = env.LEDGER_IAM_ROUTING_AREA_TOKEN_FILE?.trim();
  if (env.TICKETING_LEDGER_IAM_ROUTING_AREA_ASSERTION_ENABLED !== 'true' ||
      env.TICKETING_STAFF_GROUPS_TENANT_ID !== parsed.data.tenantId || !keyFile ||
      keyFile === env.LEDGER_FACT_INTERNAL_TOKEN_FILE?.trim() || !Number.isSafeInteger(now) || now < 0 ||
      !Number.isSafeInteger(now + 30_000)) return null;
  const alertsKey = ticketingLedgerKey(context, env, readKey);
  if (!alertsKey) return null;
  let key: string;
  try { key = readKey(keyFile).trim(); } catch { return null; }
  if (Buffer.byteLength(key) < 32 || key === alertsKey) return null;

  const { tenantId, siteId, areaId, registryId, revision, active } = parsed.data;
  const fact = { tenantId, siteId, areaId, registryId, revision, active };
  const issuedAt = now;
  const expiresAt = issuedAt + 30_000;
  const mac = createHmac('sha256', key).update(JSON.stringify([
    'veyviz.staff-group-routing.v3', 'operations.ledger.areas.routing-fact.attest.v3', 'operations-ledger-to-iam',
    issuedAt, expiresAt, ruleEpisodeHash(fact),
  ])).digest('hex');
  return { fact, proof: { issuedAt, expiresAt, mac } };
}
