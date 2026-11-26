/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { ResponsePolicyV2 } from '@veyviz/contracts/dist/response-policy-v2';
import { SupervisionWorkspace } from './supervision-workspace';
import * as api from './supervision-client';
import * as policy from '@/components/alerts/response-policy/response-policy-client';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
let granted = true; let mockSiteReady = true; let mockSiteId = 'site'; let mockTenant = 'tenant';
jest.mock('next-intl', () => ({ useLocale: () => 'en' }));
jest.mock('next-auth/react', () => ({ useSession: () => ({ status: 'authenticated', data: { tenant: mockTenant } }) }));
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => 'tenant:actor' }));
jest.mock('@/hooks/use-global-site-scope', () => ({ useGlobalSiteScope: () => ({ siteId: mockSiteId, ready: mockSiteReady }) }));
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: () => ({ access: { roles: ['admin'], permissions: granted ? ['topology.supervision.read', 'topology.supervision.configure', 'alerts.response_policies.read', 'operations.rules.write'] : [], scopedPermissions: [] }, loading: false, error: null }) }));
jest.mock('@/components/alerts/response-policy/response-policy-camera-workspace', () => ({ ...jest.requireActual('@/components/alerts/response-policy/response-policy-camera-workspace'), describeCameraPolicy: () => ({ label: 'Entrance policy' }) }));
jest.mock('@/components/alerts/response-policy/response-policy-client', () => ({ listPolicies: jest.fn(), listPolicyCameras: jest.fn(), readPolicy: jest.fn(), readPolicyCatalog: jest.fn() }));
jest.mock('./supervision-client', () => ({ listConfigurations: jest.fn(), readConfiguration: jest.fn(), listRoles: jest.fn(), listWorkflows: jest.fn(), saveConfiguration: jest.fn(), saveWorkflow: jest.fn() }));
const mockLive = jest.fn();
jest.mock('./supervision-live', () => ({ SupervisionLive: (props: { cameraIds: string[]; siteId: string }) => { mockLive(props); return <p>Scoped live view</p>; } }));
const camera = { registryId: 'camera', name: 'Entrance', siteId: 'site' };
const drawing = { geometryId: 'drawing', geometryRevisionId: 'revision', calibrationVersion: 1, name: 'Entrance drawing', rules: [] };
const customPolicy: ResponsePolicyV2 = { schemaVersion: 'responsePolicyV2', policyId: 'policy', tenantId: 'tenant', revision: 1, state: 'draft', effectiveFrom: 0,
  location: { kind: 'drawing', id: 'drawing', revision: 'revision', siteId: 'site' },
  selectors: [{ id: 'custom', kind: 'alert_type', sourceId: 'custom-type', sourceRevision: 'a'.repeat(64), domainClass: 'operational', registryIds: ['camera'] }],
  stages: [{ id: 'stage', severity: 'high', requires: [], condition: { kind: 'expression', version: 2, root: { kind: 'occurrence', selectorId: 'custom' } }, routeRefs: [] }],
  freshnessMs: 1000, maxGapMs: 500, maxClockErrorMs: 0, allowedLatenessMs: 1000, maxSources: 8, crossClassReasons: [],
  clear: 'manual', acknowledgement: 'record_only', cooldownMs: 0, inFlightRevision: 'pinned_until_case_close', withdrawal: 'suppress_actions_retain_case', staleEmergency: 'history_only' };
