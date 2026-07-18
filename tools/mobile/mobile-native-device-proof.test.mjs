import test from 'node:test';
import assert from 'node:assert/strict';

import {
  maskDeviceId,
  parseAdbDevices,
  parseBootedIosDevices,
  runSelfTest,
  buildNativeDeviceProofReport,
} from './mobile-native-device-proof.mjs';

test('native proof parser masks Android device ids', () => {
  const devices = parseAdbDevices('List of devices attached\nemulator-5554 device product:sdk model:Pixel\n');

  assert.equal(devices.length, 1);
  assert.equal(devices[0].state, 'device');
  assert.match(devices[0].serial, /\[REDACTED\]/);
});

test('native proof parser keeps only booted iOS devices and masks UDIDs', () => {
  const devices = parseBootedIosDevices(JSON.stringify({
    devices: {
      runtime: [
        { name: 'iPhone 15', udid: '12345678-1234-1234-1234-123456789abc', state: 'Booted' },
        { name: 'iPhone 13', udid: '0000', state: 'Shutdown' },
      ],
    },
  }));

  assert.equal(devices.length, 1);
  assert.equal(devices[0].state, 'Booted');
  assert.match(devices[0].udid, /\[REDACTED\]/);
});

test('native proof self-test passes', async () => {
  assert.equal(maskDeviceId('short'), '[REDACTED_DEVICE_ID]');
  const result = await runSelfTest();

  assert.equal(result.status, 'passed');
  assert.ok(result.checks >= 12);
});
test('native proof report includes Android SDK tooling readiness', async () => {
  const report = await buildNativeDeviceProofReport({
    stitchPreviewUrl: 'http://127.0.0.1:1/unreachable',
    expoHostUrl: 'http://127.0.0.1:1/unreachable',
  });

  assert.equal(report.androidTooling.adb.available, true);
  assert.ok('emulator' in report.androidTooling);
  assert.ok('sdkmanager' in report.androidTooling);
});