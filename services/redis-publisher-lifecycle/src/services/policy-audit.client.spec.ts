import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { resolvePolicyAuditTlsOptions } from './policy-audit.client';

describe('resolvePolicyAuditTlsOptions', () => {
  let directory: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'veyviz-redis-publisher-policy-audit-ca-'));
  });

  afterEach(() => {
    rmSync(directory, { force: true, recursive: true });
  });

  it('uses the mounted internal CA for the policy-audit TLS transport', () => {
    const caPath = join(directory, 'internal-http-ca.crt');
    writeFileSync(caPath, 'test-ca');

    const result = resolvePolicyAuditTlsOptions(
      {
        INTERNAL_SERVICE_TLS_ENABLED: 'true',
        INTERNAL_SERVICE_CA_CERT_FILE: caPath,
      },
      'policy-audit-service',
    );

    expect(result).toMatchObject({
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true,
      servername: 'policy-audit-service',
    });
    expect(result?.ca).toEqual([Buffer.from('test-ca')]);
  });

  it('fails closed when TLS is enabled without a readable CA', () => {
    expect(() =>
      resolvePolicyAuditTlsOptions({
        INTERNAL_SERVICE_TLS_ENABLED: 'true',
        INTERNAL_SERVICE_CA_CERT_FILE: join(directory, 'missing.crt'),
      }),
    ).toThrow(/CA certificate is missing or unreadable/);
  });

  it('allows explicit local plaintext mode', () => {
    expect(resolvePolicyAuditTlsOptions({ INTERNAL_SERVICE_TLS_ENABLED: 'false' })).toBeUndefined();
  });
});
