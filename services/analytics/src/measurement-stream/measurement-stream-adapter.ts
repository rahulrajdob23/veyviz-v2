import { createHash } from 'node:crypto';
import { measurementWorkCanonical } from '@veyviz/contracts/dist/ai-measurement-work-v1';
import { MEASUREMENT_V2_LIMITS } from '@veyviz/shared/dist/domain/measurement-v2';
import { MEASUREMENT_V2_REDIS_STREAM, MEASUREMENT_V2_REDIS_GROUP, isMeasurementV2StreamId } from '@veyviz/shared/dist/domain/redis-publisher';
import type { MeasurementV2Service } from '../services/measurement-v2.service';
import { DurableMeasurementOutcomeSchema, MeasurementBrokerEnvelopeSchema, type DurableMeasurementOutcome } from './measurement-transport';
import { MeasurementAuthorityUnavailable, MeasurementStreamAuthority, type BrokerSource } from './measurement-stream-authority';

const sourceKey = /^tenant:([a-z0-9][a-z0-9-]{1,62}):publisher:(redis_[a-z0-9_]{1,96}):analytics:measurements:v2$/;
export const MAX_MEASUREMENT_ENVELOPE_BYTES = MEASUREMENT_V2_LIMITS.maxFrameBytes + 8192;

/** Transport identity is bridge-stamped, then independently resolved against issued credential authority. */
export class MeasurementStreamAdapter {
  constructor(private readonly writer: Pick<MeasurementV2Service, 'submitDurable' | 'recordTransportRejection'> & Partial<Pick<MeasurementV2Service, 'verifyDelivery'>>,
    private readonly authority: MeasurementStreamAuthority, private readonly cut: string) {
    if (!isMeasurementV2StreamId(cut)) throw new Error('measurement_numeric_cutover_missing');
  }

  async recordRejectedSource(source: BrokerSource, payloadHash: string): Promise<DurableMeasurementOutcome> {
    try {
      const route = await this.authority.issuedRoute(source);
      return DurableMeasurementOutcomeSchema.parse(await this.writer.recordTransportRejection(route.tenantId, route.publisherId,
        source, payloadHash, 'schema_invalid'));
    } catch (error) { return { version: 1, disposition: 'retry',
      code: error instanceof MeasurementAuthorityUnavailable ? error.code : 'rejection_owner_unavailable' }; }
  }

  async accept(fields: string[], redisDeliveryId: string): Promise<DurableMeasurementOutcome> {
    const result=await this.process(fields,redisDeliveryId,false);
    return typeof result==='boolean'?{version:1,disposition:'retry',code:'delivery_receipt_unconfirmed'}:result;
  }
  async verify(fields: string[], redisDeliveryId: string): Promise<boolean> {
    return (await this.process(fields,redisDeliveryId,true))===true;
  }
  private async process(fields: string[], redisDeliveryId: string, verifyOnly: boolean): Promise<DurableMeasurementOutcome|boolean> {
    if (!isMeasurementV2StreamId(redisDeliveryId)) return { version: 1, disposition: 'retry', code: 'internal_delivery_identity_invalid' };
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
      const delivery = {version:1 as const,stream:MEASUREMENT_V2_REDIS_STREAM,group:MEASUREMENT_V2_REDIS_GROUP,cut:this.cut,
        deliveryId:redisDeliveryId,source,fieldsHash:createHash('sha256').update(JSON.stringify(fields)).digest('hex')};
      if (!parsed.success || Buffer.byteLength(JSON.stringify(parsed.data.frame)) > MEASUREMENT_V2_LIMITS.maxFrameBytes) {
        if(verifyOnly)return false;
        const payloadHash = createHash('sha256').update(payload).digest('hex');
        return DurableMeasurementOutcomeSchema.parse(await this.writer.recordTransportRejection(route.tenantId, route.publisherId,
          source, payloadHash, 'schema_invalid', delivery));
      }
      const { frame, workClaim } = parsed.data;
      const authority = await this.authority.currentWork(route, frame, workClaim);
      if(verifyOnly){
        const verify=this.writer.verifyDelivery?.bind(this.writer);
        if(!verify||!await verify(route.tenantId,route.publisherId,frame,authority.fence,delivery))return false;
        const fresh=await this.authority.issuedRoute(source);
        const current=await this.authority.currentWork(fresh,frame,workClaim);
        return fresh.tenantId===route.tenantId&&fresh.publisherId===route.publisherId&&fresh.credentialRef===route.credentialRef&&
          measurementWorkCanonical(current.fence)===measurementWorkCanonical(authority.fence)&&
          await verify(fresh.tenantId,fresh.publisherId,frame,current.fence,delivery);
      }
      const outcome = DurableMeasurementOutcomeSchema.parse(await this.writer.submitDurable(route.tenantId, route.publisherId, frame, authority.fence, delivery));
      if (outcome.disposition !== 'retry' && outcome.receipt.eventId !== frame.eventId)
        return { version: 1, disposition: 'retry', code: 'owner_receipt_identity_mismatch' };
      return outcome;
    } catch (error) {
      return { version: 1, disposition: 'retry', code: error instanceof MeasurementAuthorityUnavailable ? error.code : 'measurement_authority_or_owner_unavailable' };
    }
  }
}
