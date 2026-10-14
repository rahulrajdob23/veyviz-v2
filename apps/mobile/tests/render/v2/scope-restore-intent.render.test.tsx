import React, { useEffect } from 'react';
import { Text } from 'react-native';
import { act, render, waitFor } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
jest.mock('expo-secure-store', () => ({ __esModule: true, getItemAsync: jest.fn(), setItemAsync: jest.fn(() => Promise.resolve()), deleteItemAsync: jest.fn(() => Promise.resolve()) }));
import { ScopeProvider, useScope } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';

const sites = [{ id: 'site-1', name: 'HQ' }, { id: 'site-2', name: 'Reception' }];
function IncomingIntent({ siteId }: { siteId?: string }) {
  const { scope, setScope } = useScope();
  useEffect(() => {
    const site = sites.find(candidate => candidate.id === siteId);
    if (site) setScope({ kind: 'site', siteId: site.id, siteName: site.name });
  }, [siteId, setScope]);
  return <Text>{scope.kind === 'site' ? scope.siteName : 'All sites'}</Text>;
}
function tree(workspace: string, siteId?: string) {
  return <ServicesProvider value={{ activeWorkspaceId: workspace, sites } as never}><ScopeProvider><IncomingIntent siteId={siteId} /></ScopeProvider></ServicesProvider>;
}

describe('scope restoration respects explicit incoming intent', () => {
  beforeEach(() => { jest.clearAllMocks(); jest.mocked(SecureStore.getItemAsync).mockResolvedValue(null); });

  it('keeps a child mount choice when the parent then restores an empty saved scope', async () => {
    const view = render(tree('mount-order', 'site-1'));
    await act(async () => { await Promise.resolve(); });
    expect(SecureStore.getItemAsync).toHaveBeenCalled();
    expect(view.getByText('HQ')).toBeTruthy();
    expect(view.queryByText('All sites')).toBeNull();
  });

  it('keeps the incoming site when a delayed saved-site read resolves afterward', async () => {
    let resolveRead!: (value: string | null) => void;
    jest.mocked(SecureStore.getItemAsync).mockImplementationOnce(() => new Promise(resolve => { resolveRead = resolve; }));
    const view = render(tree('late-read', 'site-1'));
    await act(async () => { resolveRead(JSON.stringify({ kind: 'site', siteId: 'site-2', siteName: 'Reception' })); });
    expect(view.getByText('HQ')).toBeTruthy();
    expect(view.queryByText('Reception')).toBeNull();
  });

  it('allows another workspace to restore its own saved choice', async () => {
    jest.mocked(SecureStore.getItemAsync).mockImplementation(key => Promise.resolve(key.endsWith('.workspace-b') ? JSON.stringify({ kind: 'site', siteId: 'site-2', siteName: 'Reception' }) : null));
    const view = render(tree('workspace-a', 'site-1'));
    await act(async () => { await Promise.resolve(); });
    expect(view.getByText('HQ')).toBeTruthy();
    view.rerender(tree('workspace-b'));
    await waitFor(() => expect(view.getByText('Reception')).toBeTruthy());
    expect(SecureStore.getItemAsync).toHaveBeenCalledWith('veyviz.mobile.v2.scope.workspace-b', expect.anything());
  });
});
