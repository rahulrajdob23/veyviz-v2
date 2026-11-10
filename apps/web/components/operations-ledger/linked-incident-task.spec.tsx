/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { LinkedIncidentTask } from './linked-incident-task';
jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
let mockScope: string | null = 'scope-a'; let mockSite = 'site-a'; let mockReady = true; let mockPermission = true;
let mockTenant = 'tenant-a'; const mockMount = jest.fn();
jest.mock('next-intl', () => ({ useLocale: () => 'en' }));
jest.mock('next-auth/react', () => ({ useSession: () => ({ data: { tenant: mockTenant }, status: 'authenticated' }) }));
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => mockScope }));
jest.mock('@/hooks/use-global-site-scope', () => ({ useGlobalSiteScope: () => ({ siteId: mockSite, ready: mockReady }) }));
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: () => ({ access: { grant: mockPermission }, loading: false, error: null }) }));
jest.mock('@/lib/access-control', () => ({ hasAccess: () => mockPermission }));
jest.mock('./operations-ledger-workspace', () => ({ OperationsLedgerWorkspace: (props: unknown) => { mockMount(props); return <div>Authorized detail</div>; } }));
let host: HTMLDivElement; let root: ReturnType<typeof createRoot>;
beforeEach(() => { mockScope='scope-a';mockSite='site-a';mockReady=true;mockPermission=true;mockTenant='tenant-a';mockMount.mockReset();host=document.createElement('div');root=createRoot(host);Object.defineProperty(globalThis,'IS_REACT_ACT_ENVIRONMENT',{value:true,configurable:true}); });
afterEach(async () => { await act(async () => root.unmount()); });
async function render(id: string | string[] = 'event-a') { await act(async () => root.render(<LinkedIncidentTask eventId={id} />)); }
it('mounts exact event with current scoped tenant and site', async () => {
 await render(); expect(host.textContent).toContain('Authorized detail'); expect(mockMount).toHaveBeenLastCalledWith({ linkedEvent: { id:'event-a', scope:'scope-a', tenant:'tenant-a', siteId:'site-a' } });
});
it('removes the detail on revoked actor or unverified site and does not mount malformed IDs', async () => {
 await render(); mockPermission=false; await render(); expect(host.textContent).not.toContain('Authorized detail');
 mockPermission=true;mockReady=false;await render();expect(host.textContent).not.toContain('Authorized detail');
 mockReady=true;await render(['event-a','other']);expect(host.textContent).not.toContain('Authorized detail');
});

it('does not mount task owner reads while the all-sites scope is unresolved or revoked', async () => {
 mockSite='all'; mockReady=false; await render();
 expect(host.textContent).not.toContain('Authorized detail'); expect(mockMount).not.toHaveBeenCalled();
 mockReady=true; await render(); expect(host.textContent).toContain('Authorized detail');
 mockReady=false; await render(); expect(host.textContent).not.toContain('Authorized detail');
});
