/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { ResponseTaskLink } from './response-task-link';
jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
let mockAllowed = true, mockScope: string | null = 'scope', mockSite = 'site-a', mockReady = true, mockTenant = 'tenant-a';
const mockPush = jest.fn();
jest.mock('next-auth/react', () => ({ useSession: () => ({ data: { tenant: mockTenant }, status: 'authenticated' }) }));
jest.mock('@/i18n/navigation', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => mockScope }));
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: () => ({ access: {}, loading: false, error: null }) }));
jest.mock('@/hooks/use-global-site-scope', () => ({ useGlobalSiteScope: () => ({ siteId: mockSite, ready: mockReady }) }));
jest.mock('@/lib/access-control', () => ({ hasAccess: () => mockAllowed }));

it('opens the real Ledger event only for a current authorized session and site', async () => {
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, configurable: true });
  const host = document.createElement('div'), root = createRoot(host);
  try {
    await act(async () => root.render(<ResponseTaskLink eventId="op:tenant:rule:event" locale="en" />));
    expect(host.textContent).toBe('Open staff task');
    await act(async () => host.querySelector('button')!.click());
    expect(mockPush).toHaveBeenCalledWith('/operations-ledger?eventId=op%3Atenant%3Arule%3Aevent&siteId=site-a');
    mockAllowed = false; await act(async () => root.render(<ResponseTaskLink eventId="op:tenant:rule:event" locale="en" />)); expect(host.querySelector('button')).toBeNull();
    mockAllowed = true; mockReady = false; await act(async () => root.render(<ResponseTaskLink eventId="op:tenant:rule:event" locale="en" />)); expect(host.querySelector('button')).toBeNull();
    mockReady = true; mockScope = null; await act(async () => root.render(<ResponseTaskLink eventId="op:tenant:rule:event" locale="en" />)); expect(host.querySelector('button')).toBeNull();
    mockScope = 'scope'; mockTenant = ''; await act(async () => root.render(<ResponseTaskLink eventId="op:tenant:rule:event" locale="en" />)); expect(host.querySelector('button')).toBeNull();
    mockTenant = 'tenant-a'; await act(async () => root.render(<ResponseTaskLink eventId=".." locale="en" />)); expect(host.querySelector('button')).toBeNull();
  } finally { await act(async () => root.unmount()); }
});