function select(host: HTMLElement, label: string, value: string) {
  const control = [...host.querySelectorAll('label')].find(item => item.textContent?.startsWith(label))?.querySelector('select');
  if (!control) throw new Error(`missing ${label}`); control.value = value; control.dispatchEvent(new Event('change', { bubbles: true }));
}
function input(host: HTMLElement, label: string, value: string) {
  const control = [...host.querySelectorAll('label')].find(item => item.textContent?.startsWith(label))?.querySelector('input');
  if (!control) throw new Error(`missing ${label}`); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!; setter.call(control, value); control.dispatchEvent(new Event('input', { bubbles: true }));
}
const uuidDescriptor = Object.getOwnPropertyDescriptor(globalThis.crypto, 'randomUUID');
let uuid = 0;
afterEach(() => { if (uuidDescriptor) Object.defineProperty(globalThis.crypto, 'randomUUID', uuidDescriptor); else delete (globalThis.crypto as Partial<Crypto>).randomUUID; });
beforeEach(() => {
  uuid = 0; Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: () => `id-${++uuid}` });
  granted = true; mockSiteReady = true; mockSiteId = 'site'; mockTenant = 'tenant'; jest.clearAllMocks();
  jest.mocked(policy.listPolicyCameras).mockResolvedValue({ data: { items: [camera], nextCursor: null }, runtimeAvailable: false });
  jest.mocked(policy.readPolicyCatalog).mockResolvedValue({ data: { camera, drawings: [drawing] }, runtimeAvailable: false } as never);
  jest.mocked(policy.listPolicies).mockResolvedValue({ data: { policies: [{ policyId: 'policy', tenantId: 'tenant', location: { kind: 'drawing', id: 'drawing', revision: 'revision', siteId: 'site' } }], nextCursor: '' }, runtimeAvailable: false } as never);
  jest.mocked(policy.readPolicy).mockResolvedValue({ data: { policyId:'policy', tenantId:'tenant', location:{kind:'drawing',id:'drawing',revision:'revision',siteId:'site'} }, runtimeAvailable:false } as never);
  jest.mocked(api.listWorkflows).mockResolvedValue({ defaultAvailable: true, items: [{ workflowId: 'one', name: 'Day', revision: 'v1', cameraIds: ['camera'] }, { workflowId: 'two', name: 'Night', revision: 'v2', cameraIds: ['camera'] }], nextCursor: null });
  jest.mocked(api.listConfigurations).mockResolvedValue({ items: [], nextCursor: null, runtimeAvailable: false });
  jest.mocked(api.readConfiguration).mockReset().mockImplementation(async (scope, id, signal) => {
    const page = await api.listConfigurations(scope, undefined, signal); const item = page.items.find(row => row.configuration.configId === id);
    if (!item) throw new Error('Unavailable'); return item;
  });
  jest.mocked(api.listRoles).mockResolvedValue({ data: [{ id: 'staff', name: 'Staff', status: 'active' }, { id: 'supervisor', name: 'Supervisor', status: 'active' }] });
  jest.mocked(api.saveConfiguration).mockImplementation(async (_scope, body) => ({ configuration: body.configuration, revision: 1, state: 'draft', cameras: [{ registryId: 'camera', geometry: 'observed_active_at_snapshot', observedAt: '2026-01-01T00:00:00.000Z' }], references: { policy: 'unverified', workflow: 'unverified' }, activation: 'unverified', runtimeAvailable: false }));
});
it('mounts only authorized choices, saves the selected owned workflow, and conceals on revocation', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); const root = createRoot(host);
  try {
    await act(async () => { root.render(<SupervisionWorkspace />); });
    await act(async () => select(host, 'Camera', 'camera'));
    await act(async () => select(host, 'Drawing', 'revision'));
    await act(async () => select(host, 'Response policy', 'policy'));
    await act(async () => select(host, 'Workflow', 'two'));
    await act(async () => input(host, 'Configuration name', 'Night desk'));
    const save = [...host.querySelectorAll('button')].find(button => button.textContent === 'Save new configuration')!;
    await act(async () => save.click());
    expect(api.saveConfiguration).toHaveBeenCalledWith('tenant:actor', expect.objectContaining({ configuration: expect.objectContaining({ name: 'Night desk', policyId: 'policy', workflowId: 'two', cameras: [{ registryId: 'camera', geometryRevisionId: 'revision' }] }) }), expect.any(AbortSignal));
    granted = false; await act(async () => root.render(<SupervisionWorkspace />));
    expect(host.textContent).toContain('unavailable'); expect(host.textContent).not.toContain('Entrance');
  } finally { await act(async () => root.unmount()); }
});
it('opens either saved configuration only after resolving its current authorized references', async () => {
  const saved = (name: string, workflowId: string) => ({ configuration: { configId: name, name, siteId: 'site', cameras: [{ registryId: 'camera', geometryRevisionId: 'revision' }], policyId: 'policy', workflowId }, revision: 1, state: 'draft' as const, cameras: [{ registryId: 'camera', geometry: 'observed_active_at_snapshot' as const, observedAt: '2026-01-01T00:00:00.000Z' }], references: { policy: 'unverified' as const, workflow: 'unverified' as const }, activation: 'unverified' as const, runtimeAvailable: false as const });
  jest.mocked(api.listConfigurations).mockResolvedValue({ items: [saved('Day desk', 'one'), saved('Night desk', 'two')], nextCursor: null, runtimeAvailable: false });
  jest.mocked(api.readConfiguration).mockImplementation(async (_scope, id) => saved(id, id === 'Night desk' ? 'two' : 'one'));
  const host = document.createElement('div'); const root = createRoot(host);
  try {
    await act(async () => root.render(<SupervisionWorkspace />));
    const row = [...host.querySelectorAll('li')].find(item => item.textContent?.includes('Night desk'))!;
    await act(async () => row.querySelector('button')!.click());
    const workflow = [...host.querySelectorAll('label')].find(item => item.textContent?.startsWith('Workflow'))?.querySelector('select');
    expect(workflow?.value).toBe('two'); expect(host.textContent).not.toContain('Current references for this configuration are unavailable');
    expect(mockLive).toHaveBeenLastCalledWith({ cameraIds: ['camera'], siteId: 'site' });
    granted = false; await act(async () => root.render(<SupervisionWorkspace />));
    expect(host.textContent).not.toContain('Night desk');
  } finally { await act(async () => root.unmount()); }
});
it('reads the current owner configuration before displaying all saved cameras and rejects stale or foreign reads', async () => {
  const saved = (id: string, siteId = 'site') => ({ configuration: { configId: id, name: id, siteId, cameras: [{ registryId: 'camera', geometryRevisionId: 'revision' }, { registryId: 'camera-b', geometryRevisionId: 'two' }], policyId: 'policy', workflowId: 'one' }, revision: 1, state: 'draft' as const, cameras: [{ registryId: 'camera', geometry: 'unavailable' as const, observedAt: '2026-01-01T00:00:00.000Z' }, { registryId: 'camera-b', geometry: 'unavailable' as const, observedAt: '2026-01-01T00:00:00.000Z' }], references: { policy: 'unverified' as const, workflow: 'unverified' as const }, activation: 'unverified' as const, runtimeAvailable: false as const });
  jest.mocked(api.listConfigurations).mockResolvedValue({ items: [saved('first'), saved('second')], nextCursor: null, runtimeAvailable: false });
  let release!: (value: ReturnType<typeof saved>) => void;
  jest.mocked(api.readConfiguration).mockImplementationOnce(() => new Promise(resolve => { release = resolve; })).mockResolvedValueOnce(saved('second')).mockResolvedValueOnce(saved('first', 'foreign')).mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const host = document.createElement('div'); const root = createRoot(host);
  try {
    await act(async () => root.render(<SupervisionWorkspace />));
    const click = (name: string) => [...host.querySelectorAll('li')].find(row => row.textContent?.includes(name))!.querySelector('button')!.click();
    await act(async () => click('first'));
    await act(async () => click('second'));
    expect(mockLive).toHaveBeenLastCalledWith({ cameraIds: ['camera', 'camera-b'], siteId: 'site' });
    await act(async () => select(host, 'Camera', 'camera'));
    await act(async () => select(host, 'Drawing', 'revision'));
    await act(async () => select(host, 'Response policy', 'policy'));
    await act(async () => select(host, 'Workflow', 'one'));
    await act(async () => input(host, 'Configuration name', 'Do not overwrite'));
    expect(host.textContent).toContain('This multi-camera configuration is read-only.');
    expect([...host.querySelectorAll('p')].filter(p => p.textContent === 'Scoped live view')).toHaveLength(1);
    const save = [...host.querySelectorAll('button')].find(button => button.textContent === 'Save new configuration')!;
    expect(save.disabled).toBe(true); await act(async () => save.click()); expect(api.saveConfiguration).not.toHaveBeenCalled();
    await act(async () => release({ ...saved('first'), configuration: { ...saved('first').configuration, cameras: [{ registryId: 'old-camera', geometryRevisionId: 'old' }, { registryId: 'old-camera-b', geometryRevisionId: 'old-b' }] } }));
    expect(mockLive).toHaveBeenLastCalledWith({ cameraIds: ['camera', 'camera-b'], siteId: 'site' });
    await act(async () => click('first'));
    expect(host.textContent).toContain('Data unavailable'); expect(host.textContent).not.toContain('Scoped live view');
    await act(async () => click('second'));
    expect([...host.querySelectorAll('button')].find(button => button.textContent === 'Save new configuration')!.disabled).toBe(true);
    granted = false; await act(async () => root.render(<SupervisionWorkspace />));
    await act(async () => release(saved('second')));
    expect(host.textContent).not.toContain('Scoped live view');
  } finally { await act(async () => root.unmount()); }
});
it('creates separate named workflows with the selected role and timing', async () => {
  const host = document.createElement('div'); const root = createRoot(host);
  jest.mocked(api.saveWorkflow).mockImplementation(async (_scope, body) => ({ policy: body.policy, workflow: { id: body.workflowId, name: body.name, cameraIds: body.cameraIds } }));
  try {
    await act(async () => root.render(<SupervisionWorkspace />));
    await act(async () => select(host, 'Camera', 'camera'));
    await act(async () => input(host, 'Name', 'Day workflow'));
    await act(async () => select(host, 'Staff role', 'staff'));
    await act(async () => input(host, 'Attendance due', '5'));
    await act(async () => input(host, 'Acceptance due', '1'));
    await act(async () => input(host, 'Acceptance reminder interval', '2'));
    await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Create workflow')!.click());
    expect(api.saveWorkflow).toHaveBeenCalledWith('tenant:actor', expect.objectContaining({ name: 'Day workflow', cameraIds: ['camera'], expectedRevision: null, policy: expect.objectContaining({ attendanceDueMs: 300000, acceptanceDueMs: 60000, reminderMs: 120000, escalationRoleId: 'staff' }) }), expect.any(AbortSignal));
    const legacy = jest.mocked(api.saveWorkflow).mock.calls[0][1];
    expect(legacy).not.toHaveProperty('ticketingClosure');
    expect(Object.values(legacy.policy.transitionRoles)).toEqual(Array.from({ length: 6 }, () => ['staff']));
    await act(async () => input(host, 'Name', 'Night workflow'));
    await act(async () => select(host, 'Staff role', 'supervisor'));
    await act(async () => input(host, 'Attendance due', '10'));
    await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Create workflow')!.click());
    const calls = jest.mocked(api.saveWorkflow).mock.calls;
    expect(calls).toHaveLength(2); expect(calls[1][1].workflowId).not.toEqual(calls[0][1].workflowId);
    expect(calls[1][1].policy.attendanceDueMs).toBe(600000); expect(calls[1][1].policy.escalationRoleId).toBe('supervisor');
  } finally { await act(async () => root.unmount()); }
});
it('saves the Rameez Ticketing closure choice with the one-minute named workflow', async () => {
  mockTenant = 'rameez-supermarket';
  jest.mocked(policy.readPolicyCatalog).mockRejectedValue(new Error('Drawing catalog unavailable'));
  const host = document.createElement('div'); const root = createRoot(host);
  jest.mocked(api.saveWorkflow).mockImplementation(async (_scope, body) => ({
    policy: body.policy, workflow: { id: body.workflowId, name: body.name, cameraIds: body.cameraIds },
    ...(body.ticketingClosure ? { ticketingClosure: body.ticketingClosure } : {}),
  }));
  try {
    await act(async () => root.render(<SupervisionWorkspace />));
    await act(async () => select(host, 'Camera', 'camera'));
    await act(async () => input(host, 'Name', 'Night Security response'));
    await act(async () => select(host, 'Staff role', 'staff'));
    await act(async () => select(host, 'Ticket closure', 'verify'));
    const create = [...host.querySelectorAll('button')].find(button => button.textContent === 'Create workflow')!;
    expect(create.disabled).toBe(true);
    await act(async () => input(host, 'Acceptance due', '1'));
    expect(create.disabled).toBe(true);
    const supervisor = [...host.querySelectorAll('label')].find(item => item.textContent?.startsWith('Supervisor role'))?.querySelector('select');
    expect(supervisor?.querySelector('option[value="staff"]')).toBeNull();
    await act(async () => select(host, 'Supervisor role', 'supervisor'));
    await act(async () => create.click());
    expect(api.saveWorkflow).toHaveBeenCalledWith('tenant:actor', expect.objectContaining({
      cameraIds: ['camera'], ticketingClosure: { verificationRequired: true },
      policy: expect.objectContaining({ acceptanceDueMs: 60000, escalationRoleId: 'supervisor',
        transitionRoles: { assign: ['supervisor'], accept: ['staff'], attend: ['staff'], resolve: ['staff'], verify: ['supervisor'], reopen: ['supervisor'] },
      }),
    }), expect.any(AbortSignal));
  } finally { await act(async () => root.unmount()); }
});

