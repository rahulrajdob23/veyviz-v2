import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import type { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout } from 'rxjs';
import { ref } from '@veyviz/contracts/dist/response-policy-v1';
import { ruleEpisodeHash } from '@veyviz/contracts/dist/rule-episode-v1';
import { z } from 'zod';
import {
  signTicketingLedgerAdmissionV3, TICKETING_LEDGER_ADMISSION_V3, TicketingLedgerRoutingAreaBodyV3Schema,
  TicketingLedgerRoutingAreaResultV3Schema, TicketingLedgerRoutingWorkflowBodyV3Schema,
  TicketingLedgerRoutingWorkflowResultV3Schema, type TicketingLedgerAdmissionRequestV3,
} from '@veyviz/contracts/dist/ticketing-ledger-admission-v3';
import type { TicketingGroupRoutingRuleV3 } from '@veyviz/contracts/dist/ticketing-group-routing-v3';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { createTicketingLedgerTcpClient } from './ticketing-ledger-transport';
import type { TicketingGroupRoutingPublicationAuthority } from './ticketing-group-routing-publication.owner';

const exactRegistryId = (value: string) => !/[*?]/.test(value) && !/^(all|any)$/i.test(value);
const groupCommand = 'iam.staff-groups.routing-fact.read.v3';
type Scope = { tenantId: string; siteId: string; areaId: string; registryId: string };
type LedgerRule = Pick<TicketingGroupRoutingRuleV3, 'areaId' | 'areaRevision' | 'workflowId' | 'workflowRevision'>;
const areaAssertion = z.object({ available: z.literal(true), ledgerArea: z.object({
  fact: z.object({ tenantId: ref, siteId: ref, areaId: ref, registryId: ref, revision: ref, active: z.literal(true) }).strict(),
  proof: z.object({ issuedAt: z.number().int().nonnegative().safe(), expiresAt: z.number().int().nonnegative().safe(),
    mac: z.string().length(64).regex(/^[a-f0-9]+$/) }).strict(),
}).strict() }).strict();
const groupReply = z.object({ available: z.literal(true), tenantId: ref, siteId: ref, id: ref,
  revision: z.number().int().positive().safe(), active: z.literal(true) }).strict();

export function readTicketingLedgerRoutingFacts(scope: Scope, rule: LedgerRule) {
  return readLedgerFacts(scope, rule);
}

async function readLedgerFacts(scope: Scope, rule: LedgerRule, iamKey?: string) {
  const { tenantId, siteId, areaId, registryId } = scope;
  const { areaRevision, workflowId, workflowRevision } = rule;
  const areaRequest = TicketingLedgerRoutingAreaBodyV3Schema.safeParse({ siteId, areaId, registryId, expectedRevision: areaRevision });
  const workflowRequest = TicketingLedgerRoutingWorkflowBodyV3Schema.safeParse({ siteId, areaId, workflowId, workflowRevision, registryIds: [registryId] });
  if (!areaRequest.success || !workflowRequest.success || areaId !== rule.areaId ||
      areaRequest.data.expectedRevision === null || !exactRegistryId(registryId)) return null;
  const keyFile = process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE?.trim();
  if (process.env.TICKETING_GROUP_ROUTING_ENABLED !== 'true' || !keyFile) return null;

  let client: ClientProxy | undefined;
  try {
    const key = readFileSync(keyFile, 'utf8').trim();
    if (!key || key === iamKey) return null;
    const transport = createTicketingLedgerTcpClient();
    if (!transport) return null;
    client = transport;
    const read = (request: TicketingLedgerAdmissionRequestV3) => firstValueFrom(transport.send<unknown>(
      { cmd: request.command }, signTicketingLedgerAdmissionV3(request, key),
    ).pipe(timeout(5000)));
    const selected = TicketingLedgerRoutingAreaResultV3Schema.safeParse(await read({
      tenantId, command: TICKETING_LEDGER_ADMISSION_V3.routingArea, body: areaRequest.data,
    }));
    if (!selected.success || !selected.data.available) return null;
    const area = selected.data;
    const { registryIds } = area;
    if (area.tenantId !== tenantId || area.siteId !== siteId || area.areaId !== areaId || area.registryId !== registryId ||
        area.revision !== areaRevision || !registryIds.includes(registryId) || !registryIds.every(exactRegistryId)) return null;

    const named = TicketingLedgerRoutingWorkflowResultV3Schema.safeParse(await read({
      tenantId, command: TICKETING_LEDGER_ADMISSION_V3.routingWorkflow, body: { ...workflowRequest.data, registryIds },
    }));
    if (!named.success || !named.data.available) return null;
    const workflow = named.data;
    if (workflow.tenantId !== tenantId || workflow.siteId !== siteId || workflow.areaId !== areaId ||
        workflow.id !== workflowId || workflow.revision !== workflowRevision || workflow.registryIds.length !== registryIds.length ||
        !workflow.registryIds.every(id => registryIds.includes(id))) return null;
    if (!iamKey) return { area, workflow };
    const assertion = areaAssertion.safeParse(await read({
      tenantId, command: TICKETING_LEDGER_ADMISSION_V3.routingAreaAssertion, body: areaRequest.data,
    }));
    if (!assertion.success) return null;
    const { ledgerArea } = assertion.data;
    const { fact } = ledgerArea;
    if (fact.tenantId !== tenantId || fact.siteId !== siteId || fact.areaId !== areaId ||
        fact.registryId !== registryId || fact.revision !== areaRevision) return null;
    return { area, workflow, ledgerArea };
  } catch {
    return null;
  } finally {
    await client?.close();
  }
}

