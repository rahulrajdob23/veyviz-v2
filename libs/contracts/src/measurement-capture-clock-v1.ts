import {z} from 'zod';
import {MeasurementWorkFenceSchema} from './ai-measurement-work-v1';

const ref=z.string().trim().min(1).max(200);
const digest=z.string().regex(/^[a-f0-9]{64}$/);
const time=z.number().int().nonnegative().safe();
const bindings=z.array(ref).min(1).max(128).refine(ids=>new Set(ids).size===ids.length);
export const CAPTURE_CLOCK_COMMANDS={issue:'analytics.measurement-capture.challenge.v1',
  submit:'analytics.measurement-capture.submit-assigned.v1',read:'analytics.measurement-capture.receipt.read.v1'} as const;

/** The event identity is allocated before the trusted adapter captures a new observation. */
export const CaptureClockChallengeRequestSchema=z.object({version:z.literal(1),eventId:ref,
  registryId:ref,measurementBindingIds:bindings}).strict();
export const CaptureClockChallengeSchema=z.object({version:z.literal(1),eventId:ref,nonce:digest,
  tenantId:ref,publisherId:ref,registryId:ref,measurementBindingIds:bindings,
  fence:MeasurementWorkFenceSchema,projectionSeq:z.number().int().positive(),
  projectionHash:digest,calibrationVersion:z.number().int().positive(),expiresAt:z.string().datetime()}).strict();
export type CaptureClockChallenge=z.infer<typeof CaptureClockChallengeSchema>;
export const FreshAssignedFrameSchema=z.object({version:z.literal(1),nonce:digest,frame:z.unknown()}).strict();
export const CaptureClockReceiptSchema=z.object({version:z.literal(1),eventId:ref,tenantId:ref,
  publisherId:ref,registryId:ref,nonceHash:digest,framePayloadHash:digest,workIdentityHash:digest,
  projectionSeq:z.number().int().positive(),projectionHash:digest,calibrationVersion:z.number().int().positive(),
  capturedAt:time,lowerAt:time,upperAt:time,errorMs:z.number().int().positive().safe(),receiptHash:digest,
}).strict().refine(value=>value.lowerAt<=value.upperAt&&
  value.errorMs>=Math.max(Math.abs(value.capturedAt-value.lowerAt),Math.abs(value.upperAt-value.capturedAt)));
export type CaptureClockReceipt=z.infer<typeof CaptureClockReceiptSchema>;
export const CaptureClockReceiptReadSchema=z.object({tenantId:ref,publisherId:ref,registryId:ref,
  eventId:ref,framePayloadHash:digest,internalToken:z.string().optional()}).strict();
