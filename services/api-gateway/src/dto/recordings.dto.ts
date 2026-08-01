import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { IdSchema } from '@veyviz/shared/dist/domain/ids';
import { createPageSchema } from '@veyviz/shared/dist/domain/pagination';
import { RecordingSchema } from '@veyviz/shared/dist/domain/recording';

export const RecordingListItemSchema = RecordingSchema.omit({
  signedUrlExp: true,
}).extend({
  hasMedia: z.boolean().optional(),
});

export type RecordingListItem = z.infer<typeof RecordingListItemSchema>;

export const RecordingListResponseSchema = createPageSchema(
  RecordingListItemSchema,
);

export type RecordingListResponse = z.infer<typeof RecordingListResponseSchema>;

export class RecordingListResponseDto extends createZodDto(
  RecordingListResponseSchema,
) {}

export const RecordingSignedUrlParamsSchema = z.object({
  id: IdSchema,
});

export type RecordingSignedUrlParams = z.infer<
  typeof RecordingSignedUrlParamsSchema
>;

export const RecordingSignedUrlQuerySchema = z.object({
  ttl: z.coerce
    .number()
    .int()
    .positive()
    .max(3600)
    .optional()
    .describe('Override default TTL (seconds). Maximum 3600.'),
});

export type RecordingSignedUrlQuery = z.infer<
  typeof RecordingSignedUrlQuerySchema
>;

export const RecordingSignedUrlResponseSchema = z.object({
  id: IdSchema,
  signedUrl: z.string().url(),
  signedUrlExp: z.number().int(),
});

export type RecordingSignedUrlResponse = z.infer<
  typeof RecordingSignedUrlResponseSchema
>;

export class RecordingSignedUrlResponseDto extends createZodDto(
  RecordingSignedUrlResponseSchema,
) {}

export const RecordingMetadataResponseSchema = z.object({
  data: RecordingListItemSchema,
});

export type RecordingMetadataResponse = z.infer<
  typeof RecordingMetadataResponseSchema
>;

export class RecordingMetadataResponseDto extends createZodDto(
  RecordingMetadataResponseSchema,
) {}
