import { z } from 'zod';
import { AlertTypeSchema } from './enums';
import {
  CameraCalibrationRuleCountBehaviorSchema,
  CameraCalibrationRuleObjectClassSchema,
} from './camera-calibration';
import { IanaTimezoneSchema } from './timezone';

const LocalTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const DAYS_OF_WEEK = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
const DayOfWeekSchema = z.enum(DAYS_OF_WEEK);

export const AiRuleCriteriaHashSchema = z.string().regex(/^sha256:[a-f0-9]{64}$/);

export const AiRuleCriteriaSeveritySchema = z.enum(['low', 'medium', 'high', 'critical']);

// One validator, two callers. A rule's timezone and a site's timezone are the
// same thing and must not drift apart.
export const AiRuleTimezoneSchema = IanaTimezoneSchema;

export const AiRuleScheduleWindowSchema = z
  .object({
    daysOfWeek: z.array(DayOfWeekSchema).min(1).max(7),
    startLocal: LocalTimeSchema,
    endLocal: LocalTimeSchema,
  })
  .strict()
  .superRefine((window, ctx) => {
    if (new Set(window.daysOfWeek).size !== window.daysOfWeek.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'daysOfWeek cannot contain duplicate days',
        path: ['daysOfWeek'],
      });
    }

    if (window.startLocal === window.endLocal) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Window startLocal and endLocal cannot be the same',
        path: ['endLocal'],
      });
    }
  });

export const AiRuleAlwaysActiveScheduleSchema = z
  .object({
    mode: z.literal('always_active'),
    timezone: AiRuleTimezoneSchema,
  })
  .strict();

