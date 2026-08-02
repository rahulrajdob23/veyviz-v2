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

export const RecordingListResponseSchema = createPageSchema(
  RecordingListItemSchema,
);

export class RecordingListResponseDto extends createZodDto(
  RecordingListResponseSchema,
) {}

export const RecordingSignedUrlParamsSchema = z.object({
  id: IdSchema,
});

export type RecordingSignedUrlParams = z.infer<
  typeof RecordingSignedUrlParamsSchema
>;