it('rechecks both saved Ticketing roles and retries the exact workflow body', async () => {
  mockTenant = 'rameez-supermarket';
  const roles = [
    { id: 'staff', name: 'Staff', status: 'active' },
    { id: 'supervisor', name: 'Supervisor', status: 'active' },
  ];
  const ownerRoles = jest.mocked(api.listRoles);
  const save = jest.mocked(api.saveWorkflow);
  ownerRoles.mockResolvedValueOnce({ data: roles })
    .mockResolvedValueOnce({ data: [roles[0], { ...roles[1], status: 'inactive' }] })
    .mockResolvedValueOnce({ data: roles })
    .mockResolvedValueOnce({ data: [roles[1]] });
  save.mockRejectedValueOnce(new Error('Reply unavailable')).mockImplementation(async (_scope, body) => ({
    policy: body.policy, workflow: { id: body.workflowId, name: body.name, cameraIds: body.cameraIds }, ticketingClosure: body.ticketingClosure,
  }));
  const host = document.createElement('div'); const root = createRoot(host);
  const click = async (label: string) => act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === label)!.click());
  try {
    await act(async () => root.render(<SupervisionWorkspace />));
    await act(async () => select(host, 'Camera', 'camera'));
    await act(async () => input(host, 'Name', 'Night Security response'));
    await act(async () => select(host, 'Staff role', 'staff'));
    await act(async () => select(host, 'Ticket closure', 'resolve'));
    await act(async () => select(host, 'Supervisor role', 'supervisor'));
    await act(async () => input(host, 'Acceptance due', '1'));
    await click('Create workflow');
    expect(save).not.toHaveBeenCalled();
    await click('Retry workflow save');
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][1]).toMatchObject({ ticketingClosure: { verificationRequired: false } });
    await click('Retry workflow save');
    expect(save).toHaveBeenCalledTimes(1);
    await click('Retry workflow save');
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1][1]).toEqual(save.mock.calls[0][1]);
  } finally { await act(async () => root.unmount()); }
});
it('refuses a save when the selected drawing revision is no longer current', async () => {
  jest.mocked(policy.readPolicyCatalog).mockResolvedValueOnce({ data: { camera, drawings: [drawing] }, runtimeAvailable: false } as never)
    .mockResolvedValueOnce({ data: { camera, drawings: [{ ...drawing, geometryRevisionId: 'new-revision' }] }, runtimeAvailable: false } as never);
  const host = document.createElement('div'); const root = createRoot(host);
  try {
    await act(async () => root.render(<SupervisionWorkspace />)); await act(async () => select(host, 'Camera', 'camera'));
    await act(async () => select(host, 'Drawing', 'revision')); await act(async () => select(host, 'Response policy', 'policy'));
    await act(async () => select(host, 'Workflow', 'one')); await act(async () => input(host, 'Configuration name', 'Day desk'));
    await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Save new configuration')!.click());
    expect(api.saveConfiguration).not.toHaveBeenCalled(); expect(host.textContent).toContain('Data unavailable');
  } finally { await act(async () => root.unmount()); }
});
it('holds configuration pagination and retries the identical uncertain save', async () => {
  jest.mocked(api.listConfigurations).mockResolvedValue({ items: [], nextCursor: 'next', runtimeAvailable: false });
  jest.mocked(api.saveConfiguration).mockRejectedValueOnce(new Error('response lost')).mockImplementation(async (_scope, body) => ({ configuration: body.configuration, revision: 1, state: 'draft', cameras: [{ registryId: 'camera', geometry: 'observed_active_at_snapshot', observedAt: '2026-01-01T00:00:00.000Z' }], references: { policy: 'unverified', workflow: 'unverified' }, activation: 'unverified', runtimeAvailable: false }));
  const host = document.createElement('div'); const root = createRoot(host);
  try {
    await act(async () => root.render(<SupervisionWorkspace />)); await act(async () => select(host, 'Camera', 'camera'));
    await act(async () => select(host, 'Drawing', 'revision')); await act(async () => select(host, 'Response policy', 'policy'));
    await act(async () => select(host, 'Workflow', 'one')); await act(async () => input(host, 'Configuration name', 'Day desk'));
    await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Save new configuration')!.click());
    expect([...host.querySelectorAll('button')].find(button => button.textContent === 'More configurations')?.disabled).toBe(true);
    await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Retry configuration save')!.click());
    const calls = jest.mocked(api.saveConfiguration).mock.calls; expect(calls).toHaveLength(2); expect(calls[1][1]).toEqual(calls[0][1]);
  } finally { await act(async () => root.unmount()); }
});
it('does not write when permission is revoked during the fresh camera check', async () => {
  let finish!: (value: Awaited<ReturnType<typeof policy.listPolicyCameras>>) => void;
  jest.mocked(policy.listPolicyCameras).mockResolvedValueOnce({ data: { items: [camera], nextCursor: null }, runtimeAvailable: false })
    .mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const host = document.createElement('div'); const root = createRoot(host);
  try {
    await act(async () => root.render(<SupervisionWorkspace />)); await act(async () => select(host, 'Camera', 'camera'));
    await act(async () => select(host, 'Drawing', 'revision')); await act(async () => select(host, 'Response policy', 'policy'));
    await act(async () => select(host, 'Workflow', 'one')); await act(async () => input(host, 'Configuration name', 'Day desk'));
    await act(async () => { [...host.querySelectorAll('button')].find(button => button.textContent === 'Save new configuration')!.click(); });
    granted = false; await act(async () => root.render(<SupervisionWorkspace />));
    await act(async () => finish({ data: { items: [camera], nextCursor: null }, runtimeAvailable: false }));
    expect(api.saveConfiguration).not.toHaveBeenCalled(); expect(host.textContent).not.toContain('Day desk');
  } finally { await act(async () => root.unmount()); }
});
it('discards a late catalog after access is revoked', async () => {
  let finish!: (value: Awaited<ReturnType<typeof policy.readPolicyCatalog>>) => void;
  jest.mocked(policy.readPolicyCatalog).mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const host = document.createElement('div'); const root = createRoot(host);
  try {
    await act(async () => root.render(<SupervisionWorkspace />));
    await act(async () => select(host, 'Camera', 'camera'));
    granted = false; await act(async () => root.render(<SupervisionWorkspace />));
    await act(async () => finish({ data: { camera, drawings: [drawing] }, runtimeAvailable: false } as never));
    expect(host.textContent).toContain('unavailable'); expect(host.textContent).not.toContain('Entrance drawing'); expect(api.saveConfiguration).not.toHaveBeenCalled();
  } finally { await act(async () => root.unmount()); }
});
it('makes no owner request without the required permissions', async () => {
  granted = false; const host = document.createElement('div'); const root = createRoot(host);
  try { await act(async () => root.render(<SupervisionWorkspace />)); expect(api.listConfigurations).not.toHaveBeenCalled(); expect(policy.listPolicyCameras).not.toHaveBeenCalled(); }
  finally { await act(async () => root.unmount()); }
});


