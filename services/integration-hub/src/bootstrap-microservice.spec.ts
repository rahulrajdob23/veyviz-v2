import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  buildInternalServiceServerTlsOptions,
  resolveBootstrapBinding,
  type BootstrapOptions,
} from './bootstrap-microservice';

const options: BootstrapOptions = {
  serviceLabel: 'integration hub service',
  hostEnvKeys: ['INTEGRATION_HUB_HOST'],
  portEnvKeys: ['INTEGRATION_HUB_SERVICE_PORT', 'INTEGRATION_HUB_PORT'],
  defaultPort: 7016,
  tlsCertName: 'integration-hub-service',
  tlsEnabledEnvKeys: ['INTEGRATION_HUB_SERVICE_TLS_ENABLED', 'INTEGRATION_HUB_TLS_ENABLED'],
};

test('the default binding is the port the Dockerfile exposes', () => {
  assert.deepEqual(resolveBootstrapBinding(options, {}), {
    host: '0.0.0.0',
    port: 7016,
  });

  assert.deepEqual(
    resolveBootstrapBinding(options, {
      INTEGRATION_HUB_HOST: '127.0.0.2',
      INTEGRATION_HUB_SERVICE_PORT: '7116',
    }),
    { host: '127.0.0.2', port: 7116 },
  );

  // INTEGRATION_HUB_PORT is the second key, so it is read only when the first is absent.
  assert.deepEqual(resolveBootstrapBinding(options, { INTEGRATION_HUB_PORT: '7117' }), {
    host: '0.0.0.0',
    port: 7117,
  });
  assert.deepEqual(
    resolveBootstrapBinding(options, {
      INTEGRATION_HUB_SERVICE_PORT: '7116',
      INTEGRATION_HUB_PORT: '7117',
    }),
    { host: '0.0.0.0', port: 7116 },
  );
});

test('the flag off gives a plaintext listener, with no TLS options at all', () => {
  for (const off of ['false', '0', 'off', 'FALSE', 'Off']) {
    assert.equal(
      buildInternalServiceServerTlsOptions('integration-hub-service', [], {
        INTERNAL_SERVICE_TLS_ENABLED: off,
      }),
      undefined,
      `${off} should read as disabled`,
    );
  }
});

test('the service-specific key wins over the shared one, in declared order', () => {
  const certDir = mkdtempSync(join(tmpdir(), 'integration-hub-pki-order-'));
  try {
    writeFileSync(join(certDir, 'integration-hub-service.crt'), 'certificate');
    writeFileSync(join(certDir, 'integration-hub-service.key'), 'private-key');

    // A cell that turns TLS off for this service alone must not be overridden by the shared
    // default, and a cell that turns it on for this service alone must not be overridden by a
    // shared 'false'.
    assert.equal(
      buildInternalServiceServerTlsOptions('integration-hub-service', options.tlsEnabledEnvKeys, {
        INTEGRATION_HUB_SERVICE_TLS_ENABLED: 'false',
        INTERNAL_SERVICE_TLS_ENABLED: 'true',
        INTERNAL_SERVICE_CERT_DIR: certDir,
      }),
      undefined,
    );

    assert.ok(
      buildInternalServiceServerTlsOptions('integration-hub-service', options.tlsEnabledEnvKeys, {
        INTEGRATION_HUB_TLS_ENABLED: 'true',
        INTERNAL_SERVICE_TLS_ENABLED: 'false',
        INTERNAL_SERVICE_CERT_DIR: certDir,
      }),
    );
  } finally {
    rmSync(certDir, { recursive: true, force: true });
  }
});

// MUTATION PROOF: change `readTlsEnabledEnv`'s fallback from 'true' to 'false' and this goes
// green-to-red the wrong way round — it stops throwing, and the listener is plaintext on a cell
// that configured nothing.
test('no flag anywhere means TLS on — the default is not plaintext', () => {
  assert.throws(
    () =>
      buildInternalServiceServerTlsOptions('integration-hub-service', options.tlsEnabledEnvKeys, {
        INTERNAL_SERVICE_CERT_DIR: join(tmpdir(), 'integration-hub-pki-absent'),
      }),
    /Internal service TLS assets are missing/,
  );
});

test('the flag on builds server TLS from the named cert and key files', () => {
  const certDir = mkdtempSync(join(tmpdir(), 'integration-hub-pki-'));
  try {
    writeFileSync(join(certDir, 'integration-hub-service.crt'), 'certificate');
    writeFileSync(join(certDir, 'integration-hub-service.key'), 'private-key');

    const tls = buildInternalServiceServerTlsOptions('integration-hub-service', [], {
      INTERNAL_SERVICE_TLS_ENABLED: 'true',
      INTERNAL_SERVICE_CERT_DIR: certDir,
    });

    // The file names are the contract with the `internal-http-pki` secret: it is keyed
    // `<tlsCertName>.crt` / `<tlsCertName>.key`, so a rename here is a deploy-side break.
    assert.equal(tls?.cert?.toString(), 'certificate');
    assert.equal(tls?.key?.toString(), 'private-key');
    assert.equal(tls?.minVersion, 'TLSv1.2');
    // Server-auth only: device and service-client mTLS terminate elsewhere, and asking internal
    // callers for a client certificate here would refuse every service that has none.
    assert.equal(tls?.requestCert, false);
    assert.equal(tls?.rejectUnauthorized, false);
  } finally {
    rmSync(certDir, { recursive: true, force: true });
  }
});

// MUTATION PROOF: replace the `existsSync` throw with `return undefined` and this goes red —
// which is the whole point. A half-provisioned secret must not degrade to an unencrypted
// listener carrying webhook payloads and provider references.
test('missing TLS assets with the flag on fail loudly, never silently plaintext', () => {
  const certDir = mkdtempSync(join(tmpdir(), 'integration-hub-pki-partial-'));
  try {
    // Only the certificate is present. A half-provisioned secret is the realistic failure.
    writeFileSync(join(certDir, 'integration-hub-service.crt'), 'certificate');

    assert.throws(
      () =>
        buildInternalServiceServerTlsOptions('integration-hub-service', [], {
          INTERNAL_SERVICE_TLS_ENABLED: 'true',
          INTERNAL_SERVICE_CERT_DIR: certDir,
        }),
      /Internal service TLS assets are missing for integration-hub-service/,
    );
  } finally {
    rmSync(certDir, { recursive: true, force: true });
  }
});
