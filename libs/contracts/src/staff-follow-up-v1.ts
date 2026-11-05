import { z } from 'zod';

const id = z.string().min(1).max(200).refine(value => value === value.trim() && !/[\u0000-\u001f\u007f]/u.test(value));
export const StaffEnabledReadBodySchema = z.object({ ids: z.array(id).min(1).max(2).refine(ids => new Set(ids).size === ids.length) }).strict();
export const StaffEnabledReadResultSchema = z.union([
  z.object({ available: z.literal(false) }).strict(),
  z.object({ available: z.literal(true), items: z.array(z.object({ id, enabled: z.boolean() }).strict()).min(1).max(2) }).strict(),
]);
