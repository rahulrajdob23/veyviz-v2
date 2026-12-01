import { z } from 'zod';

export const WATCHLIST_RECOGNITION_COMMAND = 'watchlist.recognitions.ingest.v1';
export const WATCHLIST_RECOGNITION_PERMISSION = 'watchlist.recognitions.ingest';
export const WATCHLIST_RECOGNITION_ALERT_PREFIX = 'watchlist-recognition-v1-';

const id = z.string().min(1).max(128).refine(value => value === value.trim());
const score = z.number().finite().min(0).max(1);
export const WatchlistRecognitionSchema = z.object({
  contractVersion: z.literal('watchlist.recognition.v1'),
  recognitionId: z.string().min(1).max(160).regex(/^[A-Za-z0-9_.:-]+$/),
  tenantId: id,
  registryId: id,
  personId: id,
  observedAt: z.string().datetime({ precision: 3 }).refine(value => {
    const ms = Date.parse(value);
    return Number.isFinite(ms) && new Date(ms).toISOString() === value;
  }),
  similarity: score,
  source: z.object({
    instanceId: id,
    modelVersion: id.pipe(z.string().max(100)),
    trackId: id.optional(),
  }).strict(),
  profileRevision: z.number().int().nonnegative().safe().optional(),
  thresholdUsed: score.optional(),
}).strict();

export type WatchlistRecognition = z.infer<typeof WatchlistRecognitionSchema>;
export const WatchlistRecognitionReceiptSchema = z.object({
  data: z.object({
    recognitionId: WatchlistRecognitionSchema.shape.recognitionId,
    result: z.enum(['saved', 'duplicate']),
    savedAt: z.string().datetime(),
    alert: z.discriminatedUnion('state', [
      z.object({ state: z.literal('pending') }).strict(),
      z.object({ state: z.literal('not_required') }).strict(),
      z.object({ state: z.literal('created'), alertId: z.string().min(1) }).strict(),
    ]),
  }).strict(),
}).strict();
