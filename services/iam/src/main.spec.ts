import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadTlsOptions } from './main';

describe('IAM internal TLS server', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('uses server-only TLS without requiring a caller certificate', () => {
    const certDir = mkdtempSync(join(tmpdir(), 'veyviz-iam-tls-'));
    try {
      writeFileSync(join(certDir, 'iam-service.crt'), 'cert');
      writeFileSync(join(certDir, 'iam-service.key'), 'key');
      process.env.IAM_SERVICE_TLS_ENABLED = 'true';
      process.env.INTERNAL_SERVICE_CERT_DIR = certDir;

      expect(loadTlsOptions()).toMatchObject({
        minVersion: 'TLSv1.2',
        requestCert: false,
        rejectUnauthorized: false,
      });
    } finally {
      rmSync(certDir, { recursive: true, force: true });
    }
  });
});
