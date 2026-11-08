import { z } from 'zod';

export const RECORDING_HISTORICAL_PROTOCOL = 'recording-historical-v1' as const;
export const RECORDING_HISTORICAL_CONTROL_TTL_MS = 30_000;
export const RECORDING_HISTORICAL_STARTUP_MS = 15_000;
export const RECORDING_HISTORICAL_COMMANDS = {
  capability: 'recordings.historical.capability',
  open: 'recordings.historical.open',
  read: 'recordings.historical.read',
  control: 'recordings.historical.control',
  acknowledge: 'recordings.historical.acknowledge',
  expire: 'recordings.historical.expire',
  advertise: 'recordings.historical.source.advertise',
  commands: 'recordings.historical.source.commands',
  sources: 'recordings.historical.sources',
  verifyTransport: 'recordings.historical.transport-result.verify',
} as const;

const id = z.string().trim().min(1).max(256).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
const subject = z.string().trim().min(1).max(512).refine(value => !/[\r\n\0]/.test(value));
const timestamp = z.number().int().nonnegative().max(8_640_000_000_000_000);
const interval = { from: timestamp, to: timestamp };
const validInterval = (value: { from: number; to: number }) => value.to > value.from;

export const HistoricalSourceBindingSchema = z.object({
  tenantId: id, connectorId: id, agentId: id, connectorBootId: z.string().uuid(),
  cameraResourceId: id, cameraId: id, sourceId: id, sourceVersion: id,
  recorderId: id, channelId: id,
}).strict();
export type HistoricalSourceBinding = z.infer<typeof HistoricalSourceBindingSchema>;

/** Only an authenticated enrolled-connector owner may supply this advertisement. */
export const HistoricalSourceCapabilitySchema = z.object({
  protocol: z.literal(RECORDING_HISTORICAL_PROTOCOL),
  binding: HistoricalSourceBindingSchema,
  buildId: id, revision: z.number().int().positive(),
  observedAt: timestamp, expiresAt: timestamp,
  available: z.boolean(), ...interval,
  maxRangeMs: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  maxSessions: z.number().int().min(1).max(32),
  seek: z.boolean(), pause: z.boolean(), maxPauseMs: z.number().int().min(0).max(300_000),
  rates: z.array(z.number().positive().max(16)).min(1).max(16),
  codecs: z.array(z.enum(['h264', 'h265', 'vp8', 'vp9', 'av1'])).min(1).max(5),
  routes: z.array(z.enum(['direct', 'turn'])).min(1).max(2),
  livePriority: z.literal(true),
}).strict().refine(validInterval, 'invalid source interval')
  .refine(value => value.expiresAt > value.observedAt, 'invalid capability lifetime')
  .refine(value => !value.pause || value.maxPauseMs > 0, 'pause needs a bounded duration')
  .refine(value => new Set(value.rates).size === value.rates.length && new Set(value.codecs).size === value.codecs.length && new Set(value.routes).size === value.routes.length, 'duplicate capability');
export type HistoricalSourceCapability = z.infer<typeof HistoricalSourceCapabilitySchema>;

export const HistoricalOpenRequestSchema = z.object({
  cameraResourceId: id, sourceId: id, sourceVersion: id, ...interval,
  idempotencyKey: z.string().uuid(),
  acceptedCodecs: z.array(z.enum(['h264', 'h265', 'vp8', 'vp9', 'av1'])).min(1).max(5),
}).strict().refine(validInterval, 'invalid requested interval');
export type HistoricalOpenRequest = z.infer<typeof HistoricalOpenRequestSchema>;
export const HistoricalSourceDiscoveryRequestSchema = z.object({ cameraResourceId: id, ...interval }).strict().refine(validInterval, 'invalid requested interval');
export type HistoricalSourceDiscoveryRequest = z.infer<typeof HistoricalSourceDiscoveryRequestSchema>;
export const HistoricalSourceDiscoveryReplySchema = z.object({ sources: z.array(z.object({
  protocol: z.literal(RECORDING_HISTORICAL_PROTOCOL), cameraResourceId: id, sourceId: id, sourceVersion: id,
  available: z.boolean(), ...interval, maxRangeMs: z.number().int().positive(), seek: z.boolean(), pause: z.boolean(),
  maxPauseMs: z.number().int().nonnegative(), rates: z.array(z.number().positive().max(16)).max(16),
  codecs: z.array(z.enum(['h264', 'h265', 'vp8', 'vp9', 'av1'])).max(5),
  routes: z.array(z.enum(['direct', 'turn'])).max(2), expiresAt: timestamp,
}).strict().refine(validInterval, 'invalid source interval')).max(32) }).strict();