it.each(['responsePolicyV1', 'responsePolicyV2'])('loads an authorized later %s policy page and rechecks that exact policy before saving and reopening', async version => {
  const later = version === 'responsePolicyV2' ? { ...customPolicy, policyId: 'later' } : { policyId:'later',tenantId:'tenant',location:{kind:'drawing',id:'drawing',revision:'revision',siteId:'site'} };
  const foreign = {...later,policyId:'foreign',tenantId:'another-tenant'};
  jest.mocked(policy.listPolicies).mockImplementation(async (_scope,_signal,cursor) => ({data: cursor ? {policies:[later,foreign],nextCursor:''} : {policies:[],nextCursor:'next page'},runtimeAvailable:false} as never));
  jest.mocked(policy.readPolicy).mockResolvedValue({data:later,runtimeAvailable:false} as never);
  let saved: any;
  jest.mocked(api.saveConfiguration).mockImplementation(async (_scope,body) => {
    saved={configuration:body.configuration,revision:1,state:'draft',cameras:[{registryId:'camera',geometry:'observed_active_at_snapshot',observedAt:'2026-01-01T00:00:00.000Z'}],references:{policy:'unverified',workflow:'unverified'},activation:'unverified',runtimeAvailable:false};
    jest.mocked(api.listConfigurations).mockResolvedValue({items:[saved],nextCursor:null,runtimeAvailable:false}); return saved;
  });
  const host=document.createElement('div'), root=createRoot(host);
  try {
    await act(async()=>root.render(<SupervisionWorkspace />));
    await act(async()=>select(host,'Camera','camera')); await act(async()=>select(host,'Drawing','revision'));
    await act(async()=>[...host.querySelectorAll('button')].find(button=>button.textContent==='More response policies')!.click());
    expect(policy.listPolicies).toHaveBeenCalledWith('tenant:actor',expect.any(AbortSignal),'next page');
    expect(host.querySelector('option[value="foreign"]')).toBeNull();
    await act(async()=>select(host,'Response policy','later')); await act(async()=>select(host,'Workflow','one')); await act(async()=>input(host,'Configuration name','Desk'));
    await act(async()=>[...host.querySelectorAll('button')].find(button=>button.textContent==='Save new configuration')!.click());
    expect(policy.readPolicy).toHaveBeenCalledWith('tenant:actor','later',undefined,expect.any(AbortSignal));
    expect(api.saveConfiguration).toHaveBeenCalledWith('tenant:actor',expect.objectContaining({configuration:expect.objectContaining({policyId:'later'})}),expect.any(AbortSignal));
    await act(async()=>[...host.querySelectorAll('button')].find(button=>button.textContent==='Open')!.click());
    await act(async()=>[...host.querySelectorAll('button')].find(button=>button.textContent==='More response policies')!.click());
    const selector=[...host.querySelectorAll('label')].find(item=>item.textContent?.startsWith('Response policy'))!.querySelector('select')!;
    expect(selector.value).toBe('later'); expect(saved.configuration.policyId).toBe('later');
  } finally { await act(async()=>root.unmount()); }
});

