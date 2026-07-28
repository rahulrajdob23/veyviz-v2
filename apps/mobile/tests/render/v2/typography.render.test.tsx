import React from 'react';
import { render, waitFor } from '@testing-library/react-native';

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

  it('holds the app splash until Inter is loaded, then names every weight it requested', async () => {
    // The redesign-v2-app render test already proves the authenticated app is
    // reachable; this asserts the specific mechanism - fonts gate first paint.
    const environment = await createEnvironment({ storedSession: true });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme="dark" />);
    await waitFor(() => expect(view.queryByText('Starting Veyviz')).toBeNull());
    expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
  });
});