export async function readTicketingRoutingOwnerFacts(
  scope: Scope, rule: LedgerRule & Pick<TicketingGroupRoutingRuleV3, 'staffGroupId' | 'staffGroupRevision'>,
) {
  const file = process.env.ALERTS_IAM_STAFF_GROUP_ROUTING_TOKEN_FILE?.trim();
  if (process.env.TICKETING_STAFF_GROUPS_ROUTING_FACT_READ_ENABLED !== 'true' ||
      process.env.IAM_TICKETING_TLS_ENABLED !== 'true' || process.env.TICKETING_STAFF_GROUPS_TENANT_ID !== scope.tenantId ||
      !file || file === process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE?.trim() || !ref.safeParse(rule.staffGroupId).success ||
      !exactRegistryId(rule.staffGroupId) || !Number.isSafeInteger(rule.staffGroupRevision) || rule.staffGroupRevision < 1) return null;

  let client: ClientProxy | undefined;
  try {
    const key = readFileSync(file, 'utf8').trim();
    if (Buffer.byteLength(key) < 32) return null;
    const facts = await readLedgerFacts(scope, rule, key);
    if (!facts?.ledgerArea) return null;
    const { ledgerArea, area, workflow } = facts;
    const issuedAt = Date.now();
    if (ledgerArea.proof.expiresAt <= issuedAt || ledgerArea.proof.issuedAt > issuedAt + 5_000 ||
        ledgerArea.proof.expiresAt <= ledgerArea.proof.issuedAt || ledgerArea.proof.expiresAt - ledgerArea.proof.issuedAt > 30_000) return null;
    const { tenantId, siteId, areaId, registryId } = scope;
    const request = { tenantId, siteId, areaId, registryId, areaRevision: rule.areaRevision,
      groupId: rule.staffGroupId, expectedRevision: rule.staffGroupRevision };
    const expiresAt = issuedAt + 30_000;
    const mac = createHmac('sha256', key).update(JSON.stringify([
      'veyviz.staff-group-routing.v3', groupCommand, 'alerts-to-iam', issuedAt, expiresAt, ruleEpisodeHash({ request, ledgerArea }),
    ])).digest('hex');
    client = createInternalTcpClient({ hostEnvKeys: ['IAM_SERVICE_HOST'], portEnvKeys: ['IAM_SERVICE_PORT'],
      tlsEnabledEnvKeys: ['IAM_TICKETING_TLS_ENABLED'], defaultHost: 'iam-service', defaultPort: 7013 });
    const result = groupReply.safeParse(await firstValueFrom(client.send<unknown>({ cmd: groupCommand },
      { request, ledgerArea, proof: { issuedAt, expiresAt, mac } }).pipe(timeout(5000))));
    if (!result.success || result.data.tenantId !== tenantId || result.data.siteId !== siteId ||
        result.data.id !== request.groupId || result.data.revision !== request.expectedRevision) return null;
    return { area, workflow, staffGroup: result.data };
  } catch {
    return null;
  } finally {
    await client?.close();
  }
}


// The publication owner authenticates the human configure context or supplies the retained SOURCE principal.
export const readCurrentTicketingSourceRule: NonNullable<TicketingGroupRoutingPublicationAuthority['currentSourceRule']> =
  async (session, actor, scope, rule) => {
    if (!session.inTransaction() || actor.tenantId !== scope.tenantId || actor.siteId !== scope.siteId ||
        scope.areaId !== rule.areaId || scope.alertTypeKey !== rule.alertTypeKey) return null;

    const facts = await readTicketingRoutingOwnerFacts(scope, rule);
    if (!facts) return null;
    const { area, workflow, staffGroup } = facts;
    return {
      area: { id: area.areaId, tenantId: area.tenantId, siteId: area.siteId, revision: area.revision, active: area.active },
      workflow: { id: workflow.id, tenantId: workflow.tenantId, siteId: workflow.siteId, revision: workflow.revision, active: workflow.active },
      staffGroup: { id: staffGroup.id, tenantId: staffGroup.tenantId, siteId: staffGroup.siteId,
        revision: staffGroup.revision, active: staffGroup.active },
    };
  };
