import assert from 'node:assert/strict';
import test from 'node:test';
import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/state/records.ts');

test('English resource names retain exact configured text and canonical IDs win over colliding local codes', () => {
  for (const cameras of [
    [{ id: 'registry-a', cameraId: 'registry-b', name: 'Other camera' }, { id: 'registry-b', cameraId: 'cam-01', name: '  cam-01  ' }],
    [{ id: 'registry-b', cameraId: 'cam-01', name: '  cam-01  ' }, { id: 'registry-a', cameraId: 'registry-b', name: 'Other camera' }],
  ]) {
    const names = m.buildNameMaps({ cameras, sites: [], zones: [] });
    assert.equal(names.camera.get('registry-b'), '  cam-01  ');
    assert.equal(names.camera.get('cam-01'), '  cam-01  ');
  }
});

test('English legacy aliases stay unavailable for duplicate, denied or missing current names', () => {
  const names = m.buildNameMaps({ cameras: [
    { id: 'a', cameraId: 'shared-code', name: 'North entrance' },
    { id: 'b', cameraId: 'shared-code', name: 'South entrance' },
    { id: 'denied', cameraId: 'denied-code', name: 'Private camera', permitted: false },
    { id: 'unnamed' },
    { id: 'c', cameraId: 'unnamed', name: 'Different camera' },
  ], sites: [], zones: [] });
  assert.equal(names.camera.get('shared-code'), undefined);
  assert.equal(names.camera.get('denied'), undefined);
  assert.equal(names.camera.get('denied-code'), undefined);
  assert.equal(names.camera.get('unnamed'), undefined);
  assert.equal(names.camera.get('a'), 'North entrance');
  assert.equal(names.camera.get('b'), 'South entrance');
});
