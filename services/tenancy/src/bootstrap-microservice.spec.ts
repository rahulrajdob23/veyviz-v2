import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Transport } from '@nestjs/microservices';
import { resolveInternalServiceToken } from './bootstrap-microservice';
import {
  TENANCY_BOOTSTRAP_OPTIONS,
  buildTenancyMicroserviceOptions,
} from './tenancy-microservice-options';

/**
 * These assert on `buildTenancyMicroserviceOptions`, which is the exact function `main.ts`'s
 * `bootstrapMicroservice` call ends up invoking. Nothing here rebuilds an equivalent options
 * object: dropping `tlsOptions` from the bootstrap, or renaming the cert in the options module,
 * has to fail one of these.
 */

function withCertDir<T>(run: (certDir: string) => T): T {
  const certDir = mkdtempSync(join(tmpdir(), 'tenancy-http-pki-'));
  try {
    writeFileSync(join(certDir, 'tenancy-service.crt'), 'certificate');
    writeFileSync(join(certDir, 'tenancy-service.key'), 'private-key');
    return run(certDir);
  } finally {
    rmSync(certDir, { recursive: true, force: true });
  }
}

function tcp(options: ReturnType<typeof buildTenancyMicroserviceOptions>) {
  return (options as { transport: unknown; options: Record<string, unknown> }).options;
}

test('the shipped options name the tenancy TLS certificate exactly', () => {
  // The file names are the contract with the `internal-http-pki` secret. A rename here without a
  // matching key pair in that secret is a crash loop, so the literal is pinned.
  assert.equal(TENANCY_BOOTSTRAP_OPTIONS.tlsCertName, 'tenancy-service');
  assert.deepEqual(TENANCY_BOOTSTRAP_OPTIONS.tlsEnabledEnvKeys, [
    'TENANCY_SERVICE_TLS_ENABLED',
    'TENANCY_TLS_ENABLED',
  ]);
});

test('the shipped options bind the host and port the hand-rolled bootstrap used', () => {
  const built = buildTenancyMicroserviceOptions({
    INTERNAL_SERVICE_TLS_ENABLED: 'false',
  });

  assert.equal((built as { transport: unknown }).transport, Transport.TCP);
  assert.equal(tcp(built).host, '0.0.0.0');
  assert.equal(tcp(built).port, 7015);
});

test('TENANCY_SERVICE_PORT outranks TENANCY_PORT, and TENANCY_HOST sets the bind address', () => {
  const both = buildTenancyMicroserviceOptions({
    INTERNAL_SERVICE_TLS_ENABLED: 'false',
    TENANCY_HOST: '127.0.0.2',
    TENANCY_SERVICE_PORT: '7115',
    TENANCY_PORT: '7116',
  });
  assert.equal(tcp(both).host, '127.0.0.2');
  assert.equal(tcp(both).port, 7115);

  const fallback = buildTenancyMicroserviceOptions({
    INTERNAL_SERVICE_TLS_ENABLED: 'false',
    TENANCY_PORT: '7116',
  });
  assert.equal(tcp(fallback).port, 7116);
});

test('the shipped options carry real TLS material, not a placeholder', () => {
  withCertDir((certDir) => {
    const built = buildTenancyMicroserviceOptions({
      INTERNAL_SERVICE_TLS_ENABLED: 'true',
      INTERNAL_SERVICE_CERT_DIR: certDir,
    });
    const tls = tcp(built).tlsOptions as {
      cert: Buffer;
      key: Buffer;
      minVersion: string;
      requestCert: boolean;
      rejectUnauthorized: boolean;
    };

    // If `tlsOptions` is ever dropped from the bootstrap this line throws on undefined, which is
    // the regression the previous spec could not see.
    assert.equal(tls.cert.toString(), 'certificate');
    assert.equal(tls.key.toString(), 'private-key');
    assert.equal(tls.minVersion, 'TLSv1.2');
    // Server-auth only: device and service-client mTLS terminate elsewhere, and demanding a client
    // certificate here would refuse every internal caller that has none.
    assert.equal(tls.requestCert, false);
    assert.equal(tls.rejectUnauthorized, false);
  });
});

test('no flag anywhere means TLS on — the shipped default is not plaintext', () => {
  assert.throws(
    () =>
      buildTenancyMicroserviceOptions({
        INTERNAL_SERVICE_CERT_DIR: join(tmpdir(), 'tenancy-pki-absent'),
      }),
    /Internal service TLS assets are missing for tenancy-service/,
  );
});

test('a half-provisioned secret fails loudly, never silently plaintext', () => {
  const certDir = mkdtempSync(join(tmpdir(), 'tenancy-http-pki-partial-'));
  try {
    // Certificate present, key absent — the realistic half-provisioned secret.
    writeFileSync(join(certDir, 'tenancy-service.crt'), 'certificate');

    assert.throws(
      () =>
        buildTenancyMicroserviceOptions({
          INTERNAL_SERVICE_TLS_ENABLED: 'true',
          INTERNAL_SERVICE_CERT_DIR: certDir,
        }),
      /Internal service TLS assets are missing for tenancy-service/,
    );
  } finally {
    rmSync(certDir, { recursive: true, force: true });
  }
});

test('the flag off gives a plaintext listener, for every accepted off spelling', () => {
  for (const off of ['false', '0', 'off', 'FALSE', 'Off']) {
    const built = buildTenancyMicroserviceOptions({
      INTERNAL_SERVICE_TLS_ENABLED: off,
    });
    assert.equal(tcp(built).tlsOptions, undefined, `${off} should read as disabled`);
  }
});

test('the tenancy-specific flag outranks the shared one, in declared order', () => {
  withCertDir((certDir) => {
    // A cell disabling TLS for tenancy alone must not be overridden by the shared default...
    assert.equal(
      tcp(
        buildTenancyMicroserviceOptions({
          TENANCY_SERVICE_TLS_ENABLED: 'false',
          INTERNAL_SERVICE_TLS_ENABLED: 'true',
          INTERNAL_SERVICE_CERT_DIR: certDir,
        }),
      ).tlsOptions,
      undefined,
    );

    // ...and enabling it for tenancy alone must not be overridden by a shared 'false'.
    assert.ok(
      tcp(
        buildTenancyMicroserviceOptions({
          TENANCY_TLS_ENABLED: 'true',
          INTERNAL_SERVICE_TLS_ENABLED: 'false',
          INTERNAL_SERVICE_CERT_DIR: certDir,
        }),
      ).tlsOptions,
    );
  });
});

test('the mounted token file outranks the plain environment value', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tenancy-token-'));
  try {
    const tokenFile = join(dir, 'INTERNAL_SERVICE_TOKEN');
    writeFileSync(tokenFile, '  mounted-token\n');

    assert.equal(
      resolveInternalServiceToken('tenancy service', {
        INTERNAL_SERVICE_TOKEN_FILE: tokenFile,
        INTERNAL_SERVICE_TOKEN: 'stale-configmap-token',
      }),
      'mounted-token',
    );

    assert.equal(
      resolveInternalServiceToken('tenancy service', {
        INTERNAL_SERVICE_TOKEN: 'plain-token',
      }),
      'plain-token',
    );

    assert.throws(
      () => resolveInternalServiceToken('tenancy service', {}),
      /INTERNAL_SERVICE_TOKEN is required for tenancy service/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
