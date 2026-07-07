import { z } from 'zod';

export const AlertCategorySchema = z.enum(['operational', 'suspicious']);

// Allow user-defined types but keep a normalized pattern for storage / routing.
export const AlertTypeSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9_\-:.]+$/i, 'Alert type must be alphanumeric with _-. or : separators');

export const SeveritySchema = z.enum(['low', 'medium', 'high', 'critical']);

export const AlertThresholdsSchema = z
  .object({
    low: z.number().min(0).max(100).default(0),
    medium: z.number().min(0).max(100).default(50),
    high: z.number().min(0).max(100).default(80),
  })
  .superRefine((value, ctx) => {
    if (value.low > value.medium) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: '`medium` threshold must be greater than or equal to `low`',
        path: ['medium'],
      });
    }
    if (value.medium > value.high) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: '`high` threshold must be greater than or equal to `medium`',
        path: ['high'],
      });
    }
  });

export const LiveStatusSchema = z.enum(['online', 'degraded', 'offline']);

export type AlertCategory = z.infer<typeof AlertCategorySchema>;
export type AlertType = z.infer<typeof AlertTypeSchema>;
export type AlertThresholds = z.infer<typeof AlertThresholdsSchema>;
export type Severity = z.infer<typeof SeveritySchema>;
export type LiveStatus = z.infer<typeof LiveStatusSchema>;
