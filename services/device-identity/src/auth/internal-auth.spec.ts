import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { requireDeviceIdentityInternalToken, requireMeasurementPlanControlToken } from './internal-auth';

const original = process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN;
const originalFile = process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE;

afterEach(() => {
  if (original === undefined) delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN;
  else process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = original;
  if (originalFile === undefined) delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE;
  else process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE = originalFile;
});

test('requires the configured internal token', () => {
  process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = 'current-token';
  assert.doesNotThrow(() => requireDeviceIdentityInternalToken({ internalToken: 'current-token' }));
  assert.throws(
    () => requireDeviceIdentityInternalToken({ internalToken: 'wrong-token' }),
    /invalid internal service token/,
  );
});

test('plan control key cannot authorize machine commands and owner key cannot substitute for it', () => {
  const prior = process.env.MEASUREMENT_PLAN_CONTROL_TOKEN, priorFile = process.env.MEASUREMENT_PLAN_CONTROL_TOKEN_FILE;
  process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = 'machine-owner-fixture';
  process.env.MEASUREMENT_PLAN_CONTROL_TOKEN = 'plan-control-fixture'; delete process.env.MEASUREMENT_PLAN_CONTROL_TOKEN_FILE;
  try {
    assert.doesNotThrow(() => requireMeasurementPlanControlToken({ internalToken: 'plan-control-fixture' }));
    assert.throws(() => requireDeviceIdentityInternalToken({ internalToken: 'plan-control-fixture' }));
    assert.throws(() => requireMeasurementPlanControlToken({ internalToken: 'machine-owner-fixture' }));
    delete process.env.MEASUREMENT_PLAN_CONTROL_TOKEN;
    assert.throws(() => requireMeasurementPlanControlToken({ internalToken: 'machine-owner-fixture' }));
  } finally {
    if (prior === undefined) delete process.env.MEASUREMENT_PLAN_CONTROL_TOKEN; else process.env.MEASUREMENT_PLAN_CONTROL_TOKEN = prior;
    if (priorFile === undefined) delete process.env.MEASUREMENT_PLAN_CONTROL_TOKEN_FILE; else process.env.MEASUREMENT_PLAN_CONTROL_TOKEN_FILE = priorFile;
  }
});