it.each(['foreign-camera', 'stale-drawing'])('rejects a changed V2 %s binding before saving a configuration', async change => {
  jest.mocked(policy.listPolicies).mockResolvedValue({ data: { policies: [customPolicy], nextCursor: '' }, runtimeAvailable: false });
  const changed: ResponsePolicyV2 = change === 'foreign-camera'
    ? { ...customPolicy, selectors: [{ ...customPolicy.selectors[0], registryIds: ['foreign'] }] }
    : { ...customPolicy, location: { ...customPolicy.location, revision: 'stale' } };
  jest.mocked(policy.readPolicy).mockResolvedValue({ data: changed, runtimeAvailable: false });
  const host = document.createElement('div'), root = createRoot(host);
  try {
    await act(async () => root.render(<SupervisionWorkspace />));
    await act(async () => select(host, 'Camera', 'camera')); await act(async () => select(host, 'Drawing', 'revision'));
    await act(async () => select(host, 'Response policy', 'policy')); await act(async () => select(host, 'Workflow', 'one')); await act(async () => input(host, 'Configuration name', 'Desk'));
    await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Save new configuration')!.click());
    expect(api.saveConfiguration).not.toHaveBeenCalled(); expect(host.textContent).toContain('Data unavailable');
  } finally { await act(async () => root.unmount()); }
});


