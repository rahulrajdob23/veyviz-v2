// apps/mobile/tests/render/v2/app-tabs.render.test.tsx
import { render } from '@testing-library/react-native';
import React from 'react';
import { NavigationContainer } from '@react-navigation/native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { AppTabs } from '../../../src/redesign-v2/navigation/AppTabs';
import { TAB_ORDER } from '../../../src/redesign-v2/navigation/routes';
import { ServicesProvider, type Services } from '../../../src/redesign-v2/state/ServicesContext';
import { resolveAccess } from '../../../src/redesign-v2/state/accessResolution';

// Home is wired to its navigator now, so mounting the registry mounts a real
// screen that reads useServices(). The other four are still placeholders and
// need nothing; this provider exists for Home, and for whichever tab lands next.
//
// `workspaces` and `activeWorkspaceId` are not optional padding: HomeHeader
// resolves the business name through them and `Services` types `workspaces` as
// a required array, which the auth controller honours (it initialises to []).
// Omitting them here made the cast lie about the contract and crashed the
// header on `undefined.find` - a test defect that read like a source bug.
const unavailable = async () => ({
  ok: false as const,
  error: { code: 'MOBILE_UNAVAILABLE', retryable: true },
});

const SERVICES = {
  session: { tenantId: 'tenant-a', accessToken: 'token', sessionId: 's-1', deviceId: 'd-1' },
  accountLabel: 'owner@example.com',
  sites: [{ id: 'site-a', name: 'Head office' }],
  workspaces: [{ tenantId: 'tenant-a', displayLabel: 'Head Office Group' }],
  activeWorkspaceId: 'tenant-a',
  access: resolveAccess({ permissions: [], scopedPermissions: [] }),
  api: {
    listSites: unavailable,
    getCameras: unavailable,
    listZones: unavailable,
    getAlerts: unavailable,
    getAlertAggregate: unavailable,
    listNotifications: unavailable,
    me: unavailable,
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
    // so the tree is empty on the first synchronous render.
    //
    // The design gives Home no title bar - the greeting IS the heading, and it
    // carries accessibilityRole="header" so a screen reader still lands on one.
    // Matched by shape rather than a literal because the greeting follows the
    // clock, and by role rather than text because the tab-bar label "Home" is
    // not a header, which is what keeps these two assertions distinct.
    expect(
      await view.findByRole('header', { name: /^Good (morning|afternoon|evening)/ }),
    ).toBeTruthy();

    for (const name of ['Home', 'Live', 'Alerts', 'Plates', 'More']) {
      // The tab-bar label for each of the five registered tabs.
      expect(view.getAllByText(name).length).toBeGreaterThan(0);
    }
  });

  it('has no Insights tab - Insights is a top-bar button, not a destination', () => {
    // The design defines the tab bar once ('Veyviz Mobile v2.dc.html' line
    // 1315) and Insights is not in it. This build shipped one anyway, and
    // every test stayed green because they were written from the copy spec
    // rather than the prototype's own markup.
    expect(TAB_ORDER).not.toContain('Insights');
    expect(TAB_ORDER).toContain('Plates');
  });

  it('draws the tab bar in the design own icon shapes, not the Material font glyphs it used to fall back to', async () => {
    const view = render(
      <ThemeProvider scheme="dark">
        <ServicesProvider value={SERVICES}>
          <NavigationContainer>
            <AppTabs />
          </NavigationContainer>
        </ServicesProvider>
      </ThemeProvider>,
    );
    await view.findByRole('header', { name: /^Good (morning|afternoon|evening)/ });

    // jest.setup.ts renders a MaterialIcons glyph as a <Text> carrying its
    // icon name, so finding this text back would mean the tab bar fell
    // through to the icon font instead of drawing the design's own shape.
    // These four are the exact glyph names the old TAB_ICONS table asked
    // for; none of them is a name design-system/icons.ts defines.
    for (const materialGlyph of [
      'videocam',
      'notifications-active',
      'directions-car',
      'more-horiz',
    ]) {
      expect(view.queryByText(materialGlyph)).toBeNull();
    }
  });

  it('sets the tab-bar labels in the app one typeface at the design caption size, not the platform default', async () => {
    const view = render(
      <ThemeProvider scheme="dark">
        <ServicesProvider value={SERVICES}>
          <NavigationContainer>
            <AppTabs />
          </NavigationContainer>
        </ServicesProvider>
      </ThemeProvider>,
    );
    await view.findByRole('header', { name: /^Good (morning|afternoon|evening)/ });

    // Home is the only one of the five whose screen body never prints its
    // own tab name as text (the others are still placeholders that do), so
    // 'Home' here can only be the tab-bar label.
    const label = view.getByText('Home');
    const style = Array.isArray(label.props.style)
      ? Object.assign({}, ...label.props.style.flat(Infinity).filter(Boolean))
      : label.props.style;
    expect(style.fontFamily).toBe('Inter_600SemiBold');
    expect(style.fontSize).toBe(11);
    expect(style.lineHeight).toBe(16);
  });
});
