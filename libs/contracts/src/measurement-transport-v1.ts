import { z } from 'zod';
import { MeasurementWorkClaimSchema } from './ai-measurement-work-v1';

/** Transport container only: consumers must compose the canonical frame schema before use. */
export const MeasurementBrokerEnvelopeBaseSchema = z.object({
  version: z.literal(1), frame: z.unknown(), workClaim: MeasurementWorkClaimSchema,
}).strict();
export const MEASUREMENT_TRANSPORT_TERMINAL_DISPOSITIONS = [
  'committed', 'duplicate-committed', 'rejection-recorded', 'conflict-recorded',
] as const;
export const MeasurementTransportTerminalDispositionSchema = z.enum(MEASUREMENT_TRANSPORT_TERMINAL_DISPOSITIONS);
/** Receipt remains unknown here to keep this library independent of shared; compose the receipt schema before ACK. */
export const MeasurementTransportTerminalBaseSchema = z.object({ version: z.literal(1),
  disposition: MeasurementTransportTerminalDispositionSchema, receipt: z.unknown(),
}).strict();
export const MeasurementTransportRetrySchema = z.object({ version: z.literal(1), disposition: z.literal('retry'),
  code: z.string().min(1).max(100),
}).strict();