const versionedControl = { sessionId: z.string().uuid(), expectedRevision: z.number().int().positive() };
export const HistoricalControlRequestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('renew'), ...versionedControl }).strict(),
  z.object({ action: z.literal('pause'), ...versionedControl }).strict(),
  z.object({ action: z.literal('resume'), ...versionedControl }).strict(),
  z.object({ action: z.literal('seek'), ...versionedControl, targetUtcMs: timestamp }).strict(),
  z.object({ action: z.literal('rate'), ...versionedControl, rate: z.number().positive().max(16) }).strict(),
  z.object({ action: z.literal('close'), sessionId: z.string().uuid() }).strict(),
]);
export type HistoricalControlRequest = z.infer<typeof HistoricalControlRequestSchema>;

export const HistoricalPrincipalSchema = z.object({
  tenantId: id, subject, principalType: z.literal('user'),
  principalIds: z.array(subject).min(1).max(32), sourceIp: z.string().max(128).optional(),
}).strict();
export type HistoricalPrincipal = z.infer<typeof HistoricalPrincipalSchema>;

export const HistoricalControlGrantSchema = z.object({
  protocol: z.literal(RECORDING_HISTORICAL_PROTOCOL),
  ticketKind: z.literal('recording_historical'), principalType: z.literal('user'),
  subject, binding: HistoricalSourceBindingSchema,
  capabilityRevision: z.number().int().positive(),
  sessionId: z.string().uuid(), commandId: z.string().uuid(), revision: z.number().int().positive(),
  action: z.enum(['open', 'renew', 'pause', 'resume', 'seek', 'rate', 'close']),
  ...interval, codec: z.enum(['h264', 'h265', 'vp8', 'vp9', 'av1']),
  transportPolicy: z.literal('direct_then_turn'),
  issuedAt: timestamp, expiresAt: timestamp, leaseExpiresAt: timestamp,
  targetUtcMs: timestamp.optional(), rate: z.number().positive().max(16).optional(),
}).strict().refine(validInterval, 'invalid grant interval')
  .refine(value => value.expiresAt > value.issuedAt && value.expiresAt - value.issuedAt <= RECORDING_HISTORICAL_CONTROL_TTL_MS, 'invalid assertion lifetime')
  .refine(value => value.action === 'close' || (value.leaseExpiresAt > value.issuedAt && value.leaseExpiresAt <= value.expiresAt), 'invalid source lease')
  .refine(value => value.action !== 'seek' || (value.targetUtcMs !== undefined && value.targetUtcMs >= value.from && value.targetUtcMs < value.to), 'seek outside authorized interval')
  .refine(value => (value.action === 'seek') === (value.targetUtcMs !== undefined), 'unexpected seek position')
  .refine(value => (value.action === 'rate') === (value.rate !== undefined), 'unexpected playback rate');
export type HistoricalControlGrant = z.infer<typeof HistoricalControlGrantSchema>;

export const HistoricalReaderAcknowledgementSchema = z.object({
  sessionId: z.string().uuid(), commandId: z.string().uuid(), revision: z.number().int().positive(),
  binding: HistoricalSourceBindingSchema,
  state: z.enum(['opened', 'paused', 'positioned', 'closed', 'rejected']),
  sourceUtcMs: timestamp.optional(), mediaPositionMs: z.number().int().nonnegative().optional(),
  readerClosed: z.boolean(),
  reason: z.enum(['none', 'end_of_range', 'source_unavailable', 'range_unavailable', 'codec_unsupported', 'resource_pressure', 'expired', 'revoked', 'reader_failed']).default('none'),
}).strict()
  .refine(value => !['closed', 'rejected'].includes(value.state) || value.readerClosed, 'terminal acknowledgement must confirm reader release')
  .refine(value => !['opened', 'positioned'].includes(value.state) || (value.sourceUtcMs !== undefined && value.mediaPositionMs !== undefined && !value.readerClosed), 'reader position acknowledgement required');
