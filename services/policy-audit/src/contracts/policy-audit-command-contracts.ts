export const POLICY_AUDIT_NATIVE_COMMANDS = [
  'policy-audit.record',
  'policy-audit.list',
  'policy-audit.list-by-action',
  'policy-audit.list-by-actions',
  'policy-audit.verify-chain',
] as const;

export const POLICY_AUDIT_TOPOLOGY_COMPATIBILITY_COMMANDS = [
  'iam.audit.record',
  'iam.audit.list',
] as const;

export const POLICY_AUDIT_EXTRACTION_CONTRACT = {
  ownerService: 'policy-audit-service',
  privateDb: 'veyviz_policy_audit',
  appUser: 'veyviz_policy_audit_app',
  nativeCommandCount: POLICY_AUDIT_NATIVE_COMMANDS.length,
  topologyCompatibilityCommandCount: POLICY_AUDIT_TOPOLOGY_COMPATIBILITY_COMMANDS.length,
  runtimeTrafficSwitched: false,
  topologyCompatibilityPreserved: true,
  productionReady: false,
} as const;
