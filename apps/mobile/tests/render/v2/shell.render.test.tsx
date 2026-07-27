// apps/mobile/tests/render/v2/shell.render.test.tsx
import React from 'react';
import { Text } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { AppShell } from '../../../src/redesign-v2/design-system/components';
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
    fireEvent.press(view.getByLabelText('Change scope. Currently All sites'));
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
});
