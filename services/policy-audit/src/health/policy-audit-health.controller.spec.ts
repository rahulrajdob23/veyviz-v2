import { PolicyAuditHealthController } from './policy-audit-health.controller';

describe('PolicyAuditHealthController', () => {
  const previousEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...previousEnv };
  });

  it('returns live pass without tenant data', () => {
    const result = new PolicyAuditHealthController().live();
    expect(result.status).toBe('pass');
    expect(result.tenantSafety.tenantDataExposed).toBe(false);
    expect(result.tenantSafety.tenantAuthorizationBypassed).toBe(false);
  });

  it('marks ready and deep warn until private DB and traffic switch are configured', () => {
    const controller = new PolicyAuditHealthController();
    expect(controller.ready().status).toBe('warn');
    expect(controller.deep().status).toBe('warn');
  });

  it('marks ready and deep pass with private DB and traffic switch metadata', () => {
    process.env.POLICY_AUDIT_DB_NAME = 'veyviz_policy_audit';
    process.env.POLICY_AUDIT_DB_USER = 'veyviz_policy_audit_app';
    process.env.POLICY_AUDIT_TRAFFIC_SWITCHED = 'true';

    const controller = new PolicyAuditHealthController();
    expect(controller.ready().status).toBe('pass');
    expect(controller.deep().status).toBe('pass');
  });
});
