/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { useAgents, useZonesRegistry, useAlerts } from './use-mock-data';

jest.mock('react', () =>
  jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })),
);
jest.mock('react/jsx-runtime', () =>
  jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })),
);
let mockLoading = false;
let mockPermissions: string[] = [];
let mockScopedPermissions: string[] = [];
const mockConnect = jest.fn();
const mockDisconnect = jest.fn();
jest.mock('@/hooks/use-effective-access', () => ({
  useEffectiveAccess: () => ({ loading: mockLoading, access: {
    permissions: mockPermissions, scopedPermissions: mockScopedPermissions,
  } }),
}));
jest.mock('next-auth/react', () => ({ useSession: () => ({
  data: { tenant: 'hook-permissions', user: { email: 'reader@example.test' } },
}) }));
jest.mock('@/lib/pwa/indexed-db', () => ({ getKv: async () => null, setKv: async () => {} }));
jest.mock('@/store/alertsStream', () => ({ useAlertsStream: (select: (state: unknown) => unknown) =>
  select({ connectionRevision: 0, connect: mockConnect, disconnect: mockDisconnect }),
}));

it('keeps permitted alert reads while skipping unauthorized optional data and reconnects when access is granted', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const originalFetch = global.fetch;
  const fetchMock = jest.fn(async (_input: RequestInfo | URL) => ({ ok: true, json: async () => ({ items: [] }) } as Response));
  global.fetch = fetchMock;
  const element = document.createElement('div');
  const root = createRoot(element);
  const Probe = () => { useAgents(); useZonesRegistry(); useAlerts(); return null; };
  try {
    await act(async () => { root.render(React.createElement(Probe)); });
    expect(fetchMock.mock.calls.map(call => String(call[0])).some(url => url.startsWith('/web-api/alerts'))).toBe(true);
    expect(fetchMock.mock.calls.map(call => String(call[0])).some(url => /\/agents|\/zones/.test(url))).toBe(false);
    expect(mockConnect).not.toHaveBeenCalled();
    mockScopedPermissions = ['topology.agents.read', 'topology.zones.read'];
    mockPermissions = ['ws.tickets.execute'];
    mockLoading = true;
    await act(async () => { root.render(React.createElement(Probe)); });
    expect(mockConnect).not.toHaveBeenCalled();
    mockLoading = false;
    await act(async () => { root.render(React.createElement(Probe)); });
    expect(fetchMock.mock.calls.map(call => String(call[0]))).toEqual(expect.arrayContaining([
      '/web-api/agents?limit=200', '/web-api/zones',
    ]));
    expect(mockConnect).toHaveBeenCalledTimes(1);
    mockPermissions = [];
    mockScopedPermissions = [];
    await act(async () => { root.render(React.createElement(Probe)); });
    expect(mockDisconnect).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => { root.unmount(); });
    global.fetch = originalFetch;
  }
});
