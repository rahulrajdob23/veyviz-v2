import { z } from 'zod';
import { CanonicalCameraMeasurementFrameV2Schema, MeasurementIngestOutcomeSchema } from '@veyviz/shared/dist/domain/measurement-v2';
import { MeasurementBrokerEnvelopeBaseSchema, MeasurementTransportTerminalBaseSchema,
  MeasurementTransportRetrySchema } from '@veyviz/contracts/dist/measurement-transport-v1';
import { MEASUREMENT_V2_REDIS_STREAM, MEASUREMENT_V2_REDIS_GROUP, isMeasurementV2StreamId } from '@veyviz/shared/dist/domain/redis-publisher';

const streamId = z.string().refine(isMeasurementV2StreamId);
export const MeasurementDeliveryIdentitySchema = z.object({
  version: z.literal(1), stream: z.literal(MEASUREMENT_V2_REDIS_STREAM), group: z.literal(MEASUREMENT_V2_REDIS_GROUP), cut: streamId, deliveryId: streamId,
  source: z.object({ tenantId: z.string().min(1).max(63), publisherId: z.string().min(1).max(512),
    producerGeneration: z.string().min(1).max(512), sourceStreamKey: z.string().min(1).max(512),
    sourceMessageId: streamId }).strict(),
  fieldsHash: z.string().regex(/^[a-f0-9]{64}$/),
}).strict().superRefine((value,context)=>{
  if(!isMeasurementV2StreamId(value.cut)||!isMeasurementV2StreamId(value.deliveryId))return;
  const [ms,seq]=value.deliveryId.split('-').map(BigInt),[cutMs,cutSeq]=value.cut.split('-').map(BigInt);
  if(ms<cutMs||ms===cutMs&&seq<=cutSeq)context.addIssue({code:'custom',message:'Delivery is not after cutover'});
});
export type MeasurementDeliveryIdentity = z.infer<typeof MeasurementDeliveryIdentitySchema>;

export const MeasurementBrokerEnvelopeSchema = MeasurementBrokerEnvelopeBaseSchema.extend({
  frame: CanonicalCameraMeasurementFrameV2Schema,
}).strict();
const terminal = MeasurementTransportTerminalBaseSchema.extend({ receipt: MeasurementIngestOutcomeSchema }).strict()
  .superRefine((outcome, context) => {
    const expected = { committed: 'accepted', 'duplicate-committed': 'duplicate',
      'rejection-recorded': 'rejected', 'conflict-recorded': 'conflict' } as const;
    if (outcome.receipt.result !== expected[outcome.disposition]) context.addIssue({ code: 'custom', message: 'Disposition differs from durable receipt' });
  });
export const DurableMeasurementOutcomeSchema = z.union([terminal, MeasurementTransportRetrySchema]);
export type DurableMeasurementOutcome = z.infer<typeof DurableMeasurementOutcomeSchema>;

export const MEASUREMENT_STREAM_RETRY_REASONS = new Set([
  'configuration_unavailable', 'configuration_stale', 'calibration_unknown', 'binding_unknown', 'geometry_unknown',
  'binding_revision_mismatch', 'rule_unknown', 'rule_revision_mismatch', 'capability_disabled', 'source_handover_required',
]);