export type HistoricalReaderAcknowledgement = z.infer<typeof HistoricalReaderAcknowledgementSchema>;

export const HistoricalSourcePollSchema = z.object({ tenantId: id, connectorId: id }).strict();
export const HistoricalSourceProofSchema = z.object({
  kind: z.enum(['capability', 'acknowledgement', 'poll', 'transport-result']), tenantId: id, connectorId: id,
  issuedAt: timestamp, expiresAt: timestamp, nonce: z.string().uuid(), document: z.unknown(),
}).strict().refine(value => value.expiresAt > value.issuedAt && value.expiresAt - value.issuedAt <= 30_000, 'invalid source proof lifetime');

const transportResultFields = {
  sessionId: z.string().uuid(), commandId: z.string().uuid(), revision: z.number().int().positive(),
  binding: HistoricalSourceBindingSchema,
  state: z.enum(['opened', 'paused', 'positioned', 'closed', 'rejected']), readerClosed: z.boolean(),
  reason: z.enum(['none', 'end_of_range', 'source_unavailable', 'range_unavailable', 'codec_unsupported', 'resource_pressure', 'expired', 'revoked', 'reader_failed']),
  sourceUtcMs: timestamp.optional(), mediaPositionMs: z.number().int().nonnegative().optional(),
  error: z.string().max(128).regex(/^[a-z0-9_]*$/), route: z.enum(['direct', 'turn']),
  tenantId: id, agentId: id, cameraId: id,
};
const sdp = z.string().min(2).max(65536).refine(value => value.startsWith('v='));
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
export const HistoricalTransportResultSchema = z.object({ ...transportResultFields,
  sdp: sdp.optional(), answerType: z.literal('answer').optional(), sourceProof: z.string().min(1).max(16384),
}).strict().refine(value => (value.sdp !== undefined) === (value.answerType !== undefined), 'answer SDP/type must be paired')
  .refine(value => !['closed', 'rejected'].includes(value.state) || value.readerClosed, 'terminal result must confirm reader release')
  .refine(value => !['opened', 'positioned'].includes(value.state) || (!value.readerClosed && value.sourceUtcMs !== undefined && value.mediaPositionMs !== undefined), 'actual source position required');
export const HistoricalTransportResultDocumentSchema = z.object({ ...transportResultFields,
  operation: z.enum(['offer', 'session']), offerSdpSha256: sha256.nullable(), answerSdpSha256: sha256.nullable(), answerType: z.literal('answer').nullable(),
}).strict();
export const HistoricalTransportVerificationRequestSchema = z.object({
  operation: z.enum(['offer', 'session']), command: HistoricalControlGrantSchema, route: z.enum(['direct', 'turn']),
  offerSdp: sdp.optional(), result: HistoricalTransportResultSchema,
}).strict().refine(value => (value.operation === 'offer') === (value.offerSdp !== undefined), 'offer SDP must match operation')
  .refine(value => value.operation === 'offer' ? ['open', 'renew'].includes(value.command.action) : value.command.action !== 'open', 'invalid transport operation');
export type HistoricalTransportVerificationRequest = z.infer<typeof HistoricalTransportVerificationRequestSchema>;
export const HistoricalTransportVerificationReplySchema = z.object({ accepted: z.literal(true),
  sessionId: z.string().uuid(), commandId: z.string().uuid(), revision: z.number().int().positive(),
  route: z.enum(['direct', 'turn']), operation: z.enum(['offer', 'session']),
}).strict();

export const HistoricalSessionViewSchema = z.object({
  sessionId: z.string().uuid(), revision: z.number().int().positive(),
  state: z.enum(['opening', 'ready', 'paused', 'closing', 'closed']), cleanupPending: z.boolean(),
  leaseExpiresAt: timestamp, ...interval, sourceId: id, sourceVersion: id, cameraResourceId: id,
  seek: z.boolean(), pause: z.boolean(), rates: z.array(z.number().positive().max(16)),
  sourceUtcMs: timestamp.optional(), mediaPositionMs: z.number().int().nonnegative().optional(),
  reason: z.string().min(1).max(128).optional(),
  command: HistoricalControlGrantSchema.optional(),
}).strict().refine(validInterval, 'invalid session interval');
export type HistoricalSessionView = z.infer<typeof HistoricalSessionViewSchema>;

