import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { requireRuntimeTokens } from './main';

const keys = [
  'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN',
  'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE',
  'IAM_INTERNAL_SERVICE_TOKEN',
  'IAM_INTERNAL_SERVICE_TOKEN_FILE',
] as const;
const original = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
const directories: string[] = [];

afterEach(() => {
  for (const key of keys) {
    const value = original[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

test('requires the IAM token needed before enrollment can reconcile device publish authority', () => {
  process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = 'device-identity-token';
  delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE;
  delete process.env.IAM_INTERNAL_SERVICE_TOKEN;
  process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE = join(tmpdir(), 'missing-iam-runtime-token');

  assert.throws(
    () => requireRuntimeTokens(),
    /IAM_INTERNAL_SERVICE_TOKEN_FILE does not exist for device runtime authorization/,
  );
});

test('loads both identity and IAM tokens from mounted files', () => {
  const directory = mkdtempSync(join(tmpdir(), 'veyviz-device-identity-'));
  directories.push(directory);
  const deviceIdentityToken = join(directory, 'device-identity-token');
  const iamToken = join(directory, 'iam-token');
  writeFileSync(deviceIdentityToken, 'device-token\n');
  writeFileSync(iamToken, 'iam-token\n');
  process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE = deviceIdentityToken;
  process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE = iamToken;
  delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN;
  delete process.env.IAM_INTERNAL_SERVICE_TOKEN;

  requireRuntimeTokens();

  assert.equal(process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN, 'device-token');
  assert.equal(process.env.IAM_INTERNAL_SERVICE_TOKEN, 'iam-token');
});
