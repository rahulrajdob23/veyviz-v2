import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyCustomerReleaseTarget } from './check-customer-release-target.mjs';

const valid = {
  customerApp: {
    expo: {
      scheme: 'veyviz',
      android: { package: 'ai.veyviz.mobile.v1' },
      ios: { bundleIdentifier: 'ai.veyviz.mobile.v1' },
    },
  },
  previewApp: {
    expo: {
      scheme: 'veyviz-next-preview',
      android: { package: 'ai.veyviz.mobile.next.preview' },
      ios: { bundleIdentifier: 'ai.veyviz.mobile.next.preview' },
    },
  },
  previewEas: { build: { preview: { distribution: 'internal' } } },
};

test('accepts apps/mobile as the sole customer application identity', () => {
  assert.deepEqual(verifyCustomerReleaseTarget(valid), []);
});

test('rejects mobile-next when it claims customer identity or release surfaces', () => {
  const failures = verifyCustomerReleaseTarget({
    ...valid,
    previewApp: {
      expo: {
        scheme: 'veyviz',
        android: {
          package: 'ai.veyviz.mobile.v1',
          intentFilters: [{ action: 'VIEW' }],
        },
        ios: {
          bundleIdentifier: 'ai.veyviz.mobile.v1',
          associatedDomains: ['applinks:hub.veyviz.com'],
        },
      },
    },
    previewEas: {
      build: { production: { distribution: 'store' } },
      submit: { production: {} },
    },
  });
  assert.deepEqual(failures, [
    'mobile-next Android package must be preview-only ai.veyviz.mobile.next.preview.',
    'mobile-next iOS bundle must be preview-only ai.veyviz.mobile.next.preview.',
    'mobile-next must not claim the customer URL scheme.',
    'mobile-next must not claim customer associated domains.',
    'mobile-next must not claim customer Android app links.',
    'mobile-next must not expose production build or submission profiles.',
  ]);
});
