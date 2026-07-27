import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/more/settingsModel.ts');
const auth = loadServiceModule('../redesign-v2/auth/biometricState.ts');

test('every unlock delay option has a human label with no raw key leaking through', () => {
  for (const option of m.UNLOCK_DELAY_OPTIONS) {
    const label = m.unlockDelayLabel(option);
    assert.equal(typeof label, 'string');
    assert.ok(label.length > 0);
    assert.ok(!label.includes('_'));
  }
});

test('unlockDelayMs matches the shared GRACE_PERIODS values exactly, never a re-derived number', () => {
  for (const option of m.UNLOCK_DELAY_OPTIONS) {
    assert.equal(m.unlockDelayMs(option), auth.GRACE_PERIODS[option]);
  }
});

test('turning fingerprint unlock off requires confirmation, turning it on does not', () => {
  assert.equal(m.biometricToggleRequiresConfirmation(false), true);
  assert.equal(m.biometricToggleRequiresConfirmation(true), false);
});
