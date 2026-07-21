import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ports = fs.readFileSync(path.join(root, 'veyvizPorts.ts'), 'utf8');
const contract = fs.readFileSync(
  path.resolve(root, '..', '..', 'contracts', 'src', 'mobile-v1-p0.ts'),
  'utf8',
);

test('Live inventory is validated through the strict typed mobile target contract', () => {
  assert.match(ports, /getLiveGroups[\s\S]*MobileApiResult<MobileLiveTarget\[\]>/);
  assert.match(ports, /MobileLiveTargetSchema\.array\(\)\.safeParse/);
  assert.match(ports, /MOBILE_LIVE_INVENTORY_CONTRACT_INVALID/);
  assert.doesNotMatch(ports, /getLiveGroups:[\s\S]{0,220}mapRows<CanonicalCamera>/);
});

test('Live identity and presentation fields remain distinct and owner-provided', () => {
  for (const field of [
    'resourceId',
    'cameraId',
    'agentId',
    'siteId',
    'floorId',
    'zoneId',
    'cameraName',
    'siteName',
    'floorName',
    'zoneName',
    'sourceStatus',
    'displayOrder',
  ]) {
    assert.match(contract, new RegExp(`\\b${field}\\b`));
  }
});
