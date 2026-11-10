import { z } from 'zod';
import { AiRouteIdSchema } from './ai-wakeup-v1';

export const FORENSICS_ASSIGNMENT_VALIDATION_COMMAND = 'forensics.ai-assignment.validate';
export const FORENSICS_ASSIGNMENT_VALIDATION_ISSUER = 'veyviz-device-identity';
export const FORENSICS_ASSIGNMENT_VALIDATION_SUBJECT = 'device-identity';
export const FORENSICS_ASSIGNMENT_VALIDATION_AUDIENCE = 'veyviz-forensics-assignment-validation';
export const FORENSICS_ASSIGNMENT_VALIDATION_PURPOSE = FORENSICS_ASSIGNMENT_VALIDATION_COMMAND;

export const ForensicsAssignmentValidationRequestSchema = z.object({
  tenantId: AiRouteIdSchema,
  serviceClientId: AiRouteIdSchema,
  requestedCapabilityVersions: z.record(AiRouteIdSchema, AiRouteIdSchema).refine(
    value => Object.keys(value).length > 0 && Object.keys(value).length <= 64,
    'bounded capabilities required',
  ),
  kinds: z.array(z.enum(['observation_analysis', 'read_investigation'])).min(1).max(2)
    .refine(value => new Set(value).size === value.length, 'duplicate kinds'),
}).strict();
export type ForensicsAssignmentValidationRequest = z.infer<typeof ForensicsAssignmentValidationRequestSchema>;

export const ForensicsAssignmentValidationReplySchema = z.object({
  validationRevision: AiRouteIdSchema,
  capabilityVersions: z.union([
    z.object({ 'forensics.face_search.v1': z.literal('1') }).strict(),
    z.object({ 'forensics.photo_subject_search.v1': z.literal('1') }).strict(),
  ]),
  capabilityLimits: z.union([
    z.object({ 'forensics.face_search.v1': z.literal(1) }).strict(),
    z.object({ 'forensics.photo_subject_search.v1': z.literal(1) }).strict(),
  ]),
  kinds: z.tuple([z.literal('read_investigation')]),
}).strict().refine(value => Object.keys(value.capabilityVersions)[0] === Object.keys(value.capabilityLimits)[0], 'capability limit must match version');
export type ForensicsAssignmentValidationReply = z.infer<typeof ForensicsAssignmentValidationReplySchema>;

export const ForensicsAssignmentValidationResponseSchema = z.object({
  data: ForensicsAssignmentValidationReplySchema,
}).strict();
export const ForensicsAssignmentCameraReferencesSchema = z.object({
  data: z.array(z.object({
    id: AiRouteIdSchema, cameraId: AiRouteIdSchema.optional(),
    siteId: AiRouteIdSchema.optional(), zoneId: AiRouteIdSchema.optional(),
  }).strict()).max(10000),
}).strict();
