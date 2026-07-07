import { z } from 'zod';

export const PageMetaSchema = z.object({
  page: z.number().int().min(1),
  limit: z.number().int().min(1).max(200),
  total: z.number().int().nonnegative().optional(),
  nextCursor: z.string().optional(),
});

export type PageMeta = z.infer<typeof PageMetaSchema>;

export const createPageSchema = <T extends z.ZodTypeAny>(itemSchema: T) =>
  z.object({
    data: z.array(itemSchema),
    meta: PageMetaSchema,
  });

export type Page<T> = {
  data: T[];
  meta: PageMeta;
};