export const AiRuleWindowsScheduleSchema = z
  .object({
    mode: z.literal('windows'),
    timezone: AiRuleTimezoneSchema,
    windows: z.array(AiRuleScheduleWindowSchema).min(1).max(64),
  })
  .strict()
  .superRefine((schedule, ctx) => {
    const rangesByDay = new Map<number, Array<{ start: number; end: number }>>();

    const minutesFromLocalTime = (value: string) => {
      const [hours, minutes] = value.split(':').map(Number);
      return hours * 60 + minutes;
    };

    const addRange = (dayIndex: number, start: number, end: number) => {
      const ranges = rangesByDay.get(dayIndex) ?? [];
      ranges.push({ start, end });
      rangesByDay.set(dayIndex, ranges);
    };

    schedule.windows.forEach((window) => {
      const start = minutesFromLocalTime(window.startLocal);
      const end = minutesFromLocalTime(window.endLocal);

      window.daysOfWeek.forEach((day) => {
        const dayIndex = DAYS_OF_WEEK.indexOf(day);
        if (end > start) {
          addRange(dayIndex, start, end);
          return;
        }

        addRange(dayIndex, start, 24 * 60);
        addRange((dayIndex + 1) % DAYS_OF_WEEK.length, 0, end);
      });
    });

    for (const [dayIndex, ranges] of rangesByDay.entries()) {
      const sortedRanges = [...ranges].sort((left, right) => left.start - right.start);
      for (let index = 1; index < sortedRanges.length; index += 1) {
        const previous = sortedRanges[index - 1];
        const current = sortedRanges[index];
        if (current.start < previous.end) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Schedule windows overlap on ${DAYS_OF_WEEK[dayIndex]}`,
            path: ['windows'],
          });
          return;
        }
      }
    }
  });

export const AiRuleScheduleSchema = z.union([
  AiRuleAlwaysActiveScheduleSchema,
  AiRuleWindowsScheduleSchema,
]);

const AiRuleCriteriaIdentitySchema = z
  .object({
    tenantId: z.string().min(1),
    siteId: z.string().min(1),
    registryId: z.string().min(1),
    cameraId: z.string().min(1),
    calibrationVersion: z.number().int().positive(),
    geometryId: z.string().min(1),
    ruleId: z.string().min(1),
    ruleName: z.string().trim().min(1).max(120).optional(),
    alertTypeKey: AlertTypeSchema.optional(),
    criteriaRevisionId: z.string().min(1),
    criteriaHash: AiRuleCriteriaHashSchema,
    criteriaSummary: z.string().trim().min(1).max(240).optional(),
    active: z.boolean().default(true),
    enabled: z.boolean().default(true),
    severity: AiRuleCriteriaSeveritySchema,
    schedule: AiRuleScheduleSchema,
    contributesToOccupancy: z.boolean().default(false),
    contributesToAnalytics: z.boolean().default(true),
    createdAt: z.string().datetime({ offset: true }).optional(),
    createdBy: z.string().min(1).optional(),
    updatedAt: z.string().datetime({ offset: true }).optional(),
    updatedBy: z.string().min(1).optional(),
  })
  .strict();

export const AiRuleQueueCriteriaSchema = AiRuleCriteriaIdentitySchema.extend({
  intent: z.literal('queue_zone'),
  objectClass: CameraCalibrationRuleObjectClassSchema.default('person'),
  queueDepthThreshold: z.number().int().positive().optional(),
  crowdThreshold: z.number().int().positive().optional(),
  countBehavior: z
    .literal(CameraCalibrationRuleCountBehaviorSchema.Enum.count_latest)
    .default('count_latest'),
})
  .strict()
  .superRefine((criteria, ctx) => {
    if (criteria.queueDepthThreshold === undefined && criteria.crowdThreshold === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'A queue-depth or crowd-size threshold is required',
        path: ['queueDepthThreshold'],
      });
    }
  });

export const AiRuleCountCriteriaSchema = AiRuleCriteriaIdentitySchema.extend({
  intent: z.literal('count_zone'),
  objectClass: CameraCalibrationRuleObjectClassSchema.default('person'),
  countBehavior: z
    .literal(CameraCalibrationRuleCountBehaviorSchema.Enum.count_latest)
    .default('count_latest'),
}).strict();

export const AiRuleDwellCriteriaSchema = AiRuleCriteriaIdentitySchema.extend({
  intent: z.literal('dwell_zone'),
  objectClass: CameraCalibrationRuleObjectClassSchema.default('person'),
  dwellThresholdSeconds: z.number().int().positive(),
  minTrackConfidence: z.number().min(0).max(1).optional(),
}).strict();

const AiRuleRestrictedCriteriaBaseSchema = AiRuleCriteriaIdentitySchema.extend({
  intent: z.literal('restricted_zone'),
  objectClass: CameraCalibrationRuleObjectClassSchema.default('person'),
  presenceThreshold: z.number().int().positive().default(1),
  dwellThresholdSeconds: z.number().int().positive().optional(),
  alwaysActive: z.boolean().optional(),
}).strict();

export const AiRuleRestrictedCriteriaSchema = AiRuleRestrictedCriteriaBaseSchema.superRefine(
  (criteria, ctx) => {
    if (criteria.alwaysActive === true || criteria.schedule.mode === 'windows') {
      return;
    }

    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Restricted criteria requires alwaysActive=true or a windows schedule',
      path: ['alwaysActive'],
    });
  },
);

const AiRuleLprGateCriteriaBaseSchema = AiRuleCriteriaIdentitySchema.extend({
  intent: z.literal('lpr_gate'),
  objectClass: z.literal('vehicle').default('vehicle'),
  gateFlowRole: z.enum(['entry', 'exit', 'bidirectional']),
  automationAllowed: z.boolean().default(false),
}).strict();

export const AiRuleLprGateCriteriaSchema = AiRuleLprGateCriteriaBaseSchema;

export const AiRuleCriteriaSchema = z.union([
  AiRuleQueueCriteriaSchema,
  AiRuleCountCriteriaSchema,
  AiRuleDwellCriteriaSchema,
  AiRuleRestrictedCriteriaSchema,
  AiRuleLprGateCriteriaSchema,
]);

export type AiRuleCriteriaHash = z.infer<typeof AiRuleCriteriaHashSchema>;
export type AiRuleCriteriaSeverity = z.infer<typeof AiRuleCriteriaSeveritySchema>;
export type AiRuleScheduleWindow = z.infer<typeof AiRuleScheduleWindowSchema>;
export type AiRuleSchedule = z.infer<typeof AiRuleScheduleSchema>;
export type AiRuleQueueCriteria = z.infer<typeof AiRuleQueueCriteriaSchema>;
export type AiRuleCountCriteria = z.infer<typeof AiRuleCountCriteriaSchema>;
export type AiRuleDwellCriteria = z.infer<typeof AiRuleDwellCriteriaSchema>;
export type AiRuleRestrictedCriteria = z.infer<typeof AiRuleRestrictedCriteriaSchema>;
export type AiRuleLprGateCriteria = z.infer<typeof AiRuleLprGateCriteriaSchema>;
export type AiRuleCriteria = z.infer<typeof AiRuleCriteriaSchema>;
