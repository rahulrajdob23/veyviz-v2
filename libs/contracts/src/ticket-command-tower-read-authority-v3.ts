import { z } from 'zod';
import { IncidentTaskStatusV3ResultSchema, TicketDrilldownQuerySchema, TicketTransitionV3Schema } from './incident-task-context-v3';
import { ref } from './response-policy-v1';
import { ruleEpisodeHash } from './rule-episode-v1';

export const COMMAND_TOWER_READ_AUDIENCE_V3 = 'veyviz-operations-ledger-command-tower-read';
export const COMMAND_TOWER_READ_PURPOSE_V3 = 'operations.ledger.command-tower.read.v3';
export const COMMAND_TOWER_READ_MAX_TTL_SECONDS_V3 = 15;
export const COMMAND_TOWER_ESCALATION_REASONS_HEADER = 'x-veyviz-ticket-escalation-reasons';

const epoch = z.number().int().nonnegative().safe();
export const TicketCommandTowerEscalationReasonV3Schema = z.enum([
  'no_eligible_members', 'group_policy', 'automatic_limit', 'no_untried_member',
]);
export const TicketCommandTowerEscalationV3Schema = z.object({
  eventVersion: z.number().int().positive().safe(),
  commandId: ref,
  reason: TicketCommandTowerEscalationReasonV3Schema,
}).strict();
export type TicketCommandTowerEscalationV3 = z.infer<typeof TicketCommandTowerEscalationV3Schema>;

export const TicketCommandTowerDetailV3Schema = z.object({
  status: IncidentTaskStatusV3ResultSchema.options[1],
  timeline: z.array(TicketTransitionV3Schema).max(50).nullable(),
  escalationReasons: z.array(TicketCommandTowerEscalationV3Schema).min(1).max(50).optional(),
}).strict().refine(detail => {
  if (!detail.escalationReasons) return true;
  const versions = new Set(detail.escalationReasons.map(reason => reason.eventVersion));
  return versions.size === detail.escalationReasons.length && detail.escalationReasons.every(reason =>
    detail.timeline?.some(item => item.action === 'escalate' && item.eventVersion === reason.eventVersion &&
      item.commandId === reason.commandId));
}, { path: ['escalationReasons'], message: 'Each escalation reason must identify a distinct timeline transition' });

const issuer = z.string().max(512).url().refine(value => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash && value.trim() === value;
  } catch {
    return false;
  }
});
const session = z.object({ kind: z.enum(['sid', 'jti']), id: ref }).strict();
const query = TicketDrilldownQuerySchema.innerType().shape;
const readQuery = z.object({
  level: query.level.extract(['portfolio', 'site', 'tickets']),
  siteId: query.siteId,
  state: query.state.removeDefault(),
  severity: query.severity,
  from: epoch,
  to: epoch,
  cursor: query.cursor,
  limit: z.number().int().min(1).max(100),
}).strict().refine(value => value.from < value.to &&
  (value.level === 'portfolio' || value.siteId !== undefined) &&
  (value.level === 'tickets' || value.cursor === undefined));

export const CommandTowerReadResourceV3Schema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('drilldown'), query: readQuery }).strict(),
  z.object({
    kind: z.literal('ticket'),
    selection: z.object({ siteId: ref, registryId: ref, incidentId: ref, eventId: ref, cycleId: ref }).strict(),
  }).strict(),
]);

export const CommandTowerReadAuthorityRequestV3Schema = z.object({
  version: z.literal(3),
  tenantId: ref,
  assertion: z.string().max(4096).regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/),
  resource: CommandTowerReadResourceV3Schema,
}).strict();
export type CommandTowerReadAuthorityRequestV3 = z.infer<typeof CommandTowerReadAuthorityRequestV3Schema>;

const compactJwt = z.string().max(8192).regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
export const CommandTowerCoreReadRequestV3Schema = z.object({
  version: z.literal(3),
  tenantId: ref,
  resource: CommandTowerReadResourceV3Schema,
  browserAccessToken: compactJwt,
  coreWorkloadToken: compactJwt,
}).strict().refine(value => value.browserAccessToken !== value.coreWorkloadToken, {
  path: ['coreWorkloadToken'],
  message: 'The Core workload token must differ from the browser access token',
});
export type CommandTowerCoreReadRequestV3 = z.infer<typeof CommandTowerCoreReadRequestV3Schema>;

export const CommandTowerReadVerifiedClaimsV3Schema = z.object({
  iss: issuer,
  aud: z.literal(COMMAND_TOWER_READ_AUDIENCE_V3),
  purpose: z.literal(COMMAND_TOWER_READ_PURPOSE_V3),
  principalType: z.literal('user'),
  sub: ref,
  tenantId: ref,
  session,
  resourceDigest: z.string().regex(/^[a-f0-9]{64}$/),
  iat: epoch,
  exp: epoch,
}).strict().refine(claims => claims.iat < claims.exp && claims.exp - claims.iat <= COMMAND_TOWER_READ_MAX_TTL_SECONDS_V3);
export type CommandTowerReadVerifiedClaimsV3 = z.infer<typeof CommandTowerReadVerifiedClaimsV3Schema>;

type ExpectedCommandTowerReadActorV3 = {
  issuer: string;
  tenantId: string;
  subject: string;
  session: z.infer<typeof session>;
  nowSeconds: number;
};

// The receiving owner supplies allowlisted issuer/JWKS settings to an IdP public-key verifier.
export type CommandTowerReadAssertionVerifierV3 = {
  verifyAssertion(input: {
    token: string;
    issuer: string;
    audience: typeof COMMAND_TOWER_READ_AUDIENCE_V3;
    jwksUrl: string;
    allowedAlgorithms: ['RS256'];
    expectedTokenUse: 'access';
  }): Promise<{ ok: true; payload: unknown } | { ok: false }>;
};

export function commandTowerReadResourceDigestV3(request: Pick<CommandTowerReadAuthorityRequestV3, 'tenantId' | 'resource'>) {
  return ruleEpisodeHash([COMMAND_TOWER_READ_PURPOSE_V3, request.tenantId, request.resource]);
}

// This is a binding check on the IdP-verified claim projection. Current IAM and Topology derive access separately.
export function bindVerifiedCommandTowerReadClaimsV3(
  payload: unknown,
  request: CommandTowerReadAuthorityRequestV3,
  actor: ExpectedCommandTowerReadActorV3,
) {
  const parsed = CommandTowerReadVerifiedClaimsV3Schema.safeParse(payload);
  if (!parsed.success || !Number.isSafeInteger(actor.nowSeconds) || actor.nowSeconds < 0) return null;
  const claims = parsed.data;
  if (claims.iss !== actor.issuer || claims.tenantId !== actor.tenantId || claims.tenantId !== request.tenantId ||
      claims.sub !== actor.subject || claims.session.kind !== actor.session.kind || claims.session.id !== actor.session.id ||
      claims.iat > actor.nowSeconds || claims.exp <= actor.nowSeconds ||
      claims.resourceDigest !== commandTowerReadResourceDigestV3(request)) return null;
  return claims;
}
