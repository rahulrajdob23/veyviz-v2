import { createHmac, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ref } from '@veyviz/contracts/dist/response-policy-v1';
import { ruleEpisodeHash } from '@veyviz/contracts/dist/rule-episode-v1';
import { z } from 'zod';

export const STAFF_GROUP_ROUTING_READ = 'iam.staff-groups.routing-fact.read.v3';
const areaPurpose = 'operations.ledger.areas.routing-fact.attest.v3';
const exactRef = ref.refine(value => !/[*?]/.test(value) && !/^(all|any)$/i.test(value));
const revision = ref.refine(value => /^ledger-area:[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value));
const timestamp = z.number().int().nonnegative().safe();
const proof = z.object({ issuedAt: timestamp, expiresAt: timestamp, mac: z.string().length(64).regex(/^[a-f0-9]+$/) }).strict();
const area = z.object({ tenantId: exactRef, siteId: exactRef, areaId: exactRef, registryId: exactRef,
  revision, active: z.literal(true) }).strict();
const body = area.omit({ revision: true, active: true }).extend({
  areaRevision: revision, groupId: exactRef, expectedRevision: z.number().int().positive().safe(),
}).strict();
const envelope = z.object({
  request: body,
  ledgerArea: z.object({ fact: area, proof }).strict(),
  proof,
}).strict();

function validProof(key: string, purpose: string, direction: string, value: unknown, signature: z.infer<typeof proof>, now: number) {
  const { issuedAt, expiresAt, mac } = signature;
  if (issuedAt > now + 5_000 || expiresAt <= now || expiresAt <= issuedAt || expiresAt - issuedAt > 30_000) return false;
  const expected = createHmac('sha256', key).update(JSON.stringify([
    'veyviz.staff-group-routing.v3', purpose, direction, issuedAt, expiresAt, ruleEpisodeHash(value),
  ])).digest();
  return timingSafeEqual(expected, Buffer.from(mac, 'hex'));
}

export function verifyStaffGroupRoutingRead(raw: unknown, now = Date.now()) {
  const alertsFile = process.env.ALERTS_IAM_STAFF_GROUP_ROUTING_TOKEN_FILE?.trim();
  const ledgerFile = process.env.LEDGER_IAM_ROUTING_AREA_TOKEN_FILE?.trim();
  if (process.env.TICKETING_STAFF_GROUPS_ROUTING_FACT_READ_ENABLED !== 'true' ||
      process.env.TICKETING_GROUP_ROUTING_ENABLED !== 'true' || process.env.IAM_SERVICE_TLS_ENABLED !== 'true' ||
      !alertsFile || !ledgerFile || alertsFile === ledgerFile) return null;

  const parsed = envelope.safeParse(raw);
  if (!parsed.success) return null;
  const { request, ledgerArea, proof: alertsProof } = parsed.data;
  const { fact, proof: ledgerProof } = ledgerArea;
  if (request.tenantId !== process.env.TICKETING_STAFF_GROUPS_TENANT_ID || request.tenantId !== fact.tenantId ||
      request.siteId !== fact.siteId || request.areaId !== fact.areaId || request.registryId !== fact.registryId ||
      request.areaRevision !== fact.revision) return null;

  let alertsKey: string;
  let ledgerKey: string;
  try {
    alertsKey = readFileSync(alertsFile, 'utf8').trim();
    ledgerKey = readFileSync(ledgerFile, 'utf8').trim();
  } catch { return null; }
  if (Buffer.byteLength(alertsKey) < 32 || Buffer.byteLength(ledgerKey) < 32 || alertsKey === ledgerKey ||
      !validProof(alertsKey, STAFF_GROUP_ROUTING_READ, 'alerts-to-iam', { request, ledgerArea }, alertsProof, now) ||
      !validProof(ledgerKey, areaPurpose, 'operations-ledger-to-iam', fact, ledgerProof, now)) return null;
  return { request, fact };
}
