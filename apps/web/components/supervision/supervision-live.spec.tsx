/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { SupervisionLive } from './supervision-live';
jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
let mockAllowed = true;
const mockGrid = jest.fn();
jest.mock('next-intl', () => ({ useLocale: () => 'en' }));
jest.mock('@/i18n/navigation', () => ({ Link: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: () => ({ access: { allowed: mockAllowed }, loading: false, error: null }) }));
jest.mock('@/lib/access-control', () => ({ LIVE_NAV_ACCESS: 'live', ALERTS_NAV_ACCESS: 'alerts', hasAccess: (access: { allowed: boolean }) => access.allowed }));
jest.mock('@/hooks/use-mock-data', () => ({ useCameras: () => ({ cameras: [{ id: 'a', site: 'site', name: 'Entrance', zoneLabel: 'Lobby', lastFrameAt: '2026-01-01T00:00:00.000Z' }, { id: 'b', name: 'Private' }], loading: false, error: null }) }));
jest.mock('@/components/live/live-grid', () => ({ LiveGrid: (props: { allowedCameraIds: string[] }) => { mockGrid(props); return <div>Live tiles</div>; } }));
it('shows only configured authorized labels and conceals live content on access loss', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); const root = createRoot(host);
  try {
    await act(async () => root.render(<SupervisionLive cameraIds={['a']} siteId="site" />));
    expect(mockGrid).toHaveBeenLastCalledWith({ allowedCameraIds: ['a'], requiredSiteId: 'site' });
    expect(host.textContent).toContain('Entrance'); expect(host.textContent).toContain('Lobby'); expect(host.textContent).not.toContain('Private');
    expect(host.textContent).toContain('Last frame'); expect(host.textContent).toContain('last human confirmation are unavailable');
    expect(host.textContent).toContain('Review existing incidents');
    mockAllowed = false; await act(async () => root.render(<SupervisionLive cameraIds={['a']} siteId="site" />));
    expect(host.textContent).toContain('Live view is unavailable'); expect(host.textContent).not.toContain('Entrance'); expect(host.textContent).not.toContain('Live tiles');
  } finally { mockAllowed = true; mockGrid.mockClear(); await act(async () => root.unmount()); }
});
it('passes no camera to the wall when the requested owner row has no matching current site', async () => {
  const host = document.createElement('div'); const root = createRoot(host);
  try {
    await act(async () => root.render(<SupervisionLive cameraIds={['b']} siteId="site" />));
    expect(mockGrid).toHaveBeenLastCalledWith({ allowedCameraIds: [], requiredSiteId: 'site' });
    expect(host.textContent).not.toContain('Private'); expect(host.textContent).toContain('Some configured cameras are unavailable');
  } finally { mockGrid.mockClear(); await act(async () => root.unmount()); }
});