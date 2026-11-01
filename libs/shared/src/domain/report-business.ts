import { z } from 'zod';

const text = z.string().min(1).max(8_000);
const evidenceIds = z.array(z.string().min(1).max(256)).max(100);
const instant = z.number().finite().nonnegative();
const period = z.object({ from: instant, to: instant }).refine(value => value.from < value.to);

export const ReportBusinessAnalysisSchema = z.object({
  schemaVersion: z.literal('report.business.v1'),
  purpose: text,
  syntheticTestData: z.boolean(),
  configurationAsOf: z.string().datetime(),
  sections: z.array(z.object({
    id: z.string().min(1).max(256),
    title: text,
    question: text,
    summary: text,
    configured: z.enum(['configured', 'not_configured', 'unknown']),
    status: z.enum(['available', 'partial', 'unavailable']),
    configurationRefs: evidenceIds.optional(),
    metrics: z.array(z.object({
      label: text, value: text, unit: text.optional(), timeBasis: text,
      observedAt: z.string().datetime().optional(),
    })).max(100),
    comparison: z.object({
      status: z.enum(['available', 'unavailable']), label: text,
      current: text.optional(), baseline: text.optional(), change: text.optional(), reason: text.optional(),
    }).optional(),
    findings: z.array(z.object({ title: text, statement: text, evidenceIds })).max(100),
    coverage: z.object({
      statement: text, missingPeriods: z.array(period).max(1_000).optional(),
      cameraHealth: text, changes: z.array(text).max(100),
    }),
    series: z.array(z.object({
      label: text, unit: text,
      points: z.array(z.object({ from: instant, to: instant, value: z.number().finite().nullable() })
        .refine(value => value.from < value.to)).max(1_000),
    })).max(20).optional(),
  })).max(100),
  incidents: z.array(z.object({
    id: z.string().min(1).max(256), when: instant, lastObservedAt: instant.optional(),
    cameraId: z.string().min(1).max(256).optional(), typeKey: text.optional(),
    status: z.enum(['active', 'closed', 'unknown']).optional(),
    where: text, type: text, what: text, state: text, evidenceIds,
    recordingAvailable: z.boolean().optional(),
  })).max(200),
  actions: z.array(z.object({ text, evidenceIds })).max(50),
  continuity: z.object({ status: z.enum(['available', 'unavailable']), statement: text }),
  limitations: z.array(text).max(100),
});

export type ReportBusinessAnalysis = z.infer<typeof ReportBusinessAnalysisSchema>;
