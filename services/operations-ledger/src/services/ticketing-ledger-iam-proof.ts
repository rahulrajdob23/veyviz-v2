import { createHmac } from 'node:crypto';
import { ruleEpisodeHash } from '@veyviz/contracts/dist/rule-episode-v1';
import { STAFF_GROUP_COMMANDS } from '@veyviz/contracts/dist/staff-group-v1';

export function signLedgerIamRoutingProof(
  purpose: 'operations.ledger.areas.routing-fact.attest.v3' | typeof STAFF_GROUP_COMMANDS.resolveActiveMembers,
  value: unknown,
  key: string,
  issuedAt: number,
) {
  const expiresAt = issuedAt + 30_000;
  const mac = createHmac('sha256', key).update(JSON.stringify([
    'veyviz.staff-group-routing.v3', purpose, 'operations-ledger-to-iam',
    issuedAt, expiresAt, ruleEpisodeHash(value),
  ])).digest('hex');
  return { issuedAt, expiresAt, mac };
}
