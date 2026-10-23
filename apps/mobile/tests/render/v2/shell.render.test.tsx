// apps/mobile/tests/render/v2/shell.render.test.tsx
import React from 'react';
import { Text } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { AppShell } from '../../../src/redesign-v2/design-system/components';
import { AppShellScopeRow } from '../../../src/redesign-v2/design-system/components/AppShell';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';

// listSites is the one endpoint that carries a real name: veyvizPorts.contract.test.mjs
// returns [{ id: 'site-1', name: 'HQ' }]. Ids here are shaped like the real ones so the
// "never render an identifier" assertion is meaningful.
const sites = [
  { id: 'site-1', name: 'Warehouse' },
  { id: 'site-2', name: 'Showroom' },
];

const onOpenAccount = jest.fn();

const wrap = (node: React.ReactElement) =>
  render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={{ sites, onOpenAccount } as never}>
        <ScopeProvider>{node}</ScopeProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );

describe('v2 shell', () => {
  beforeEach(() => onOpenAccount.mockClear());

  it('renders the title it is given', () => {
    const view = wrap(
      <AppShell title="Home">
        <Text>content</Text>
      </AppShell>,
    );
    expect(view.getByText('Home')).toBeTruthy();
    expect(view.getByText('content')).toBeTruthy();
  });

  it('starts scoped to all sites and shows the scope as a human label', () => {
    const view = wrap(
      <AppShell title="Home">
        <Text>content</Text>
      </AppShell>,
    );
    expect(view.getByText('All sites')).toBeTruthy();
    expect(view.queryByText('site-1')).toBeNull();
  });

  it('narrows the scope to a named site taken from context, not from a prop', () => {
    const view = wrap(
      <AppShell title="Home">
        <Text>content</Text>
      </AppShell>,
    );
    fireEvent.press(view.getByLabelText('Change scope. Currently \u2068All sites\u2069'));
    fireEvent.press(view.getByText('Showroom'));
    expect(view.getByText('Showroom')).toBeTruthy();
  });

  it('offers the account switcher from the top bar', () => {
    const view = wrap(
      <AppShell title="Home">
        <Text>content</Text>
      </AppShell>,
    );
    fireEvent.press(view.getByLabelText('Account and workspace'));
    expect(onOpenAccount).toHaveBeenCalled();
  });

  it('gives a pushed screen a visible way back, and shows none without one', () => {
    const onBack = jest.fn();
    const pushed = wrap(
      <AppShell title="Warehouse" onBack={onBack}>
        <Text>content</Text>
      </AppShell>,
    );
    fireEvent.press(pushed.getByLabelText('Go back'));
    expect(onBack).toHaveBeenCalled();

    const root = wrap(
      <AppShell title="Home">
        <Text>content</Text>
      </AppShell>,
    );
    expect(root.queryByLabelText('Go back')).toBeNull();
  });

  // A pushed screen is looking at one alert/camera/site - the site-scope switcher and
  // account switcher both act on the whole tenant, so neither belongs there, and the
  // back control should not be stranded under chrome the screen cannot use.
  it('drops the scope switcher and account button from a pushed screen', () => {
    const view = wrap(
      <AppShell title="Alert detail" onBack={jest.fn()}>
        <Text>content</Text>
      </AppShell>,
    );
    expect(view.queryByLabelText('Change scope. Currently \u2068All sites\u2069')).toBeNull();
    expect(view.queryByLabelText('Account and workspace')).toBeNull();
    expect(view.getByText('Alert detail')).toBeTruthy();
  });

  // The design puts the screen's own name ahead of the controls that operate on it -
  // otherwise the eye meets "All sites" and the account icon before it meets the page.
  it('puts the title ahead of the scope switcher on a tab root', () => {
    const view = wrap(
      <AppShell title="Home">
        <Text>content</Text>
      </AppShell>,
    );
    const title = view.getByText('Home');
    const scope = view.getByLabelText('Change scope. Currently \u2068All sites\u2069');
    // Both are text/pressable nodes rendered top-to-bottom; an ancestor walk isn't
    // available through RNTL, so read the order back off the rendered JSON tree instead.
    const json = JSON.stringify(view.toJSON());
    expect(json.indexOf('"Home"')).toBeLessThan(json.indexOf('Change scope'));
    expect(title).toBeTruthy();
    expect(scope).toBeTruthy();
  });

  // The design scrolls the scope switcher and account button away with the list on a
  // root tab; the pinned bar never did. A screen that has moved the row into its own
  // list (via AppShellScopeRow) tells AppShell so with `scopeRowInContent`, and AppShell
  // must stop drawing a second, pinned copy - otherwise the owner would see the switcher
  // and account button twice.
  it('leaves the scope switcher and account button out of the pinned bar once a screen owns them', () => {
    const view = wrap(
      <AppShell title="Alerts" scopeRowInContent>
        <Text>content</Text>
      </AppShell>,
    );
    expect(view.getByText('Alerts')).toBeTruthy();
    expect(view.queryByLabelText('Change scope. Currently \u2068All sites\u2069')).toBeNull();
    expect(view.queryByLabelText('Account and workspace')).toBeNull();
  });

  // Same reusable row TopBar draws, available to drop into a screen's own scrollable
  // content (a FlatList's ListHeaderComponent) so it can scroll away with the list.
  it('lets a screen render the scope switcher and account button inside its own content', () => {
    const view = wrap(
      <AppShell title="Alerts" scopeRowInContent>
        <AppShellScopeRow />
        <Text>content</Text>
      </AppShell>,
    );
    expect(view.getByLabelText('Change scope. Currently \u2068All sites\u2069')).toBeTruthy();
    fireEvent.press(view.getByLabelText('Account and workspace'));
    expect(onOpenAccount).toHaveBeenCalled();
  });
});


it.each([
  {}, { onBack: () => undefined }, { scopeRowInContent: true },
])('keeps the default two-line tail title and full accessible name (%j)', props => {
  const title = 'A long site or alert title with its complete original wording';
  const view = wrap(<AppShell title={title} {...props}><Text>content</Text></AppShell>);
  const header = view.getByRole('header', { name: title });
  expect(header.props.numberOfLines).toBe(2);
  expect(header.props.ellipsizeMode).toBe('tail');
  expect(header.props.accessibilityLabel).toBe(title);
  expect(header.props.children).toBe(title);
  view.unmount();
});

it('passes the opt-in identity presentation through AppShell to the actual title Text', () => {
  const title = 'A long camera identity whose distinguishing suffix is Camera 02';
  const view = wrap(<AppShell title={title} titlePresentation="identity" onBack={jest.fn()}><Text>content</Text></AppShell>);
  const header = view.getByRole('header', { name: title });
  expect(header.props.numberOfLines).toBe(1);
  expect(header.props.ellipsizeMode).toBe('middle');
  expect(header.props.accessibilityLabel).toBe(title);
  expect(header.props.children).toBe(title);
  view.unmount();
});
