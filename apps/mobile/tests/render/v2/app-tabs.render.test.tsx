// apps/mobile/tests/render/v2/app-tabs.render.test.tsx
import { render } from '@testing-library/react-native';
import React from 'react';
import { NavigationContainer } from '@react-navigation/native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { AppTabs } from '../../../src/redesign-v2/navigation/AppTabs';
import { ServicesProvider, type Services } from '../../../src/redesign-v2/state/ServicesContext';
import { resolveAccess } from '../../../src/redesign-v2/state/accessResolution';

// Home is wired to its navigator now, so mounting the registry mounts a real
// screen that reads useServices(). The other four are still placeholders and
// need nothing; this provider exists for Home, and for whichever tab lands next.
const SERVICES = {
  session: { tenantId: 'tenant-a', accessToken: 'token', sessionId: 's-1', deviceId: 'd-1' },
  accountLabel: 'owner@example.com',
  sites: [{ id: 'site-a', name: 'Head office' }],
  access: resolveAccess({ permissions: [], scopedPermissions: [] }),
  api: {
    getSites: async () => ({ ok: false, error: { code: 'MOBILE_UNAVAILABLE', retryable: true } }),
    getCameras: async () => ({ ok: false, error: { code: 'MOBILE_UNAVAILABLE', retryable: true } }),
    getAlerts: async () => ({ ok: false, error: { code: 'MOBILE_UNAVAILABLE', retryable: true } }),
    getAlertAggregate: async () => ({
      ok: false,
      error: { code: 'MOBILE_UNAVAILABLE', retryable: true },
    }),
  },
} as unknown as Services;

describe('the v2 tab registry', () => {
  it('mounts all five tabs, with Home on its navigator and the rest on placeholders', async () => {
    const view = render(
      <ThemeProvider scheme="dark">
        <ServicesProvider value={SERVICES}>
          <NavigationContainer>
            <AppTabs />
          </NavigationContainer>
        </ServicesProvider>
      </ThemeProvider>,
    );

    // NavigationContainer resolves its initial state (linking config) async,
    // so the tree is empty on the first synchronous render. The screen heading
    // carries accessibilityRole="header"; the tab-bar label of the same word
    // does not, which is what keeps these two assertions distinct.
    expect(await view.findByRole('header', { name: 'Home' })).toBeTruthy();

    for (const name of ['Home', 'Live', 'Alerts', 'Insights', 'More']) {
      // The tab-bar label for each of the five registered tabs.
      expect(view.getAllByText(name).length).toBeGreaterThan(0);
    }
  });
});
