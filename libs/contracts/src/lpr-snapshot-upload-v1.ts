import { z } from 'zod';

export const LPR_SNAPSHOT_UPLOAD_COMMAND = 'lpr.snapshot-uploads.issue.v1';
export const LPR_SNAPSHOT_UPLOAD_MAX_BYTES = 25 * 1024 * 1024;
export const LPR_SNAPSHOT_UPLOAD_TTL_MS = 5 * 60 * 1000;
const id = z.string().min(1).max(160).regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/);
const reference = z.object({ id }).strict();

export const LprSnapshotUploadRequestSchema = z.object({
  contractVersion: z.literal('lpr.snapshot-upload.v1'),
  requestId: z.string().uuid(),
  timestamp: z.number().int().nonnegative().safe(),
  camera: reference,
  agent: reference,
  plate: z.object({ text: z.string().trim().min(1).max(64) }).strict(),
  contentType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  sizeBytes: z.number().int().positive().max(LPR_SNAPSHOT_UPLOAD_MAX_BYTES),
  md5Base64: z.string().regex(/^[A-Za-z0-9+/]{21}[AQgw]==$/),
}).strict();

export const LprSnapshotUploadReplySchema = z.object({
  data: z.object({
    uploadGrantId: z.string().uuid(),
    uploadUrl: z.string().url().startsWith('https://'),
    method: z.literal('PUT'),
    headers: z.record(z.string()),
    expiresAt: z.number().int().positive(),
    snapshot: z.object({ bucket: z.string().min(3).max(222), objectKey: z.string().min(1).max(2048) }).strict(),
  }).strict(),
}).strict();

export type LprSnapshotUploadRequest = z.infer<typeof LprSnapshotUploadRequestSchema>;
export type LprSnapshotUploadReply = z.infer<typeof LprSnapshotUploadReplySchema>;
export type LprSnapshotUploader = { principalId: string };
