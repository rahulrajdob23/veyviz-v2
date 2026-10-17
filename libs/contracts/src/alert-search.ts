import { z } from 'zod';

// Only canonical classifications with human mobile headings are eligible for alias expansion.
export const ALERT_SEARCH_TYPE_CODES = [
  "ai_rule_restricted_presence",
  "crowd_threshold_exceeded",
  "watchlist_match",
  "motion_detected",
  "line_crossing",
  "intrusion_detected",
  "loitering_detected",
  "camera_offline",
  "fight",
  "unattended_baggage",
  "ai_rule_queue_threshold",
  "ai_rule_dwell_threshold",
  "perimeter",
  "tamper",
  "cameras_offline",
  "video_publishing_blocked",
  "intrusion",
  "glass_break",
  "fire",
  "escalator",
  "lnpr_detection",
  "lpr_monitored_vehicle",
  "lpr_restricted_vehicle",
  "lpr_authority_flagged",
  "lpr_visit_escalated"
] as const;
export const AlertSearchTypeAliasesSchema = z.array(z.enum(ALERT_SEARCH_TYPE_CODES))
  .min(1).max(ALERT_SEARCH_TYPE_CODES.length).transform(values => [...new Set(values)]);

// HTTP uses one comma-separated value; validated gateway-to-owner RPC carries an array.
export const AlertSearchTypeAliasesHttpSchema = z.string()
  .transform(value => value.split(',')).pipe(AlertSearchTypeAliasesSchema);
