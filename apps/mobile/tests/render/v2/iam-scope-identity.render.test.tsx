import { act, render, waitFor } from '@testing-library/react-native';
import React from 'react';
import { Text } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { ScopeProvider, primeStoredScope, scopeLabel, useScope } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';

jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn(async () => undefined), deleteItemAsync: jest.fn(async () => undefined) }));
const read = jest.mocked(SecureStore.getItemAsync);
function Probe() { return <Text testID="scope">{scopeLabel(useScope().scope)}</Text>; }
function tree(workspace: string, principal: string) {
  return <ServicesProvider value={{ activeWorkspaceId: workspace, session: { principalId: principal }, sites: [] } as never}>
    <ScopeProvider sitesComplete={false}><Probe /></ScopeProvider>
  </ServicesProvider>;
}

describe('IAM scope identity isolation', () => {
  it('uses the new workspace primed scope immediately even when its sites are incomplete', async () => {
    read.mockImplementation(async (key) => key.endsWith('.iam-workspace-a.iam-actor')
      ? JSON.stringify({ kind: 'site', siteId: 'a-site', siteName: 'Workspace A site' })
      : JSON.stringify({ kind: 'site', siteId: 'b-site', siteName: 'Workspace B site' }));
    await primeStoredScope('iam-workspace-a', 'iam-actor');
    await primeStoredScope('iam-workspace-b', 'iam-actor');
    const view = render(tree('iam-workspace-a', 'iam-actor'));
    expect(view.getByTestId('scope').props.children).toBe('Workspace A site');
    view.rerender(tree('iam-workspace-b', 'iam-actor'));
    expect(view.getByTestId('scope').props.children).toBe('Workspace B site');
    view.unmount();
  });

  it('another principal cannot inherit a previous actor site while the new saved-scope read waits', async () => {
    let finish!: (value: string | null) => void;
    read.mockImplementation(async (key) => key.endsWith('.iam-same-workspace.iam-actor-a')
      ? JSON.stringify({ kind: 'site', siteId: 'private-old-site', siteName: 'Previous actor site' })
      : new Promise<string | null>((resolve) => { finish = resolve; }));
    await primeStoredScope('iam-same-workspace', 'iam-actor-a');
    const view = render(tree('iam-same-workspace', 'iam-actor-a'));
    expect(view.getByTestId('scope').props.children).toBe('Previous actor site');
    view.rerender(tree('iam-same-workspace', 'iam-actor-b'));
    expect(view.getByTestId('scope').props.children).toBe('All sites');
    await waitFor(() => expect(read).toHaveBeenCalledWith('veyviz.mobile.v2.scope.iam-same-workspace.iam-actor-b', expect.anything()));
    await act(async () => { finish(null); });
    expect(view.getByTestId('scope').props.children).toBe('All sites');
    view.unmount();
  });
});
