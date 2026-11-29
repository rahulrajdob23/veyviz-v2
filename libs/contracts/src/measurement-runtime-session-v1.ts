import { z } from 'zod';
import { CameraMeasurementWorkSnapshotSchema, MeasurementWorkDiscoveryScopeSchema } from './ai-measurement-work-v1';
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/);
export const MEASUREMENT_RUNTIME_SESSION_COMMAND = 'device_identity.measurement-runtime.session.v1';
export const MeasurementRuntimeSessionBodySchema = z.object({
  contractVersion: z.literal('measurement-runtime-session.v1'), requestId: z.string().uuid(),
  sourceInstanceId: id, expectedSessionEpoch: z.number().int().nonnegative().safe(),
}).strict();
export const MeasurementRuntimeSessionReplySchema = z.object({ data: z.object({
  installationRef: id, sessionEpoch: z.number().int().positive().safe(), sourceInstanceId: id,
  state: z.literal('active'),
}).strict() }).strict();
export type MeasurementRuntimeSessionBody = z.infer<typeof MeasurementRuntimeSessionBodySchema>;

export const MeasurementRuntimeWorkBodySchema = MeasurementRuntimeSessionBodySchema.omit({
  expectedSessionEpoch: true,
}).extend({
  contractVersion: z.literal('measurement-runtime-work.v1'),
  registryId: MeasurementWorkDiscoveryScopeSchema.shape.registryId,
}).strict();
export const MeasurementRuntimeWorkReplySchema = z.object({
  data: z.object({
    session: MeasurementRuntimeSessionReplySchema.shape.data,
    work: CameraMeasurementWorkSnapshotSchema.innerType().shape.data.refine(
      data => CameraMeasurementWorkSnapshotSchema.safeParse({ data }).success,
      'Invalid complete measurement work snapshot',
    ),
  }).strict(),
}).strict();
export type MeasurementRuntimeWorkBody = z.infer<typeof MeasurementRuntimeWorkBodySchema>;
