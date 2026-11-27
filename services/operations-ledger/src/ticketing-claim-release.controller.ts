import { Controller } from '@nestjs/common';
import { Ctx, MessagePattern, Payload, type TcpContext } from '@nestjs/microservices';
import { z } from 'zod';
import { TicketTaskActionV3BodySchema } from '@veyviz/contracts/dist/incident-task-context-v3';
import { ruleEpisodeHash } from '@veyviz/contracts/dist/rule-episode-v1';
import { OperationsLedgerDomainService, ticketActionAuthoritySchema } from './domain/operations-ledger-domain.service';
import { isLedgerTicketingTlsContext, TICKETING_CLAIM_RELEASE_COMMAND_V3 } from './ticketing-ledger-transport';
import { readTicketActionFactsTransport, verifyTicketingGatewayWorkload } from './services/ticketing-action-facts-read';

const purpose = 'api-gateway-core-to-ledger:ticketing-claim-release:v3';
const audiencePrefix = 'https://operations-ledger.veyviz.internal/ticketing/claim-release/v3/';
const epoch = z.number().int().nonnegative().safe();
const envelope = z.object({
  authority: ticketActionAuthoritySchema,
  body: TicketTaskActionV3BodySchema,
  proof: z.object({
    purpose: z.literal(purpose),
    issuedAt: epoch,
    expiresAt: epoch,
    workloadToken: z.string().min(1).max(8192),
  }).strict(),
}).strict();

export async function readTicketingClaimReleaseV3(raw: unknown, context: TcpContext | undefined,
  env: NodeJS.ProcessEnv = process.env, now = Date.now()) {
  const subject = env.TICKETING_ACTION_FACTS_GATEWAY_WORKLOAD_SUBJECT?.trim();
  if (env.TICKETING_GROUP_ROUTING_ENABLED !== 'true' || env.TICKETING_LEDGER_CLAIM_RELEASE_ENABLED !== 'true' ||
      !subject || !/^[0-9]{10,30}$/.test(subject) || !isLedgerTicketingTlsContext(context, env)) return null;

  const parsed = envelope.safeParse(raw);
  if (!parsed.success) return null;
  const { authority, body, proof } = parsed.data;
  if (authority.tenantId !== env.TICKETING_STAFF_GROUPS_TENANT_ID ||
      (body.action !== 'claim' && body.action !== 'release') || body.reasonCode !== undefined || body.evidenceRefs !== undefined ||
      !Number.isSafeInteger(now) || proof.issuedAt > now || proof.expiresAt <= now || proof.expiresAt - proof.issuedAt > 15_000) return null;

  const audience = audiencePrefix + ruleEpisodeHash([
    purpose, TICKETING_CLAIM_RELEASE_COMMAND_V3, proof.issuedAt, proof.expiresAt, ruleEpisodeHash([authority, body]),
  ]);
  try {
    const expiresAt = await verifyTicketingGatewayWorkload(proof.workloadToken, subject, audience, 15, now);
    if (expiresAt === null || Date.now() >= Math.min(expiresAt, proof.expiresAt)) return null;
    return { authority, body };
  } catch {
    return null;
  }
}

@Controller()
export class TicketingClaimReleaseController {
  constructor(private readonly domain: OperationsLedgerDomainService) {}

  @MessagePattern({ cmd: 'operations.ledger.tickets.action-facts.read.v3' })
  actionFacts(@Payload() raw: unknown, @Ctx() context?: TcpContext) {
    return readTicketActionFactsTransport(raw, context, this.domain);
  }

  @MessagePattern({ cmd: 'operations.ledger.tickets.claim-release.v3' })
  async claimRelease(@Payload() raw: unknown, @Ctx() context?: TcpContext) {
    const request = await readTicketingClaimReleaseV3(raw, context);
    if (!request) return null;
    return this.domain.executeTicketActionV3(request.authority, request.body);
  }
}
