import { z } from 'zod';
import { CanonicalCameraMeasurementFrameV2Schema, MeasurementIngestOutcomeSchema } from '@veyviz/shared/dist/domain/measurement-v2';
import { MeasurementBrokerEnvelopeBaseSchema, MeasurementTransportTerminalBaseSchema,
  MeasurementTransportRetrySchema } from '@veyviz/contracts/dist/measurement-transport-v1';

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
