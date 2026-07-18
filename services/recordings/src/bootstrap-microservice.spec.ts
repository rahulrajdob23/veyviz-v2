import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildInternalServiceServerTlsOptions,
  resolveBootstrapBindings,
  type BootstrapOptions,
} from './bootstrap-microservice';

describe('recordings hybrid bootstrap', () => {
  const options: BootstrapOptions = {
    serviceLabel: 'recordings service',
    hostEnvKeys: ['RECORDINGS_HOST'],
    portEnvKeys: ['RECORDINGS_PORT'],
    tlsCertName: 'recordings-service',
    tlsEnabledEnvKeys: ['RECORDINGS_SERVICE_TLS_ENABLED'],
    httpHostEnvKeys: ['RECORDINGS_INTERNAL_HTTP_HOST'],
    httpPortEnvKeys: ['RECORDINGS_INTERNAL_HTTP_PORT'],
  };

  it('preserves TCP defaults and adds a separate private HTTP binding', () => {
    expect(resolveBootstrapBindings(options, {})).toEqual({
      tcp: { host: '0.0.0.0', port: 7001 },
      http: { host: '0.0.0.0', port: 3000 },
    });
    expect(
      resolveBootstrapBindings(options, {
        RECORDINGS_HOST: '127.0.0.2',
        RECORDINGS_PORT: '7101',
        RECORDINGS_INTERNAL_HTTP_HOST: '127.0.0.3',
        RECORDINGS_INTERNAL_HTTP_PORT: '3100',
      }),
    ).toEqual({
      tcp: { host: '127.0.0.2', port: 7101 },
      http: { host: '127.0.0.3', port: 3100 },
    });
  });

  it('fails closed when enabled TLS assets are missing', () => {
    expect(() =>
      buildInternalServiceServerTlsOptions('recordings-service', [], {
        INTERNAL_SERVICE_TLS_ENABLED: 'true',
        INTERNAL_SERVICE_CERT_DIR: join(tmpdir(), 'missing-recordings-http-pki'),
      }),
    ).toThrow('Internal service TLS assets are missing');
  });

  it('loads one server-auth TLS posture for both HTTP and TCP listeners', () => {
    const certDir = mkdtempSync(join(tmpdir(), 'recordings-http-pki-'));
    try {
      writeFileSync(join(certDir, 'recordings-service.crt'), 'certificate');
      writeFileSync(join(certDir, 'recordings-service.key'), 'private-key');
      const tls = buildInternalServiceServerTlsOptions('recordings-service', [], {
        INTERNAL_SERVICE_TLS_ENABLED: 'true',
        INTERNAL_SERVICE_CERT_DIR: certDir,
      });

      expect(tls?.cert?.toString()).toBe('certificate');
      expect(tls?.key?.toString()).toBe('private-key');
      expect(tls).toEqual(
        expect.objectContaining({
          minVersion: 'TLSv1.2',
          requestCert: false,
          rejectUnauthorized: false,
        }),
      );
    } finally {
      rmSync(certDir, { recursive: true, force: true });
    }
  });

  it('permits explicit TLS disablement for the current private-cluster profile', () => {
    expect(
      buildInternalServiceServerTlsOptions('recordings-service', [], {
        INTERNAL_SERVICE_TLS_ENABLED: 'false',
      }),
    ).toBeUndefined();
  });
});
