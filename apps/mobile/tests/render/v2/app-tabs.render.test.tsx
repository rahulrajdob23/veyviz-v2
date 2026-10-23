// apps/mobile/tests/render/v2/app-tabs.render.test.tsx
import { render } from '@testing-library/react-native';
import React from 'react';
import { Dimensions, StyleSheet } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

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
    // No fixed line box. A 16dp lineHeight does not grow when the owner turns
    // their phone's text size up, so the label was clipped inside it at exactly
    // the setting chosen by the people who most need to read it.
    expect(style.lineHeight).toBeUndefined();
  });

  // Dropping the fixed line box alone was not enough: the bar itself is a fixed
  // height, so a label allowed to grow inside it was drawn on top of its own
  // icon. An owner who turned their phone's text up did it because they cannot
  // read the small size, and these five words are how they move around the app.
  it('grows the bottom bar with the phone text size instead of drawing over the icons', async () => {
    async function barHeightAtFontScale(fontScale: number, bottomInset = 0) {
      const size = { width: 360, height: 640, scale: 2, fontScale };
      const dimensions = jest
        .spyOn(Dimensions, 'get')
        .mockReturnValue(size as ReturnType<typeof Dimensions.get>);
      const view = render(
        <SafeAreaInsetsContext.Provider value={{ top: 0, bottom: bottomInset, left: 0, right: 0 }}>
          <ThemeProvider scheme="dark">
            <ServicesProvider value={SERVICES}>
              <NavigationContainer>
                <AppTabs />
              </NavigationContainer>
            </ServicesProvider>
          </ThemeProvider>
        </SafeAreaInsetsContext.Provider>,
      );
      await view.findByRole('header', { name: /^Good (morning|afternoon|evening)/ });
      // The bar's own style sits on the container holding the row of tabs, so
      // the row (which is the thing marked as a tab list) is one level in.
      const bar = view.UNSAFE_getByProps({ role: 'tablist' }).parent;
      const height = StyleSheet.flatten(bar?.props.style).height;
      view.unmount();
      dimensions.mockRestore();
      return height;
    }

    const normal = await barHeightAtFontScale(1);
    expect(normal).toBeGreaterThan(0);
    expect(await barHeightAtFontScale(1.5)).toBeCloseTo(normal * 1.5);
    // Capped at double, so a very large setting cannot leave the bar eating
    // half the phone.
    expect(await barHeightAtFontScale(3)).toBeCloseTo(normal * 2);
    // System space is reserved once and does not grow with the text setting.
    expect(await barHeightAtFontScale(1, 34)).toBeCloseTo(normal + 34);
    expect(await barHeightAtFontScale(1.5, 34)).toBeCloseTo(normal * 1.5 + 34);
    expect(await barHeightAtFontScale(3, 34)).toBeCloseTo(normal * 2 + 34);
  });
});
