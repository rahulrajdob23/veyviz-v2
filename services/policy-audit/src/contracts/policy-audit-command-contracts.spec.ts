import {
  POLICY_AUDIT_EXTRACTION_CONTRACT,
  POLICY_AUDIT_NATIVE_COMMANDS,
  POLICY_AUDIT_TOPOLOGY_COMPATIBILITY_COMMANDS,
} from './policy-audit-command-contracts';

describe('policy audit extraction contract', () => {
  it('declares native policy-audit commands', () => {
    expect(POLICY_AUDIT_NATIVE_COMMANDS).toEqual([
      'policy-audit.record',
      'policy-audit.list',
      'policy-audit.list-by-action',
      'policy-audit.list-by-actions',
      'policy-audit.verify-chain',
    ]);
  });

  it('preserves topology IAM audit compatibility commands', () => {
    expect(POLICY_AUDIT_TOPOLOGY_COMPATIBILITY_COMMANDS).toEqual([
      'iam.audit.record',
      'iam.audit.list',
    ]);
  });

  it('keeps production readiness false until runtime switch and DB execution', () => {
    expect(POLICY_AUDIT_EXTRACTION_CONTRACT).toMatchObject({
      ownerService: 'policy-audit-service',
      privateDb: 'veyviz_policy_audit',
      appUser: 'veyviz_policy_audit_app',
      runtimeTrafficSwitched: false,
      topologyCompatibilityPreserved: true,
      productionReady: false,
    });
  });
});
