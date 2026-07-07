import assert from 'node:assert/strict';
import { test } from 'node:test';

import { runSmtpAuthCheck } from './vendor-provider-smtp-auth-check.mjs';

function createMemoryFileReader(files) {
  return (path) => {
    if (!(path in files)) {
      const error = new Error(`ENOENT: no such file or directory, open '${path}'`);
      error.code = 'ENOENT';
      throw error;
    }
    return files[path];
  };
}

test('SMTP auth check verifies reports credentials with canonical pass env and redacts values', async () => {
  const calls = [];
  const result = await runSmtpAuthCheck({
    env: {
      SMTP_HOST: 'smtp-relay.brevo.com',
      SMTP_PORT: '587',
      SMTP_SECURE: 'false',
      VEYVIZ_REPORTS_SMTP_USER: 'reports-user@example.com',
      VEYVIZ_REPORTS_SMTP_PASS: 'super-secret-report-pass',
    },
    createTransport(config) {
      calls.push(config);
      return { verify: async () => true };
    },
  });

  assert.equal(result.ok, true, JSON.stringify(result.failed));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].auth.user, 'reports-user@example.com');
  assert.equal(calls[0].auth.pass, 'super-secret-report-pass');
  assert.equal(result.host, 'smtp-relay.brevo.com');
  assert.equal(result.port, 587);
  assert.equal(result.secure, false);
  assert.equal(result.credentialSources.user, 'VEYVIZ_REPORTS_SMTP_USER');
  assert.equal(result.credentialSources.pass, 'VEYVIZ_REPORTS_SMTP_PASS');
  assert.doesNotMatch(JSON.stringify(result), /reports-user@example\.com/);
  assert.doesNotMatch(JSON.stringify(result), /super-secret-report-pass/);
});

test('SMTP auth check accepts VEYVIZ_REPORTS_SMTP_PASSWORD as compatibility alias', async () => {
  const calls = [];
  const result = await runSmtpAuthCheck({
    env: {
      SMTP_HOST: 'smtp.example.com',
      VEYVIZ_REPORTS_SMTP_USER: 'alias-user',
      VEYVIZ_REPORTS_SMTP_PASSWORD: 'alias-pass',
    },
    createTransport(config) {
      calls.push(config);
      return { verify: async () => true };
    },
  });

  assert.equal(result.ok, true, JSON.stringify(result.failed));
  assert.equal(calls[0].auth.pass, 'alias-pass');
  assert.equal(result.credentialSources.pass, 'VEYVIZ_REPORTS_SMTP_PASSWORD');
  assert.doesNotMatch(JSON.stringify(result), /alias-pass/);
});

test('SMTP auth check prefers mounted runtime secret files over direct env values', async () => {
  const calls = [];
  const result = await runSmtpAuthCheck({
    env: {
      SMTP_HOST: 'smtp.example.com',
      SMTP_USER: 'direct-user',
      SMTP_PASS: 'direct-pass',
      SMTP_USER_FILE: '/run/secrets/veyviz/SMTP_USER',
      SMTP_PASS_FILE: '/run/secrets/veyviz/SMTP_PASS',
    },
    readTextFile: createMemoryFileReader({
      '/run/secrets/veyviz/SMTP_USER': 'file-user\n',
      '/run/secrets/veyviz/SMTP_PASS': 'file-pass\n',
    }),
    createTransport(config) {
      calls.push(config);
      return { verify: async () => true };
    },
  });

  assert.equal(result.ok, true, JSON.stringify(result.failed));
  assert.equal(calls[0].auth.user, 'file-user');
  assert.equal(calls[0].auth.pass, 'file-pass');
  assert.equal(result.credentialSources.user, 'SMTP_USER_FILE');
  assert.equal(result.credentialSources.pass, 'SMTP_PASS_FILE');
  assert.doesNotMatch(JSON.stringify(result), /file-user|file-pass|direct-user|direct-pass/);
});

test('SMTP auth check classifies provider 535 invalid login as auth failure without leaking credentials', async () => {
  const result = await runSmtpAuthCheck({
    env: {
      SMTP_HOST: 'smtp.example.com',
      SMTP_USER: 'bad-user',
      SMTP_PASS: 'bad-pass',
    },
    createTransport() {
      return {
        verify: async () => {
          const error = new Error('Invalid login: 535 5.7.8 Authentication failed');
          error.code = 'EAUTH';
          throw error;
        },
      };
    },
  });

  assert.equal(result.ok, false);
  assert.equal(result.failureKind, 'smtp_auth_failed');
  assert.ok(result.failed.some((check) => check.name === 'smtp auth verify'));
  assert.match(result.failed[0].detail, /SMTP provider rejected/);
  assert.doesNotMatch(JSON.stringify(result), /bad-user|bad-pass/);
});

test('SMTP auth check fails closed when required connection or credential inputs are missing', async () => {
  const result = await runSmtpAuthCheck({
    env: {
      SMTP_HOST: 'smtp.example.com',
      SMTP_USER: 'user-only',
    },
    createTransport() {
      throw new Error('createTransport should not be called');
    },
  });

  assert.equal(result.ok, false);
  assert.equal(result.failureKind, 'smtp_config_incomplete');
  assert.ok(result.failed.some((check) => check.name === 'smtp password configured'));
});
