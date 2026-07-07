export const LPR_COMMANDS = {
  lnprEvents: 'analytics.lnpr_events',
  lnprStats: 'analytics.lnpr_stats',
  visitSessions: 'analytics.lpr_visit_sessions',
  visitSession: 'analytics.lpr_visit_session',
  visitSummary: 'analytics.lpr_visit_summary',
  vehiclePoliciesList: 'analytics.lpr_vehicle_policies.list',
  vehiclePoliciesUpsert: 'analytics.lpr_vehicle_policies.upsert',
  vehiclePoliciesDelete: 'analytics.lpr_vehicle_policies.delete',
  purposesList: 'analytics.lpr_purposes.list',
  purposesReplace: 'analytics.lpr_purposes.replace',
  visitorLog: 'analytics.lpr_visit_sessions.visitor_log',
  visitDecision: 'analytics.lpr_visit_sessions.decision',
  authorityFlag: 'analytics.lpr_visit_sessions.authority_flag',
  recognitionsIngest: 'analytics.lpr_recognitions.ingest',
  visitSessionsRebuild: 'analytics.lpr_visit_sessions.rebuild',
} as const;

export const LPR_COMPATIBILITY_COMMANDS = Object.values(LPR_COMMANDS);

export type LprCompatibilityCommand = (typeof LPR_COMPATIBILITY_COMMANDS)[number];
