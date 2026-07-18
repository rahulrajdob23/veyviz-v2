import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(
  new URL('../../apps/web/app/[locale]/devices/page.tsx', import.meta.url),
  'utf8',
);

test('Devices exposes tenant-scoped enrollment recovery from each device row', () => {
  assert.match(source, /actions\.generateEnrollmentPackage/);
  assert.match(source, /prepareEnrollmentPackage\(row\.deviceId\)/);
  assert.match(source, /DEVICE_API_BASE}\/bootstrap-token/);
  assert.match(source, /enrollment\.recoveryDescription/);
});
