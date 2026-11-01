import { z } from 'zod';
import { CanonicalCameraMeasurementFrameV2Schema, MeasurementIngestOutcomeSchema, MEASUREMENT_V2_LIMITS } from '@veyviz/shared/dist/domain/measurement-v2';
import { MeasurementWorkClaimSchema } from '@veyviz/contracts/dist/ai-measurement-work-v1';
import { MeasurementTransportTerminalBaseSchema, MeasurementTransportRetrySchema } from '@veyviz/contracts/dist/measurement-transport-v1';

export const MeasurementFrameBatchSchema = z.object({
  version: z.literal(1), items: z.array(z.unknown()).min(1).max(MEASUREMENT_V2_LIMITS.maxHttpBatchFrames),
}).strict();
export type MeasurementFrameBatch = z.infer<typeof MeasurementFrameBatchSchema>;
export const MeasurementFrameBatchItemSchema = z.object({
  frame: CanonicalCameraMeasurementFrameV2Schema, workClaim: MeasurementWorkClaimSchema,
}).strict();
const terminal = MeasurementTransportTerminalBaseSchema.extend({ receipt: MeasurementIngestOutcomeSchema }).strict()
  .superRefine((value, context) => {
    const expected = { committed: 'accepted', 'duplicate-committed': 'duplicate',
      'rejection-recorded': 'rejected', 'conflict-recorded': 'conflict' } as const;
    if (value.receipt.result !== expected[value.disposition])
      context.addIssue({ code: 'custom', message: 'Disposition differs from durable receipt' });
  });
export const DurableMeasurementOutcomeSchema = z.union([terminal, MeasurementTransportRetrySchema]);
export type DurableMeasurementOutcome = z.infer<typeof DurableMeasurementOutcomeSchema>;