it('refuses a current policy read with a different identity before writing', async () => {
  jest.mocked(policy.readPolicy).mockResolvedValue({data:{policyId:'foreign',tenantId:'tenant',location:{kind:'drawing',id:'drawing',revision:'revision',siteId:'site'}},runtimeAvailable:false} as never);
  const host=document.createElement('div'), root=createRoot(host);
  try {
    await act(async()=>root.render(<SupervisionWorkspace />));
    await act(async()=>select(host,'Camera','camera')); await act(async()=>select(host,'Drawing','revision'));
    await act(async()=>select(host,'Response policy','policy')); await act(async()=>select(host,'Workflow','one')); await act(async()=>input(host,'Configuration name','Desk'));
    await act(async()=>[...host.querySelectorAll('button')].find(button=>button.textContent==='Save new configuration')!.click());
    expect(api.saveConfiguration).not.toHaveBeenCalled();
  } finally { await act(async()=>root.unmount()); }
});

it('conceals a late policy page when access is revoked', async () => {
  let finish!: (value: Awaited<ReturnType<typeof policy.listPolicies>>) => void;
  jest.mocked(policy.listPolicies).mockImplementation((_scope,_signal,cursor) => cursor ? new Promise(resolve=>{finish=resolve;}) : Promise.resolve({data:{policies:[],nextCursor:'next'},runtimeAvailable:false} as never));
  const host=document.createElement('div'), root=createRoot(host);
  try {
    await act(async()=>root.render(<SupervisionWorkspace />));
    await act(async()=>[...host.querySelectorAll('button')].find(button=>button.textContent==='More response policies')!.click());
    granted=false; await act(async()=>root.render(<SupervisionWorkspace />));
    await act(async()=>finish({data:{policies:[{policyId:'late',tenantId:'tenant'}],nextCursor:''},runtimeAvailable:false} as never));
    expect(host.textContent).toContain('unavailable'); expect(host.querySelector('option[value="late"]')).toBeNull();
  } finally { await act(async()=>root.unmount()); }
});

