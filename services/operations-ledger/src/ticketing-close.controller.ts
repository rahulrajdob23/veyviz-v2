import { Controller } from '@nestjs/common';
import { Ctx, MessagePattern, Payload, type TcpContext } from '@nestjs/microservices';
import { z } from 'zod';
import { TicketTaskActionV3BodySchema } from '@veyviz/contracts/dist/incident-task-context-v3';
import { ref } from '@veyviz/contracts/dist/response-policy-v1';
import { ruleEpisodeHash } from '@veyviz/contracts/dist/rule-episode-v1';
import { OperationsLedgerDomainService, ticketClosureAuthoritySchema } from './domain/operations-ledger-domain.service';
import { verifyTicketingGatewayWorkload } from './services/ticketing-action-facts-read';
import { isLedgerTicketingTlsContext, TICKETING_CLOSE_COMMAND_V3 } from './ticketing-ledger-transport';

const purpose = 'api-gateway-core-to-ledger:ticketing-close:v3';
const audiencePrefix = 'https://operations-ledger.veyviz.internal/ticketing/close/v3/';
const epoch = z.number().int().nonnegative().safe();
const envelope = z.object({
  authority: ticketClosureAuthoritySchema.extend({ incidentId: ref }),
  body: TicketTaskActionV3BodySchema,
  proof: z.object({
    purpose: z.literal(purpose),
    issuedAt: epoch,
    expiresAt: epoch,
    workloadToken: z.string().min(1).max(8192),
  }).strict(),
}).strict();

export async function readTicketingClosureV3(raw: unknown, context: TcpContext | undefined,
  env: NodeJS.ProcessEnv = process.env, now = Date.now()) {
  const subject = env.TICKETING_ACTION_FACTS_GATEWAY_WORKLOAD_SUBJECT?.trim();
  if (env.TICKETING_GROUP_ROUTING_ENABLED !== 'true' || env.TICKETING_LEDGER_CLOSE_ENABLED !== 'true' ||
      !subject || !/^[0-9]{10,30}$/.test(subject) || !isLedgerTicketingTlsContext(context, env)) return null;
  const parsed = envelope.safeParse(raw);
  if (!parsed.success) return null;
  const { authority, body, proof } = parsed.data;
  if (authority.tenantId !== env.TICKETING_STAFF_GROUPS_TENANT_ID || authority.action !== body.action ||
      (body.action !== 'resolve' && body.reasonCode !== undefined) ||
      !Number.isSafeInteger(now) || proof.issuedAt > now || proof.expiresAt <= now || proof.expiresAt - proof.issuedAt > 15_000) return null;

  const audience = audiencePrefix + ruleEpisodeHash([
    purpose, TICKETING_CLOSE_COMMAND_V3, proof.issuedAt, proof.expiresAt, ruleEpisodeHash([authority, body]),
  ]);
  try {
    const expiresAt = await verifyTicketingGatewayWorkload(proof.workloadToken, subject, audience, 15, now);
    if (expiresAt === null || Date.now() >= Math.min(expiresAt, proof.expiresAt)) return null;
    return { authority, body };
  } catch { return null; }
}

@Controller()
export class TicketingCloseController {
  constructor(private readonly domain: OperationsLedgerDomainService) {}

  @MessagePattern({ cmd: 'operations.ledger.tickets.close.v3' })
  async close(@Payload() raw: unknown, @Ctx() context?: TcpContext) {
    const request = await readTicketingClosureV3(raw, context);
    if (!request) return null;
    return this.domain.closeTicketV3(request.authority, request.body);
  }
}
