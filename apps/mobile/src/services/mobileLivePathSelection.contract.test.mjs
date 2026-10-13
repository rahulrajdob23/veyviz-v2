import assert from 'node:assert/strict';
import test from 'node:test';
import { loadServiceModule } from './mobileMediaTestLoader.mjs';

const { selectLivePath } = loadServiceModule('mobileLivePathSelection.ts');

test('prefers the connector when one is available', () => {
  assert.equal(
    selectLivePath({ connectorPeerAvailable: true, connectorAttemptFailed: false }),
    'connector',
  );
});

test('falls back to the cloud when the connector attempt failed', () => {
  // Retrying the connector after it just failed produces a visible stall on
  // every play, which reads to an operator as "the camera is broken".
  assert.equal(
    selectLivePath({ connectorPeerAvailable: true, connectorAttemptFailed: true }),
    'cloud',
  );
});

test('uses the cloud when no connector peer exists', () => {
  assert.equal(
    selectLivePath({ connectorPeerAvailable: false, connectorAttemptFailed: false }),
    'cloud',
  );
});

test('connector is the only answer for the only input that earns it', () => {
  // The fourth corner of the truth table. The plan's fourth case repeated the
  // second one byte for byte, which proves nothing the second case had not
  // already proved; this pins the whole table instead, so no future edit can
  // return 'connector' from a combination that never asked for it.
  const table = [
    [{ connectorPeerAvailable: false, connectorAttemptFailed: false }, 'cloud'],
    [{ connectorPeerAvailable: false, connectorAttemptFailed: true }, 'cloud'],
    [{ connectorPeerAvailable: true, connectorAttemptFailed: false }, 'connector'],
    [{ connectorPeerAvailable: true, connectorAttemptFailed: true }, 'cloud'],
  ];

  for (const [input, expected] of table) {
    assert.equal(selectLivePath(input), expected, JSON.stringify(input));
  }
});
