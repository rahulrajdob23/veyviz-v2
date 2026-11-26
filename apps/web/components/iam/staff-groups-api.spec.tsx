/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { StaffGroupRecord } from '@veyviz/contracts/dist/staff-group-v1';
import { AUTHENTICATED_SCOPE_HEADER } from '@/lib/authenticated-scope';
import type { EffectiveAccessSummary } from '@/lib/access-control';
import { IamPage } from './iam-page';
import { staffGroupsApi } from './staff-groups-api';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
const mockTranslate = (key: string) => key;
const mockInvalidate = jest.fn();
const mockSession = { tenant: 'tenant-a', subject: 'person-a', sessionHandle: 'handle-a', roles: ['admin'] };
let mockAccess: EffectiveAccessSummary;
jest.mock('next-intl', () => ({ useTranslations: () => mockTranslate, useLocale: () => 'en' }));
jest.mock('next-auth/react', () => ({ useSession: () => ({ data: mockSession, status: 'authenticated' }) }));
jest.mock('@/components/providers/effective-access-provider', () => ({ useEffectiveAccessContext: () => ({ access: mockAccess, scope: 'access-a', loading: false, error: null }) }));
jest.mock('@/components/providers/effective-access-cache', () => ({ invalidateEffectiveAccessAfterIamMutation: (...args: unknown[]) => mockInvalidate(...args) }));
jest.mock('@/hooks/use-toast', () => ({ toast: jest.fn() }));
jest.mock('@/hooks/use-mock-data', () => ({
  useInventoryCameras: () => ({ cameras: [] }), useSites: () => ({ sites: [] }), useZonesRegistry: () => ({ zones: [] }),
}));
jest.mock('@/components/ui/dialog', () => ({
  Dialog: ({ open, children }: { open?: boolean; children?: React.ReactNode }) => open ? children : null,
  DialogContent: 'div', DialogFooter: 'div', DialogHeader: 'div', DialogTitle: 'h2',
}));

const base = '/web-api/iam/staff-groups';
const deployment = { enabled: true, tenantId: 'tenant-a' };
const group: StaffGroupRecord = { tenantId: 'tenant-a', groupId: 'group-a', rev: 2, archived: false,
  name: 'Front Desk Team', siteIds: [], areaIds: [], memberPrincipalIds: ['person-a'], leadPrincipalId: 'person-a',
  escalationPolicy: { onUnattended: 'auto_assign_lead', maxAutoReassignAttempts: 2 } };
const response = (data: unknown, status = 200, scopeChanged = false) => ({
  ok: status === 200, status, json: async () => data,
  headers: { get: (name: string) => scopeChanged && name === AUTHENTICATED_SCOPE_HEADER ? 'changed' : null },
} as Response);
let host: HTMLElement;
let root: ReturnType<typeof createRoot>;
let fetcher: jest.MockedFunction<typeof fetch>;
let originalFetch: typeof fetch;

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mockAccess = { tenant: { realm: 'tenant-a', displayName: 'Test tenant' }, principalType: 'user',
    principalIds: ['person-a'], roles: ['admin'], permissions: ['iam.bindings.read'] };
  mockInvalidate.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  originalFetch = globalThis.fetch;
  fetcher = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>(async url =>
    response(String(url).startsWith(base) ? { groups: [group] } : []));
  globalThis.fetch = fetcher;
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  globalThis.fetch = originalFetch;
});

