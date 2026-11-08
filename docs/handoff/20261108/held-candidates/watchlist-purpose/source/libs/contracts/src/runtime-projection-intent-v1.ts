import { z } from 'zod';
import { MeasurementWorkAckSchema, MeasurementWorkInstallSchema } from './ai-measurement-work-v1';
import { MeasurementPlanControlAckSchema, MeasurementPlanControlInstallSchema,
  MeasurementPlanWorkAckV2Schema, MeasurementPlanWorkInstallV2Schema,
  MeasurementClassificationPurposeInstallSchema, MeasurementClassificationPurposeAckSchema } from './measurement-plan-control-v1';

const id = z.string().min(1).max(200).refine(value => value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value));
const identity = { tenantId: id, authorityEventId: id, payloadHash: z.string().regex(/^[a-f0-9]{64}$/) };
export const RuntimeProjectionIntentReadSchema = z.discriminatedUnion('kind', [
  z.object({ ...identity, kind: z.literal('work'), registryId: id, assignmentId: id }).strict(),
  z.object({ ...identity, kind: z.literal('plan') }).strict(),
  z.object({ ...identity, kind: z.literal('classificationPurpose'), registryId: id, assignmentId: id }).strict(),
]);
const disposition = z.enum(['current_pending', 'current_acknowledged']);
export const RuntimeProjectionIntentReadResponseSchema = z.object({ data: z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('work'), install: z.union([MeasurementPlanWorkInstallV2Schema, MeasurementWorkInstallSchema]), disposition }).strict(),
  z.object({ kind: z.literal('plan'), install: MeasurementPlanControlInstallSchema, disposition }).strict(),
  z.object({ kind: z.literal('classificationPurpose'), install: MeasurementClassificationPurposeInstallSchema, disposition }).strict(),
]).nullable() }).strict();

export const MeasurementWorkDestinationAcksSchema = z.object({
  analytics: z.union([MeasurementPlanWorkAckV2Schema, MeasurementWorkAckSchema]),
  alerts: z.union([MeasurementPlanWorkAckV2Schema, MeasurementWorkAckSchema]),
}).strict();
export const MeasurementClassificationPurposeDestinationAcksSchema = z.object({
  analytics: MeasurementClassificationPurposeAckSchema, alerts: MeasurementClassificationPurposeAckSchema,
}).strict();
export const MeasurementPlanDestinationAcksSchema = z.object({
  analytics: MeasurementPlanControlAckSchema, alerts: MeasurementPlanControlAckSchema,
}).strict();

export const RUNTIME_PROJECTION_INTENT_COMMAND = 'device_identity.runtime-projection.intent.read.v1';
export const ALERTS_MEASUREMENT_PROJECTION_COMMANDS = {
  work: 'alerts.measurement-work.fence.install.v1',
  planWork: 'alerts.measurement-work.fence.install.v2',
  plan: 'alerts.measurement-plan.fence.install.v1',
  classificationPurpose: 'alerts.measurement-classification-purpose.install.v1',
} as const;
