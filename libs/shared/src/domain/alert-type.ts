import { z } from 'zod';

import {
  AlertCategorySchema,
  AlertThresholdsSchema,
  AlertTypeSchema,
  SeveritySchema,
} from './enums';
import { IdSchema } from './ids';

export const AlertTypeScopeSchema = z
  .object({
    siteIds: z.array(IdSchema).optional(),
    agentIds: z.array(IdSchema).optional(),
    floorIds: z.array(z.string()).optional(),
    zoneIds: z.array(z.string()).optional(),
    cameraIds: z.array(z.string()).optional(),
  })
  .partial();

export const AlertTypeNotificationsSchema = z
  .object({
    whatsapp: z.array(z.string()).optional(),
    email: z.array(z.string().email()).optional(),
    notifyOnSeverities: z.array(SeveritySchema).max(4).optional(),
  })
  .partial()
  .optional();

const AlertPolicyTimeSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm in 24-hour time');

export const AlertPolicyScheduleSchema = z
  .object({
    timezone: z.string().trim().min(1).max(64).default('UTC'),
    windows: z
      .array(
        z.object({
          days: z.array(z.number().int().min(0).max(6)).max(7).optional(),
          start: AlertPolicyTimeSchema,
          end: AlertPolicyTimeSchema,
        }),
      )
      .max(32)
      .optional(),
  })
  .partial();

export const AlertTagsSchema = z
  .array(z.string().trim().min(1).max(48))
  .max(12)
  .transform((tags) => Array.from(new Set(tags.map((tag) => tag.trim()).filter(Boolean))));

export const AlertTypeDefinitionSchema = z.object({
  id: IdSchema.optional(),
  tenantId: IdSchema.optional(),
  key: AlertTypeSchema,
  alertTypeKey: AlertTypeSchema.optional(),
  label: z.string().min(1),
  shortName: z.string().trim().min(1).max(32).optional(),
  iconKey: z.string().regex(/^[a-z][a-z0-9-]{0,47}$/).optional(),
  category: AlertCategorySchema,
  description: z.string().optional(),
  thresholds: AlertThresholdsSchema.optional(),
  defaultSeverity: SeveritySchema.default('medium'),
  isDefault: z.boolean().default(false),
  scope: AlertTypeScopeSchema.optional(),
  schedule: AlertPolicyScheduleSchema.optional(),
  alertTags: AlertTagsSchema.optional(),
  enabled: z.boolean().default(true),
  notifications: AlertTypeNotificationsSchema,
});

export const AlertTaxonomyEntrySchema = AlertTypeDefinitionSchema.pick({
  id: true,
  key: true,
  tenantId: true,
  label: true,
  shortName: true,
  iconKey: true,
  category: true,
  enabled: true,
  isDefault: true,
});

export type AlertTypeScope = z.infer<typeof AlertTypeScopeSchema>;
export type AlertTypeNotifications = z.infer<typeof AlertTypeNotificationsSchema>;
export type AlertPolicySchedule = z.infer<typeof AlertPolicyScheduleSchema>;
export type AlertTypeDefinition = z.infer<typeof AlertTypeDefinitionSchema>;
export type AlertTaxonomyEntry = z.infer<typeof AlertTaxonomyEntrySchema>;

