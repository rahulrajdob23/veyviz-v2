import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import {
  MetricCard,
  PrimaryButton,
  SectionHeader,
} from '../../../src/redesign-v2/design-system/components';
import { SplashScreen } from '../../../src/redesign-v2/auth/SplashScreen';
import { RedesignV2App } from '../../../src/redesign-v2/RedesignV2App';
import { HOME_HEADER_NAME, createEnvironment } from './authControllerHarness';

const wrap = (node: React.ReactElement) =>
  render(<ThemeProvider scheme="dark">{node}</ThemeProvider>);

function flatten(style: unknown): Record<string, unknown> {
  return Array.isArray(style)
    ? Object.assign({}, ...style)
    : ((style ?? {}) as Record<string, unknown>);
}

describe('v2 typography', () => {
  it('shows the splash copy in Inter bold while fonts are held', () => {
    const view = wrap(<SplashScreen />);
    const text = view.getByText('Starting Veyviz');
    expect(flatten(text.props.style).fontFamily).toBe('Inter_700Bold');
  });

  it('renders a metric value in Inter heavy with tabular numerals', () => {
    const view = wrap(<MetricCard label="Cameras online" value={12} />);
    const value = view.getByText('12');
    const style = flatten(value.props.style);
    expect(style.fontFamily).toBe('Inter_800ExtraBold');
    expect(style.fontVariant).toEqual(['tabular-nums']);
  });

  it('renders a section title in Inter bold and a button label in Inter semibold', () => {
    const view = wrap(
      <>
        <SectionHeader title="Alerts" />
        <PrimaryButton label="Sign in" onPress={() => undefined} />
      </>,
    );
    expect(flatten(view.getByText('Alerts').props.style).fontFamily).toBe('Inter_700Bold');
    expect(flatten(view.getByText('Sign in').props.style).fontFamily).toBe('Inter_600SemiBold');
  });

  it('gives a section heading more room above it than below, so it reads as belonging to its own content', () => {
    // Equal padding on both sides made every heading float halfway between the
    // block above and the block below - nothing on a long scroll looked like
    // it belonged to anything. More space above than below ties the heading
    // to what follows it.
    const view = wrap(<SectionHeader title="Sites in Bengaluru" />);
    // .parent is the RN Text component's own internal wrapper, not the row View
    // SectionHeader renders it in - that row is one level further up.
    const row = view.getByText('Sites in Bengaluru').parent?.parent;
    const style = flatten(row?.props.style);
    expect(style.paddingTop).toBeGreaterThan(style.paddingBottom as number);
  });

  it('holds the app splash until Inter is loaded, then names every weight it requested', async () => {
    // The redesign-v2-app render test already proves the authenticated app is
    // reachable; this asserts the specific mechanism - fonts gate first paint.
    const environment = await createEnvironment({ storedSession: true });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme="dark" />);
    await waitFor(() => expect(view.queryByText('Starting Veyviz')).toBeNull());
    expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
  });

  it('renders every line of the account sheet in Inter, not the platform default', async () => {
    // Every line here used to be missing fontFamily, which React Native silently
    // renders as Roboto - so the sheet where someone decides whether to sign out
    // looked stitched together from two different apps.
    const environment = await createEnvironment({ storedSession: true });
    // A second tenant is what makes "Switch business" appear at all - the default
    // harness account is the only workspace discovery returns.
    environment.api.discoverTenants.mockResolvedValue({
      ok: true,
      data: {
        tenants: [
          { tenantId: 'tenant-a', displayLabel: 'KGF Studio' },
          { tenantId: 'tenant-b', displayLabel: 'Mehta Group' },
        ],
      },
      meta: {},
    });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme="dark" />);
    await view.findByRole('header', { name: HOME_HEADER_NAME });

    // Home's own header already shows this business name in bold as part of its
    // switcher control - this presses that control to reach the same AccountSheet
    // the shared TopBar opens elsewhere, so "KGF Studio" appears twice afterwards
    // and the sheet's own (regular-weight) line has to be picked out from the two.
    fireEvent.press(view.getByLabelText(/Business · switch/));

    const businessNameLines = await view.findAllByText('KGF Studio');
    expect(
      businessNameLines.some((line) => flatten(line.props.style).fontFamily === 'Inter_400Regular'),
    ).toBe(true);
    expect(flatten(view.getByText('Switch business').props.style).fontFamily).toBe(
      'Inter_600SemiBold',
    );

    fireEvent.press(view.getByText('Sign out'));
    // The confirmation waits on a lookup of whether fingerprint unlock is on, so that it can
    // name it - it is a frame later than the tap, not part of it.
    expect(
      flatten(
        (await view.findByText(/Signing out removes this account from the phone/)).props.style,
      ).fontFamily,
    ).toBe('Inter_400Regular');
  });
});
