import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { TicketTransitionV3Schema } from '@veyviz/contracts/dist/incident-task-context-v3';
import { firstValueFrom, timeout } from 'rxjs';
import { extractRpcErrorCode, extractRpcErrorMessage, extractRpcStatusCode } from '../../common/rpc-http-error';
import { createTicketActionLedgerClient, readTicketActionFacts, requestTicketingWorkloadProof } from './ticketing-action-facts-client';
import { issueTicketingClaimRelease, TICKETING_CLAIM_RELEASE_COMMAND_V3 } from './ticketing-claim-release-issuer';

const conflicts = new Set([
  'TICKET_ALREADY_CLAIMED', 'TICKET_COMMAND_CONFLICT', 'TICKET_CYCLE_CONFLICT',
  'TICKET_POLICY_UNAVAILABLE', 'TICKET_TRANSITION_CONFLICT', 'TICKET_VERSION_CONFLICT',
]);

type IssuerDependencies = Parameters<typeof issueTicketingClaimRelease>[1];

/** The caller supplies the authenticated IAM decision for this exact human session. */
export async function executeTicketingClaimRelease(
  input: Parameters<typeof issueTicketingClaimRelease>[0],
  deps: Pick<IssuerDependencies, 'objectAuth' | 'iam' | 'readActorGroupEligibility'>,
) {
  const env = process.env;
  if (env.TICKETING_LEDGER_CLAIM_RELEASE_ENABLED !== 'true' || env.TICKETING_ACTION_FACTS_READ_ENABLED !== 'true' ||
      !env.TICKETING_STAFF_GROUPS_TENANT_ID || input.tenantId !== env.TICKETING_STAFF_GROUPS_TENANT_ID) return null;

  const signed = await issueTicketingClaimRelease(input, {
    ...deps, readActionFacts: readTicketActionFacts,
    getWriteWorkloadToken: async audience => (await requestTicketingWorkloadProof(audience, 15_000))?.workloadToken ?? null,
  });
  if (!signed || signed.proof.expiresAt <= Date.now()) return null;

  const { authority, body } = signed;
  let ledger: ReturnType<typeof createTicketActionLedgerClient> | undefined;
  let raw: unknown;
  try {
    ledger = createTicketActionLedgerClient();
    const remaining = signed.proof.expiresAt - Date.now();
    if (remaining <= 0) return null;
    raw = await firstValueFrom(ledger.send<unknown>({ cmd: TICKETING_CLAIM_RELEASE_COMMAND_V3 }, signed)
      .pipe(timeout(Math.min(remaining, 5000))));
  } catch (error) {
    const code = extractRpcErrorCode(error) ?? extractRpcErrorMessage(error);
    if (extractRpcStatusCode(error) === 409 && code && conflicts.has(code)) {
      throw new ConflictException({ statusCode: 409, code, message: code });
    }
    // The owner may have committed before an interrupted response. Never resend here.
    throw new ServiceUnavailableException('TICKET_ACTION_OUTCOME_UNAVAILABLE');
  } finally {
    ledger?.close();
  }

  if (raw === null) return null;
  const receipt = TicketTransitionV3Schema.safeParse(raw);
  if (!receipt.success) throw new ServiceUnavailableException('TICKET_ACTION_OUTCOME_UNAVAILABLE');
  const row = receipt.data;
  const claimed = body.action === 'claim';
  if (row.tenantId !== authority.tenantId || row.siteId !== authority.siteId || row.registryId !== authority.registryId ||
      row.actorId !== authority.actorId || row.incidentId !== input.incidentId || row.eventId !== body.eventId ||
      row.cycleId !== body.cycleId || row.commandId !== body.commandId || row.action !== body.action ||
      row.eventVersion !== body.expectedVersion + 1 || row.assignedGroupId !== authority.groupId ||
      row.staffGroupRevision !== authority.groupRevision || row.policyRevision !== authority.policyRevision ||
      row.state !== (claimed ? 'accepted' : 'unclaimed') || row.assigneeId !== (claimed ? authority.actorId : null)) {
    throw new ServiceUnavailableException('TICKET_ACTION_OUTCOME_UNAVAILABLE');
  }
  return row;
}
