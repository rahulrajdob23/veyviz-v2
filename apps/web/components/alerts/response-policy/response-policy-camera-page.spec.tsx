/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { ResponsePolicyCameraPage } from './response-policy-camera-page';
import { listPolicyCameras } from './response-policy-client';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
let allowed = true; let loading = false; let accessError: Error | null = null; let siteId = 'site-a'; let scope = 'tenant:user:session'; let locale = 'en';
jest.mock('next-intl', () => ({ useLocale: () => locale }));
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => scope }));
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: () => ({ access: { roles: ['viewer'], permissions: allowed ? ['alerts.response_policies.read'] : [], scopedPermissions: [] }, loading, error: accessError }) }));
jest.mock('@/hooks/use-global-site-scope', () => ({ useGlobalSiteScope: () => ({ siteId, ready: true }) }));
jest.mock('@/i18n/navigation', () => ({ Link: ({ children, href }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a href={href}>{children}</a> }));
jest.mock('./response-policy-client', () => ({ listPolicyCameras: jest.fn() }));
jest.mock('./response-policy-camera-workspace', () => ({ ResponsePolicyCameraWorkspace: ({ available }: { available: boolean }) => {
  const [draft, setDraft] = React.useState('');
  return available ? <label>Scoped workspace<input aria-label="Draft" value={draft} onChange={(event) => setDraft(event.target.value)} /></label> : <p>Scope unavailable</p>;
} }));

it('uses explicit current-page camera choices, manual paging, and fresh scope after access changes', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  jest.mocked(listPolicyCameras).mockImplementation(async (_scope, cursor) => ({ runtimeAvailable: false, data: cursor ?
    { items: [{ registryId: 'camera-c', name: 'Other site', siteId: 'site-b' }], nextCursor: null } :
    { items: [{ registryId: 'camera-b', name: 'Entrance', siteId: 'site-a' }, { registryId: 'camera-a', name: 'Entrance', siteId: 'site-a' }], nextCursor: 'next-token' } }));
  const host = document.createElement('div'); const root = createRoot(host);
  const render = async () => { await act(async () => root.render(<ResponsePolicyCameraPage />)); };
  const button = (label: string) => Array.from(host.querySelectorAll('button')).find((item) => item.textContent === label)!;
  await render();
  const select = () => host.querySelector('select')!;
  expect(listPolicyCameras).toHaveBeenCalledTimes(1);
  expect(Array.from(select().options, (option) => option.textContent)).toEqual(['Select a camera', 'Entrance (2)', 'Entrance (1)']);
  expect(host.textContent).not.toContain('Scoped workspace');
  await act(async () => { select().value = 'camera-a'; select().dispatchEvent(new Event('change', { bubbles: true })); });
  const draft = host.querySelector<HTMLInputElement>('input[aria-label="Draft"]')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(draft, 'unsaved'); draft.dispatchEvent(new Event('input', { bubbles: true })); });
  loading = true; await render(); expect(host.textContent).toContain('Scope unavailable'); expect(host.textContent).not.toContain('Entrance');
  loading = false; accessError = new Error('unavailable'); await render(); expect(host.textContent).toContain('Scope unavailable');
  accessError = null; await render(); expect(host.querySelector<HTMLInputElement>('input[aria-label="Draft"]')?.value).toBe('unsaved');
  expect(listPolicyCameras).toHaveBeenCalledTimes(2);
  expect(listPolicyCameras).toHaveBeenLastCalledWith(scope, null, expect.any(AbortSignal));
  await act(async () => button('Next').click());
  expect(listPolicyCameras).toHaveBeenLastCalledWith(scope, 'next-token', expect.any(AbortSignal));
  expect(host.textContent).toContain('No cameras for this site on the current page.');
  expect(host.textContent).toContain('Scope unavailable');
  await act(async () => button('Previous').click());
  expect(host.querySelector<HTMLInputElement>('input[aria-label="Draft"]')?.value).toBe('unsaved');
  siteId = 'site-b'; await render(); expect(host.textContent).not.toContain('Scoped workspace');
  siteId = 'site-a'; await render();
  await act(async () => { select().value = 'camera-a'; select().dispatchEvent(new Event('change', { bubbles: true })); });
  scope = 'other:user:session'; await render(); expect(host.textContent).not.toContain('Scoped workspace');
  allowed = false; await render(); expect(host.textContent).toContain('unavailable for your current access');
  await act(async () => root.unmount()); allowed = true; loading = false; accessError = null; siteId = 'site-a'; scope = 'tenant:user:session';
});

it('discards a late page from a previous authenticated scope', async () => {
  jest.mocked(listPolicyCameras).mockReset();
  let resolve!: (value: Awaited<ReturnType<typeof listPolicyCameras>>) => void;
  jest.mocked(listPolicyCameras).mockImplementationOnce(() => new Promise((done) => { resolve = done; }))
    .mockResolvedValueOnce({ data: { items: [{ registryId: 'new-camera', name: 'New entrance', siteId: 'site-a' }], nextCursor: null }, runtimeAvailable: false });
  const host = document.createElement('div'); const root = createRoot(host);
  await act(async () => root.render(<ResponsePolicyCameraPage />));
  scope = 'other:user:session';
  await act(async () => root.render(<ResponsePolicyCameraPage />));
  await act(async () => resolve({ data: { items: [{ registryId: 'old-camera', name: 'Old entrance', siteId: 'site-a' }], nextCursor: null }, runtimeAvailable: false }));
  expect(host.textContent).toContain('New entrance');
  expect(host.textContent).not.toContain('Old entrance');
  await act(async () => root.unmount()); scope = 'tenant:user:session';
});

it('renders the camera picker labels in Arabic', async () => {
  jest.mocked(listPolicyCameras).mockResolvedValueOnce({ data: { items: [], nextCursor: null }, runtimeAvailable: false });
  const host = document.createElement('div'); const root = createRoot(host); locale = 'ar';
  await act(async () => root.render(<ResponsePolicyCameraPage />));
  expect(host.textContent).toContain('سياسات الاستجابة');
  expect(host.textContent).toContain('اختر كاميرا');
  await act(async () => root.unmount()); locale = 'en';
});

it('reports an empty current-site page without claiming the full list is empty', async () => {
  jest.mocked(listPolicyCameras).mockResolvedValueOnce({ data: { items: [{ registryId: 'other', name: 'Other site', siteId: 'site-b' }], nextCursor: 'more' }, runtimeAvailable: false });
  const host = document.createElement('div'); const root = createRoot(host);
  await act(async () => root.render(<ResponsePolicyCameraPage />));
  expect(host.textContent).toContain('No cameras for this site on the current page.');
  expect(host.textContent).toContain('More cameras are available on the next page.');
  expect(host.textContent).not.toContain('Other site');
  await act(async () => root.unmount());
});
