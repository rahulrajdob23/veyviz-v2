import { z } from 'zod';

/** Internal owner-to-owner command; never a browser-provided archive receipt. */
export const RECORDING_SITE_ARCHIVE_COMMAND = 'recordings.site.archive' as const;

const canonicalScopeId = z.string().min(1).max(256)
  .refine((value) => value === value.trim(), 'Scope identity must be canonical');

export const RecordingsSiteArchiveRequestSchema = z.object({
  tenantId: canonicalScopeId,
  siteId: canonicalScopeId,
  internalToken: z.string().min(1).refine((value) => value.trim().length > 0),
}).strict();

export const RecordingsSiteArchiveReplySchema = z.object({
  tenantId: canonicalScopeId,
  siteId: canonicalScopeId,
  state: z.enum(['pending', 'applied']),
  uploadsExpireAt: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
}).strict();

export type RecordingsSiteArchiveRequest = z.infer<typeof RecordingsSiteArchiveRequestSchema>;
export type RecordingsSiteArchiveReply = z.infer<typeof RecordingsSiteArchiveReplySchema>;
