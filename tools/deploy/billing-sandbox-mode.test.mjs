#!/usr/bin/env node
import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PAYMENT_PROVIDER_MODE_KEY,
  SANDBOX_ENVIRONMENT,
  findSandboxModeSettings,
  findSandboxViolations,
  loadProfiles,
} from './billing-sandbox-mode.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const helmDir = path.join(root, 'deploy/helm/veyviz-hub');

const PROFILES = [
  'values.yaml',
  'veyviz-product-premium-shared-cost.yaml',
  'veyviz-staging-premium-shared-cost.yaml',
  'vevyiz-tenants-premium-shared-cost.yaml',
];

/**
 * THE FAILING DIRECTION FIRST, AND ON FIXTURES, because today no profile sets a billing
 * environment at all: a gate written only against the real files would pass because there is
 * nothing to catch, which is indistinguishable from a gate that cannot fail. These four cases are
 * the mutation test pack 13 § 10 requires, run every time rather than once by hand.
 */

test('sandbox mode in a non-staging profile is a violation, in every shape a chart can express it', () => {
  const mappingShape = {
    file: 'fixture-mapping.yaml',
    values: {
      global: { environment: 'prod' },
      billing: { env: { [PAYMENT_PROVIDER_MODE_KEY]: 'sandbox' } },
    },
  };
  const listShape = {
    file: 'fixture-list.yaml',
    values: {
      global: { environment: 'prod' },
      billing: { env: [{ name: PAYMENT_PROVIDER_MODE_KEY, value: 'sandbox' }] },
    },
  };
  // Renamed/moved block: the walk is over the whole document, so hiding the setting somewhere
  // else does not switch the gate off.
  const movedShape = {
    file: 'fixture-moved.yaml',
    values: {
      global: { environment: 'prod' },
      services: { somethingElse: { extraEnv: { [PAYMENT_PROVIDER_MODE_KEY]: 'sandbox' } } },
    },
  };
  // No environment declared at all. The service's own boot guard refuses this; the gate must not
  // let it reach a cell to be discovered by a crash loop.
  const unsetShape = {
    file: 'fixture-unset.yaml',
    values: { billing: { env: { [PAYMENT_PROVIDER_MODE_KEY]: 'sandbox' } } },
  };

  for (const profile of [mappingShape, listShape, movedShape, unsetShape]) {
    const violations = findSandboxViolations([profile]);
    assert.equal(violations.length, 1, `${profile.file} must be refused`);
    assert.equal(violations[0].file, profile.file);
  }
  assert.equal(findSandboxViolations([unsetShape])[0].environment, '(unset)');
});

test('sandbox mode in the staging profile is allowed', () => {
  assert.deepEqual(
    findSandboxViolations([
      {
        file: 'fixture-staging.yaml',
        values: {
          global: { environment: SANDBOX_ENVIRONMENT },
          billing: { env: { [PAYMENT_PROVIDER_MODE_KEY]: 'sandbox' } },
        },
      },
    ]),
    [],
  );
});

test('a live provider in a non-staging profile is allowed', () => {
  assert.deepEqual(
    findSandboxViolations([
      {
        file: 'fixture-live.yaml',
        values: {
          global: { environment: 'prod' },
          billing: { env: { [PAYMENT_PROVIDER_MODE_KEY]: 'razorpay' } },
        },
      },
    ]),
    [],
  );
});

test('the setting is matched by key and value, not by the word sandbox appearing somewhere', () => {
  // A comment, a hostname or an unrelated key containing "sandbox" must not trip the gate; a gate
  // that reddens on healthy input gets switched off.
  assert.deepEqual(
    findSandboxModeSettings({
      note: 'sandbox is only for staging',
      sandboxUrl: 'https://sandbox.example.com',
      [PAYMENT_PROVIDER_MODE_KEY]: 'razorpay',
    }),
    [],
  );
  assert.deepEqual(findSandboxModeSettings({ [PAYMENT_PROVIDER_MODE_KEY]: ' sandbox ' }), [
    PAYMENT_PROVIDER_MODE_KEY,
  ]);
});

/** Then the real subject. */

test('no deployed profile renders sandbox payment mode outside staging', () => {
  const profiles = loadProfiles(helmDir, PROFILES);
  assert.equal(profiles.length, PROFILES.length);
  assert.deepEqual(
    findSandboxViolations(profiles),
    [],
    'a non-staging profile renders sandbox payment mode',
  );
});

test('the profiles this gate reads still declare the environment it discriminates on', () => {
  // Without this, `global.environment` being renamed would make every profile read "(unset)" — and
  // since none sets sandbox mode today, the gate would keep passing while checking nothing.
  const byFile = Object.fromEntries(
    loadProfiles(helmDir, PROFILES).map((profile) => [
      profile.file,
      profile.values?.global?.environment,
    ]),
  );
  assert.equal(byFile['veyviz-staging-premium-shared-cost.yaml'], SANDBOX_ENVIRONMENT);
  assert.equal(byFile['veyviz-product-premium-shared-cost.yaml'], 'prod');
  assert.equal(byFile['vevyiz-tenants-premium-shared-cost.yaml'], 'prod');
});
