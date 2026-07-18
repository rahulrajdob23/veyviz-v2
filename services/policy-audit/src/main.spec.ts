import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadPolicyAuditTlsOptions } from './main';

describe('Policy Audit internal TLS', () => {
  it('fails closed when required server assets are absent', () => {
    expect(() =>
      loadPolicyAuditTlsOptions({
        INTERNAL_SERVICE_TLS_ENABLED: 'true',
        INTERNAL_SERVICE_CERT_DIR: path.join(tmpdir(), 'missing-policy-audit-pki'),
      }),
    ).toThrow('policy-audit internal TLS assets are missing');
  });

  it('loads the policy-audit server certificate and key', () => {
    const certDir = mkdtempSync(path.join(tmpdir(), 'policy-audit-pki-'));
    try {
      writeFileSync(path.join(certDir, 'policy-audit-service.crt'), 'certificate');
      writeFileSync(path.join(certDir, 'policy-audit-service.key'), 'private-key');
      const options = loadPolicyAuditTlsOptions({
        INTERNAL_SERVICE_TLS_ENABLED: 'true',
        INTERNAL_SERVICE_CERT_DIR: certDir,
      });
      expect(options?.cert.toString()).toBe('certificate');
      expect(options?.key.toString()).toBe('private-key');
      expect(options?.minVersion).toBe('TLSv1.2');
    } finally {
      rmSync(certDir, { recursive: true, force: true });
    }
  });

  it('permits explicit TLS disablement only for local validation', () => {
    expect(loadPolicyAuditTlsOptions({ INTERNAL_SERVICE_TLS_ENABLED: 'false' })).toBeUndefined();
  });
});
