import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../services/mobileMediaTestLoader.mjs';

const module = loadServiceModule('../redesign-v2/designVersion.ts');

test('v2 is opt-in and defaults to the v1 experience', () => {
  assert.equal(module.isRedesignV2Enabled({}), false);
  assert.equal(module.isRedesignV2Enabled({ EXPO_PUBLIC_MOBILE_DESIGN_VERSION: undefined }), false);
  assert.equal(module.isRedesignV2Enabled({ EXPO_PUBLIC_MOBILE_DESIGN_VERSION: 'v1' }), false);
});

test('only the exact v2 token enables the redesign', () => {
  assert.equal(module.isRedesignV2Enabled({ EXPO_PUBLIC_MOBILE_DESIGN_VERSION: 'v2' }), true);
  assert.equal(module.isRedesignV2Enabled({ EXPO_PUBLIC_MOBILE_DESIGN_VERSION: ' V2 ' }), true);
  assert.equal(
    module.isRedesignV2Enabled({ EXPO_PUBLIC_MOBILE_DESIGN_VERSION: 'v2-preview' }),
    false,
  );
});
