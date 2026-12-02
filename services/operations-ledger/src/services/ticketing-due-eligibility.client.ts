import { readFileSync } from 'node:fs';
import {
  STAFF_GROUP_COMMANDS, StaffGroupResolveMembersBodySchema, StaffGroupResolveMembersResultSchema,
} from '@veyviz/contracts/dist/staff-group-v1';
import { ref } from '@veyviz/contracts/dist/response-policy-v1';
import { TicketingLedgerRoutingAreaResultV3Schema } from '@veyviz/contracts/dist/ticketing-ledger-admission-v3';
import { firstValueFrom, timeout } from 'rxjs';
import { z } from 'zod';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import type { OperationsLedgerDomainService } from '../domain/operations-ledger-domain.service';
import { signLedgerIamRoutingProof } from './ticketing-ledger-iam-proof';

const exactRef = ref.refine(value => !/[*?]/.test(value) && !/^(all|any)$/i.test(value));
const areaRevision = ref.refine(value => /^ledger-area:[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value));
const roleIds = z.array(exactRef).min(1).max(16);
const timestamp = z.number().int().nonnegative().safe();
const dueEligibilityInput = z.object({
  eligibility: z.object({
    tenantId: exactRef,
    areaRevision,
    expectedRevision: z.number().int().positive().safe(),
    request: StaffGroupResolveMembersBodySchema.extend({
      siteId: exactRef, areaId: exactRef, registryId: exactRef, groupId: exactRef, workflowId: exactRef,
    }),
    transitionRoles: z.object({ accept: roleIds, attend: roleIds, resolve: roleIds }).strict(),
  }).strict(),
  due: z.object({
    eventId: exactRef, cycleId: exactRef, eventVersion: z.number().int().positive().safe(),
    acceptanceDueAt: timestamp, sweepAsOf: timestamp,
  }).strict(),
}).strict();

type AreaOwner = Pick<OperationsLedgerDomainService, 'readTicketingRoutingAreaFactV3'>;

export async function readTicketingDueStaffEligibility(raw: unknown, areas: AreaOwner) {
  const parsed = dueEligibilityInput.safeParse(raw);
  if (!parsed.success) return null;
  const { eligibility, due } = parsed.data;
  const { tenantId, areaRevision: expectedRevision, request } = eligibility;
  const env = process.env;
  const areaFile = env.LEDGER_IAM_ROUTING_AREA_TOKEN_FILE?.trim();
  const eligibilityFile = env.LEDGER_IAM_STAFF_ELIGIBILITY_TOKEN_FILE?.trim();
  const existingCredentials = [env.LEDGER_FACT_INTERNAL_TOKEN_FILE, env.ALERTS_IAM_STAFF_GROUP_ROUTING_TOKEN_FILE,
    env.IAM_INTERNAL_SERVICE_TOKEN_FILE, env.COMMAND_TOWER_LEDGER_IAM_TOKEN_FILE].map(file => file?.trim());
  const now = Date.now();
  if (env.TICKETING_GROUP_ROUTING_ENABLED !== 'true' || env.TICKETING_LEDGER_IAM_ROUTING_AREA_ASSERTION_ENABLED !== 'true' ||
      env.IAM_SERVICE_TLS_ENABLED !== 'true' || env.TICKETING_STAFF_GROUPS_TENANT_ID !== tenantId ||
      !areaFile || !eligibilityFile || areaFile === eligibilityFile ||
      existingCredentials.includes(areaFile) || existingCredentials.includes(eligibilityFile) ||
      due.acceptanceDueAt > due.sweepAsOf || due.sweepAsOf > now || now - due.sweepAsOf > 30_000) return null;

  const { siteId, areaId, registryId, groupId } = request;
  try {
    const areaKey = readFileSync(areaFile, 'utf8').trim();
    const eligibilityKey = readFileSync(eligibilityFile, 'utf8').trim();
    if (Buffer.byteLength(areaKey) < 32 || Buffer.byteLength(eligibilityKey) < 32 || areaKey === eligibilityKey) return null;
    const current = await areas.readTicketingRoutingAreaFactV3({ tenantId, siteId, areaId, registryId, expectedRevision });
    if (!current) return null;
    const area = TicketingLedgerRoutingAreaResultV3Schema.safeParse({ available: true, ...current });
    if (!area.success || !area.data.available || area.data.tenantId !== tenantId || area.data.siteId !== siteId ||
        area.data.areaId !== areaId || area.data.registryId !== registryId || area.data.revision !== expectedRevision ||
        !area.data.registryIds.includes(registryId)) return null;

    const issuedAt = Date.now();
    const remaining = Math.min(5_000, due.sweepAsOf + 30_000 - issuedAt);
    if (issuedAt < due.sweepAsOf || remaining <= 0) return null;
    const fact = { tenantId, siteId, areaId, registryId, revision: expectedRevision, active: true as const };
    const ledgerArea = {
      fact,
      proof: signLedgerIamRoutingProof('operations.ledger.areas.routing-fact.attest.v3', fact, areaKey, issuedAt),
    };
    const claim = { eligibility, due, ledgerArea };
    const command = STAFF_GROUP_COMMANDS.resolveActiveMembers;
    const proof = signLedgerIamRoutingProof(command, claim, eligibilityKey, issuedAt);
    const client = createInternalTcpClient({
      hostEnvKeys: ['IAM_SERVICE_HOST'], portEnvKeys: ['IAM_SERVICE_PORT'],
      defaultHost: 'iam-service', defaultPort: 7013, tlsServername: 'iam-service',
      tlsEnabledEnvKeys: ['IAM_SERVICE_TLS_ENABLED'],
    });
    try {
      const reply = await firstValueFrom(client.send<unknown>({ cmd: command }, { ...claim, proof }).pipe(timeout(remaining)));
      const result = StaffGroupResolveMembersResultSchema.safeParse(reply);
      if (!result.success || !result.data.available || result.data.groupId !== groupId ||
          result.data.rev !== eligibility.expectedRevision || Date.now() >= issuedAt + remaining) return null;
      return { tenantId, request, result: result.data };
    } finally {
      await client.close();
    }
  } catch {
    return null;
  }
}