const render = (state?: typeof deployment) => act(async () => root.render(<IamPage staffGroupsDeployment={state} />));
const staffTab = () => [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Staff Groups');
const groupCalls = () => fetcher.mock.calls.filter(([url]) => String(url).startsWith(base));

it('keeps the Staff Groups tab and its data dormant without a matching deployment and direct permission', async () => {
  await render();
  expect(staffTab()).toBeUndefined();
  await render({ enabled: false, tenantId: 'tenant-a' });
  expect(staffTab()).toBeUndefined();
  await render({ enabled: true, tenantId: 'other-tenant' });
  expect(staffTab()).toBeUndefined();
  mockAccess = { ...mockAccess, permissions: [], scopedPermissions: ['iam.bindings.read'] };
  await render(deployment);
  expect(staffTab()).toBeUndefined();
  expect(groupCalls()).toHaveLength(0);
});

it('mounts one authenticated groups read only after the authorized tab is opened and conceals it on revocation', async () => {
  await render(deployment);
  expect(groupCalls()).toHaveLength(0);
  await act(async () => staffTab()!.click());
  expect(groupCalls()).toHaveLength(1);
  expect(groupCalls()[0]).toEqual([`${base}?limit=50`, expect.objectContaining({
    headers: { [AUTHENTICATED_SCOPE_HEADER]: JSON.stringify(['tenant-a', 'person-a', 'handle-a']) }, cache: 'no-store',
  })]);
  expect(host.textContent).toContain(group.name);
  expect(host.textContent).not.toContain('Create staff group');
  mockAccess = { ...mockAccess, permissions: ['iam.roles.read'] };
  await render(deployment);
  expect(staffTab()).toBeUndefined();
  expect(host.textContent).not.toContain(group.name);
});

it('shows the standalone group workspace read-only and conceals groups on authority loss', async () => {
  mockAccess = { ...mockAccess, permissions: ['iam.bindings.read', 'iam.roles.write'] };
  const open = () => act(async () => root.render(<IamPage staffGroupsOnly staffGroupsDeployment={deployment} />));
  await open();
  expect(groupCalls()).toHaveLength(1);
  expect(host.querySelector('h1')?.textContent).toBe('IAM Staff Groups & Readiness');
  expect(host.textContent).toContain(group.name);
  expect(host.querySelector('button[aria-pressed]')).toBeNull();
  expect(host.textContent).not.toContain('Create Group');
  expect(host.textContent).not.toContain('Archive Front Desk Team');
  expect(fetcher.mock.calls.every(([url, init]) => !init?.method && !String(url).includes('revocations'))).toBe(true);
  mockAccess = { ...mockAccess, principalIds: ['someone-else'] };
  await open();
  expect(groupCalls()).toHaveLength(1);
  expect(host.textContent).toContain('Staff groups access is unavailable.');
  expect(host.textContent).not.toContain(group.name);
});

it('shows group creation only while the scoped standalone writer retains direct access', async () => {
  const open = () => act(async () => root.render(
    <IamPage staffGroupsOnly staffGroupsDeployment={{ ...deployment, allowManagement: true }} />,
  ));
  mockAccess = { ...mockAccess, permissions: ['iam.bindings.read', 'iam.roles.write'] };
  await open();
  expect(host.textContent).toContain('Create Group');
  mockAccess = { ...mockAccess, permissions: ['iam.bindings.read'] };
  await open();
  expect(host.textContent).not.toContain('Create Group');
});

it('uses the owner list, read, upsert and archive methods and invalidates only confirmed mutations', async () => {
  const { tenantId: _tenant, rev, archived: _archived, ...fields } = group;
  const upsert = { ...fields, expectedRev: rev, commandId: 'write-a' };
  const archive = { groupId: group.groupId, expectedRev: 3, commandId: 'archive-a' };
  const signal = new AbortController().signal;
  const api = staffGroupsApi('authenticated-a', 'tenant-a', 'access-a');
  fetcher.mockResolvedValueOnce(response({ groups: [group], nextCursor: 'new-cursor' }))
    .mockResolvedValueOnce(response(group)).mockResolvedValueOnce(response({ ...group, rev: 3 })).mockResolvedValueOnce(response({ ...group, rev: 4, archived: true }));
  await expect(api.list({ siteId: 'site-a', cursor: 'prior&cursor', limit: 50 }, signal)).resolves.toMatchObject({ nextCursor: 'new-cursor' });
  await expect(api.read({ groupId: group.groupId }, signal)).resolves.toEqual(group);
  expect(mockInvalidate).not.toHaveBeenCalled();
  await expect(api.upsert(upsert, signal)).resolves.toMatchObject({ rev: 3 });
  await expect(api.archive(archive, signal)).resolves.toMatchObject({ rev: 4, archived: true });
  expect(fetcher.mock.calls.map(([url, init]) => [url, init?.method ?? 'GET', init?.body && JSON.parse(String(init.body))])).toEqual([
    [`${base}?limit=50&siteId=site-a&cursor=prior%26cursor`, 'GET', undefined], [`${base}/group-a`, 'GET', undefined],
    [base, 'POST', upsert], [`${base}/group-a/archive`, 'POST', { expectedRev: 3, commandId: 'archive-a' }],
  ]);
  expect(fetcher.mock.calls.every(([, init]) => (init?.headers as Record<string, string>)[AUTHENTICATED_SCOPE_HEADER] === 'authenticated-a')).toBe(true);
  expect(mockInvalidate.mock.calls).toEqual([['access-a'], ['access-a']]);
});

it('preserves a revision conflict, conceals changed authentication and rejects a foreign mutation result', async () => {
  const api = staffGroupsApi('authenticated-a', 'tenant-a', 'access-a');
  const signal = new AbortController().signal;
  const archive = { groupId: group.groupId, expectedRev: 2, commandId: 'archive-a' };
  fetcher.mockResolvedValueOnce(response({}, 409)).mockResolvedValueOnce(response({}, 409, true))
    .mockResolvedValueOnce(response({ ...group, tenantId: 'other-tenant', archived: true, rev: 3 }));
  await expect(api.archive(archive, signal)).rejects.toMatchObject({ status: 409 });
  await expect(api.read({ groupId: group.groupId }, signal)).rejects.toMatchObject({ status: 401 });
  await expect(api.archive(archive, signal)).rejects.toMatchObject({ status: 403 });
  await expect(api.read({ groupId: '..' }, signal)).rejects.toMatchObject({ status: 400 });
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(mockInvalidate).not.toHaveBeenCalled();
});