export const DEFAULT_ALERT_TYPES: AlertTypeDefinition[] = [
  {
    key: 'watchlist_match',
    label: 'Watchlist match',
    category: 'suspicious',
    defaultSeverity: 'high',
    description: 'Face match with a configured watchlist entry.',
    isDefault: true,
    enabled: true,
  },
  {
    key: 'fight',
    label: 'Fight detected',
    category: 'suspicious',
    defaultSeverity: 'high',
    description: 'Violence detected by the video analytics pipeline.',
    isDefault: true,
    enabled: true,
  },
  {
    key: 'unattended_baggage',
    label: 'Unattended baggage',
    category: 'operational',
    defaultSeverity: 'medium',
    description: 'Abandoned bag or parcel detected.',
    isDefault: true,
    enabled: true,
  },
  {
    key: 'crowd_threshold_exceeded',
    label: 'Crowd threshold exceeded',
    category: 'operational',
    description: 'Occupancy exceeded the configured threshold.',
    thresholds: { low: 0, medium: 50, high: 80 },
    defaultSeverity: 'medium',
    isDefault: true,
    enabled: true,
  },
  {
    key: 'ai_rule_queue_threshold',
    label: 'Queue threshold exceeded',
    category: 'operational',
    description: 'Queue depth crossed the rule threshold for a camera-assigned AI queue zone.',
    thresholds: { low: 0, medium: 10, high: 25 },
    defaultSeverity: 'medium',
    isDefault: true,
    enabled: true,
  },
  {
    key: 'ai_rule_dwell_threshold',
    label: 'Dwell threshold exceeded',
    category: 'operational',
    description:
      'People or vehicles remained inside a dwell zone beyond the configured AI rule threshold.',
    defaultSeverity: 'medium',
    isDefault: true,
    enabled: true,
  },
  {
    key: 'ai_rule_restricted_presence',
    label: 'Restricted zone presence',
    category: 'suspicious',
    description: 'Presence was detected in a restricted AI rule zone during its active schedule.',
    thresholds: { low: 0, medium: 1, high: 3 },
    defaultSeverity: 'high',
    isDefault: true,
    enabled: true,
  },
  {
    key: 'perimeter',
    label: 'Perimeter breach',
    category: 'suspicious',
    defaultSeverity: 'high',
    isDefault: true,
    enabled: true,
  },
  {
    key: 'tamper',
    label: 'Camera tamper',
    category: 'operational',
    defaultSeverity: 'medium',
    isDefault: true,
    enabled: true,
  },
  {
    key: 'cameras_offline',
    label: 'Cameras offline',
    category: 'operational',
    description:
      'Cameras at a site, or on one floor of it, stopped sending video. Above the medium threshold this notifies; below it the alert is still raised so the outage is visible in the product.',
    // Percent of the group's cameras that are offline, not a camera count.
    //
    // `low` is the point at which an outage is worth showing in the product at
    // all: 0 means "as soon as one camera goes dark". `medium` is the point at
    // which it is worth interrupting someone: 50 means "more than half of this
    // group". `high` is not read by the rule — it is the top of the scale the
    // settings screen draws, as it is for the other entries here.
    thresholds: { low: 0, medium: 50, high: 75 },
    // The severity of the notifying band. The quiet band is always raised as
    // `low`, which is what the list below excludes.
    defaultSeverity: 'high',
    // This is what makes the lower band quiet, and it has to ship with the type
    // rather than live in the watcher: `alerts.create` takes the notification
    // policy from the stored alert-type row and ignores anything the producer
    // sends, so `NotificationService.notify` is the only place the decision can
    // be made. Without this list, a tenant that adds recipients to this row
    // would be messaged every time a single camera blinked.
    //
    // An operator who does want to be told about the smaller outages ticks
    // "low" on this row in Settings; that is the supported way to change it.
    notifications: { notifyOnSeverities: ['high', 'critical'] },
    isDefault: true,
    enabled: true,
  },
  {
    key: 'video_publishing_blocked',
    label: 'Site cannot send video',
    category: 'operational',
    description:
      'A site is being refused permission to send video, or has stopped asking for it. No camera at that site can reach the Live wall while this lasts.',
    // Critical rather than high: "more than half this site is dark" still leaves
    // something to watch. This one means the whole site is unreachable, which is
    // the shape of the outage that ran for 36 hours without anyone being told.
    defaultSeverity: 'critical',
    isDefault: true,
    enabled: true,
  },
  {
    key: 'intrusion',
    label: 'Intrusion',
    category: 'suspicious',
    defaultSeverity: 'high',
    isDefault: true,
    enabled: true,
  },
  {
    key: 'glass_break',
    label: 'Glass break',
    category: 'suspicious',
    defaultSeverity: 'high',
    isDefault: true,
    enabled: true,
  },
  {
    key: 'fire',
    label: 'Fire / smoke',
    category: 'suspicious',
    defaultSeverity: 'critical',
    isDefault: true,
    enabled: true,
  },
  {
    key: 'escalator',
    label: 'Escalator anomaly',
    category: 'operational',
    thresholds: { low: 0, medium: 25, high: 60 },
    defaultSeverity: 'medium',
    isDefault: true,
    enabled: true,
  },
  {
    key: 'lnpr_detection',
    label: 'License plate detected',
    category: 'operational',
    defaultSeverity: 'medium',
    description: 'Vehicle license plate recognized by LNPR AI pipeline.',
    isDefault: true,
    enabled: true,
  },
  {
    key: 'lpr_monitored_vehicle',
    label: 'Monitored vehicle detected',
    category: 'operational',
    defaultSeverity: 'medium',
    description: 'Vehicle matched a monitored plate policy configured in Hub.',
    isDefault: true,
    enabled: true,
  },
  {
    key: 'lpr_restricted_vehicle',
    label: 'Restricted vehicle detected',
    category: 'suspicious',
    defaultSeverity: 'high',
    description: 'Vehicle matched a restricted plate policy configured in Hub.',
    isDefault: true,
    enabled: true,
  },
  {
    key: 'lpr_authority_flagged',
    label: 'Vehicle flagged to authorities',
    category: 'suspicious',
    defaultSeverity: 'high',
    description:
      'Operator requested authority notification for a vehicle visit from the LPR workflow.',
    isDefault: true,
    enabled: true,
  },
  {
    key: 'lpr_visit_escalated',
    label: 'Vehicle visit escalated',
    category: 'suspicious',
    defaultSeverity: 'high',
    description: 'Operator escalated a vehicle visit for response in the LPR workflow.',
    isDefault: true,
    enabled: true,
  },
];
