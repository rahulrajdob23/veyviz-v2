import { createHash } from 'node:crypto';
import { MEASUREMENT_V2_LIMITS } from '@veyviz/shared/dist/domain/measurement-v2';
import { isMeasurementV2StreamId } from '@veyviz/shared/dist/domain/redis-publisher';
import type { MeasurementV2Service } from '../services/measurement-v2.service';
import { DurableMeasurementOutcomeSchema, MeasurementBrokerEnvelopeSchema, type DurableMeasurementOutcome } from './measurement-transport';
import { MeasurementAuthorityUnavailable, MeasurementStreamAuthority, type BrokerSource } from './measurement-stream-authority';

const sourceKey = /^tenant:([a-z0-9][a-z0-9-]{1,62}):publisher:(redis_[a-z0-9_]{1,96}):analytics:measurements:v2$/;
export const MAX_MEASUREMENT_ENVELOPE_BYTES = MEASUREMENT_V2_LIMITS.maxFrameBytes + 8192;

/** Transport identity is bridge-stamped, then independently resolved against issued credential authority. */
export class MeasurementStreamAdapter {
  constructor(private readonly writer: Pick<MeasurementV2Service, 'submitDurable' | 'recordTransportRejection'>,
    private readonly authority: MeasurementStreamAuthority) {}

  async recordRejectedSource(source: BrokerSource, payloadHash: string): Promise<DurableMeasurementOutcome> {
    try {
      const route = await this.authority.issuedRoute(source);
      return DurableMeasurementOutcomeSchema.parse(await this.writer.recordTransportRejection(route.tenantId, route.publisherId,
        source, payloadHash, 'schema_invalid'));
    } catch (error) { return { version: 1, disposition: 'retry',
      code: error instanceof MeasurementAuthorityUnavailable ? error.code : 'rejection_owner_unavailable' }; }
  }

  async accept(fields: string[], _redisDeliveryId: string): Promise<DurableMeasurementOutcome> {
    if (fields.length > 16 || fields.length % 2 !== 0)
      return { version: 1, disposition: 'retry', code: 'internal_transport_bounds_violation' };
    const bytes = fields.reduce((sum, value) => sum + Buffer.byteLength(value), 0);
    if (bytes > MAX_MEASUREMENT_ENVELOPE_BYTES)
      return { version: 1, disposition: 'retry', code: 'internal_transport_bounds_violation' };
    const values = new Map<string, string>();
    for (let index = 0; index < fields.length; index += 2) {
      if (!['payload', 'tenant_id', 'publisher_id', 'publisher_generation', 'source_stream', 'source_message_id'].includes(fields[index]))
        return { version: 1, disposition: 'retry', code: 'internal_transport_fields_invalid' };
      if (values.has(fields[index])) return { version: 1, disposition: 'retry', code: 'ambiguous_bridge_metadata' };
      values.set(fields[index], fields[index + 1]);
    }
    const payload = values.get('payload') ?? '';
    let input: unknown;
    try { input = JSON.parse(payload); } catch { input = undefined; }
    const parsed = MeasurementBrokerEnvelopeSchema.safeParse(input);
    const key = sourceKey.exec(values.get('source_stream') ?? '');
    if (!key || values.get('tenant_id') !== key[1] || !isMeasurementV2StreamId(values.get('source_message_id') ?? '') ||
      !values.get('publisher_id') || !values.get('publisher_generation') ||
      ['publisher_id', 'publisher_generation', 'source_stream', 'source_message_id', 'tenant_id'].some(name =>
        Buffer.byteLength(values.get(name) ?? '') > 512))
      return { version: 1, disposition: 'retry', code: 'trusted_bridge_metadata_unavailable' };
    const source: BrokerSource = { tenantId: key[1], publisherId: values.get('publisher_id')!,
      producerGeneration: values.get('publisher_generation')!, sourceStreamKey: values.get('source_stream')!,
      sourceMessageId: values.get('source_message_id')! };
    try {
      const route = await this.authority.issuedRoute(source);
      if (!parsed.success || Buffer.byteLength(JSON.stringify(parsed.data.frame)) > MEASUREMENT_V2_LIMITS.maxFrameBytes) {
        const payloadHash = createHash('sha256').update(payload).digest('hex');
        return DurableMeasurementOutcomeSchema.parse(await this.writer.recordTransportRejection(route.tenantId, route.publisherId,
          source, payloadHash, 'schema_invalid'));
      }
      const { frame, workClaim } = parsed.data;
      const authority = await this.authority.currentWork(route, frame, workClaim);
      const outcome = DurableMeasurementOutcomeSchema.parse(await this.writer.submitDurable(route.tenantId, route.publisherId, frame, authority.fence));
      if (outcome.disposition !== 'retry' && outcome.receipt.eventId !== frame.eventId)
        return { version: 1, disposition: 'retry', code: 'owner_receipt_identity_mismatch' };
      return outcome;
    } catch (error) {
      return { version: 1, disposition: 'retry', code: error instanceof MeasurementAuthorityUnavailable ? error.code : 'measurement_authority_or_owner_unavailable' };
    }
  }
}
