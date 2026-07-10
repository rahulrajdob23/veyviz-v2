import { z } from 'zod';

export const MOBILE_DASHBOARD_INCLUDES = [
  'recordings',
  'occupancy',
  'operations',
] as const;

export type MobileDashboardInclude = (typeof MOBILE_DASHBOARD_INCLUDES)[number];

const MobileDashboardIncludeInputSchema = z.enum([
  ...MOBILE_DASHBOARD_INCLUDES,
  'recentRecordings',
  'occupancyBreaches',
  'operationsAnomalies',
]);

const MobileDashboardIncludeSchema = z
  .preprocess((value) => {
    if (value === undefined || value === null || value === '') return [];
    const values = Array.isArray(value) ? value : [value];
    return values.flatMap((item) =>
      typeof item === 'string'
        ? item.split(',').map((part) => part.trim())
        : item,
    );
  }, z.array(MobileDashboardIncludeInputSchema).max(6))
  .transform((values): MobileDashboardInclude[] =>
    Array.from(
      new Set(
        values.map((value) => {
          if (value === 'recentRecordings') return 'recordings';
          if (value === 'occupancyBreaches') return 'occupancy';
          if (value === 'operationsAnomalies') return 'operations';
          return value;
        }),
      ),
    ),
  );

const ScopeIdSchema = z.string().trim().min(1).max(200);

export const MobileDashboardQuerySchema = z
  .object({
    siteId: ScopeIdSchema.optional(),
    floorId: ScopeIdSchema.optional(),
    include: MobileDashboardIncludeSchema,
  })
  .strict();

export type MobileDashboardQuery = z.infer<typeof MobileDashboardQuerySchema>;