export const HistoricalCapabilityReplySchema = z.discriminatedUnion('available', [
  z.object({ available: z.literal(false), reason: z.enum(['connector_update_required', 'historical_source_unavailable']) }).strict(),
  z.object({ available: z.literal(true), protocol: z.literal(RECORDING_HISTORICAL_PROTOCOL), codec: z.enum(['h264', 'h265', 'vp8', 'vp9', 'av1']),
    sourceId: id, sourceVersion: id, seek: z.boolean(), pause: z.boolean(), maxPauseMs: z.number().int().nonnegative(),
    rates: z.array(z.number().positive().max(16)), ...interval, transportPolicy: z.literal('direct_then_turn') }).strict(),
]);

const internalBase = { tenantId: id, internalToken: z.string().min(1).max(8192) };
export const HistoricalSessionInternalSchemas = {
  [RECORDING_HISTORICAL_COMMANDS.capability]: z.object({ ...internalBase, principal: HistoricalPrincipalSchema, request: HistoricalOpenRequestSchema }).strict(),
  [RECORDING_HISTORICAL_COMMANDS.open]: z.object({ ...internalBase, principal: HistoricalPrincipalSchema, request: HistoricalOpenRequestSchema }).strict(),
  [RECORDING_HISTORICAL_COMMANDS.read]: z.object({ ...internalBase, principal: HistoricalPrincipalSchema, sessionId: z.string().uuid() }).strict(),
  [RECORDING_HISTORICAL_COMMANDS.control]: z.object({ ...internalBase, principal: HistoricalPrincipalSchema, request: HistoricalControlRequestSchema }).strict(),
  [RECORDING_HISTORICAL_COMMANDS.acknowledge]: z.object({ ...internalBase, sourceProof: z.string().min(1).max(16384), acknowledgement: HistoricalReaderAcknowledgementSchema }).strict(),
  [RECORDING_HISTORICAL_COMMANDS.expire]: z.object({ ...internalBase, limit: z.number().int().min(1).max(100).default(20) }).strict(),
  [RECORDING_HISTORICAL_COMMANDS.advertise]: z.object({ ...internalBase, sourceProof: z.string().min(1).max(16384), capability: HistoricalSourceCapabilitySchema }).strict(),
  [RECORDING_HISTORICAL_COMMANDS.commands]: z.object({ ...internalBase, sourceProof: z.string().min(1).max(16384), connectorId: id }).strict(),
  [RECORDING_HISTORICAL_COMMANDS.sources]: z.object({ ...internalBase, principal: HistoricalPrincipalSchema, request: HistoricalSourceDiscoveryRequestSchema }).strict(),
  [RECORDING_HISTORICAL_COMMANDS.verifyTransport]: z.object({ ...internalBase, principal: HistoricalPrincipalSchema, request: HistoricalTransportVerificationRequestSchema }).strict(),
} as const;

export function historicalAudience(binding: Pick<HistoricalSourceBinding, 'tenantId' | 'connectorId'>) {
  return `veyviz-recording-historical:${binding.tenantId}:${binding.connectorId}`;
}

export function assertHistoricalCapability(capability: HistoricalSourceCapability, request: HistoricalOpenRequest, tenantId: string, now: number) {
  if (!capability.available || capability.binding.tenantId !== tenantId || capability.binding.cameraResourceId !== request.cameraResourceId || capability.binding.sourceId !== request.sourceId || capability.binding.sourceVersion !== request.sourceVersion) throw new Error('historical_source_unavailable');
  if (capability.observedAt > now || capability.expiresAt <= now) throw new Error('historical_capability_stale');
  if (request.from < capability.from || request.to > capability.to || request.to - request.from > capability.maxRangeMs) throw new Error('historical_range_unavailable');
  if (!capability.routes.includes('direct') || !capability.routes.includes('turn')) throw new Error('historical_transport_unavailable');
  const codec = request.acceptedCodecs.find(value => capability.codecs.includes(value));
  if (!codec) throw new Error('historical_codec_unavailable');
  return codec;
}
