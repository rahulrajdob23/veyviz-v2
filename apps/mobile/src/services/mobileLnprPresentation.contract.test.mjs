import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from './mobileMediaTestLoader.mjs';

function loadMapper() {
  return loadServiceModule('mobileLnprPresentation.ts').mapNativeLnprMedia;
}

test('maps canonical entry and exit snapshot states without consuming permanent URLs', () => {
  const mapNativeLnprMedia = loadMapper();
  const result = mapNativeLnprMedia({
    id: 'visit-1',
    entrySnapshot: {
      tag: 'entry',
      occurredAt: '2026-07-17T10:00:00.000Z',
      imageUrl: 'https://storage.example.invalid/permanent.jpg',
      relationRefs: { alertRef: 'alert-1', evidenceRef: 'evidence-1' },
      media: { state: 'available', owner: 'alerts', ref: 'alert-1' },
    },
    exitSnapshot: {
      tag: 'exit',
      occurredAt: '2026-07-17T10:05:00.000Z',
      relationRefs: { evidenceRef: 'evidence-2' },
      media: { state: 'restricted', owner: 'alerts' },
    },
    relationRefs: {
      alertRef: 'alert-1',
      evidenceRef: 'evidence-1',
      evidence: { state: 'available', alertRef: 'alert-1', evidenceRef: 'evidence-1' },
    },
  });

  assert.equal(result.evidence.state, 'available');
  assert.equal(result.evidence.ownerRef, 'alert-1');
  assert.deepEqual(
    JSON.parse(JSON.stringify(result.captures.map(({ label, state }) => ({ label, state })))),
    [
      { label: 'Entry capture', state: 'available' },
      { label: 'Exit capture', state: 'restricted' },
    ],
  );
  assert.equal(JSON.stringify(result).includes('storage.example.invalid'), false);
});

test('uses an evidenceRef-only available owner result through the authenticated proxy reference', () => {
  const mapNativeLnprMedia = loadMapper();
  const result = mapNativeLnprMedia({
    id: 'visit-2',
    relationRefs: {
      evidenceRef: 'opaque-evidence-2',
      evidence: { state: 'available', evidenceRef: 'opaque-evidence-2' },
    },
  });

  assert.equal(result.evidence.state, 'available');
  assert.equal(result.evidence.ownerRef, 'opaque-evidence-2');
  assert.equal(result.evidence.alertRef, undefined);
});

test('rejects URL-shaped references and represents unresolved evidence truthfully', () => {
  const mapNativeLnprMedia = loadMapper();
  const result = mapNativeLnprMedia({
    id: 'visit-3',
    relationRefs: {
      evidenceRef: 'https://private.example.invalid/object',
      evidence: { state: 'processing', evidenceRef: 'https://private.example.invalid/object' },
    },
  });

  assert.equal(result.evidence.state, 'processing');
  assert.equal(result.evidence.ownerRef, undefined);
  assert.match(result.evidence.message, /verified by its owner/i);
});