it('does not load a supervision workspace while all-sites authority is unresolved', async () => {
  mockSiteId = 'all'; mockSiteReady = false;
  const host = document.createElement('div'); const root = createRoot(host);
  try {
    await act(async () => root.render(<SupervisionWorkspace />));
    expect(api.listConfigurations).not.toHaveBeenCalled(); expect(policy.listPolicyCameras).not.toHaveBeenCalled();
    mockSiteReady = true; await act(async () => root.render(<SupervisionWorkspace />));
    expect(api.listConfigurations).toHaveBeenCalled();
    expect(policy.listPolicyCameras).toHaveBeenLastCalledWith('tenant:actor', null, expect.any(AbortSignal), 'all');
    mockSiteReady = false; await act(async () => root.render(<SupervisionWorkspace />));
    expect(host.textContent).not.toContain('Scoped live view');
  } finally { await act(async () => root.unmount()); }
});

it('uses the selected site on page one and drops the previous site cursor and response', async () => {
  type CameraPage = Awaited<ReturnType<typeof policy.listPolicyCameras>>;
  let finish!: (value: CameraPage) => void;
  let oldSignal: AbortSignal | undefined;
  const page = (siteId: string, name: string, nextCursor: string | null): CameraPage => ({ data: {
    items: [{ registryId: camera.registryId, siteId, name }], nextCursor,
  }, runtimeAvailable: false });
  jest.mocked(policy.listPolicyCameras).mockImplementation(async (_scope, cursor, signal, siteId) => {
    if (siteId === 'site-b') return page('site-b', 'Current entrance', null);
    if (!cursor) return page('site', 'Old entrance', 'old-site-cursor');
    oldSignal = signal;
    return new Promise(resolve => { finish = resolve; });
  });
  const host = document.createElement('div'); const root = createRoot(host);
  try {
    await act(async () => root.render(<SupervisionWorkspace />));
    expect(policy.listPolicyCameras).toHaveBeenLastCalledWith('tenant:actor', null, expect.any(AbortSignal), 'site');
    await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === 'More cameras')!.click());
    expect(policy.listPolicyCameras).toHaveBeenLastCalledWith('tenant:actor', 'old-site-cursor', expect.any(AbortSignal), 'site');
    mockSiteId = 'site-b';
    await act(async () => root.render(<SupervisionWorkspace />));
    expect(oldSignal?.aborted).toBe(true);
    expect(policy.listPolicyCameras).toHaveBeenLastCalledWith('tenant:actor', null, expect.any(AbortSignal), 'site-b');
    await act(async () => finish(page('site', 'Late entrance', null)));
    expect(host.textContent).toContain('Current entrance');
    expect(host.textContent).not.toContain('Late entrance');
  } finally { await act(async () => root.unmount()); }
});
