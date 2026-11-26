/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { StaffGroupsPanel, StaffGroupsRequestError, type StaffGroupsPanelProps } from './staff-groups-panel';
import type { StaffGroupRecord } from '@veyviz/contracts/dist/staff-group-v1';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
jest.mock('next-intl', () => ({ useLocale: () => mockLocale }));
jest.mock('@/components/ui/sheet', () => ({
  Sheet: ({ open, children }: { open: boolean; children: React.ReactNode }) => open ? children : null,
  SheetContent: ({ children, onKeyDown, onCloseAutoFocus }: {
    children: React.ReactNode;
    onKeyDown?: React.KeyboardEventHandler<HTMLDivElement>;
    onCloseAutoFocus?: (event: Event) => void;
  }) => {
    mockCloseAutoFocus = onCloseAutoFocus;
    return <div onKeyDown={onKeyDown}>{children}</div>;
  },
  SheetTitle: 'h2', SheetDescription: 'p',
}));

let mockLocale = 'en';
let mockCloseAutoFocus: ((event: Event) => void) | undefined;
let host: HTMLElement;
let root: ReturnType<typeof createRoot>;
const record: StaffGroupRecord = {
  tenantId: 'tenant-a', groupId: 'group-a', rev: 2, name: 'Reception group', archived: false,
  siteIds: [], areaIds: [], memberPrincipalIds: ['staff-a'], leadPrincipalId: 'staff-a',
  escalationPolicy: { onUnattended: 'auto_assign_lead', maxAutoReassignAttempts: 2 },
};
const checked = {
  tenantId: 'tenant-a', authorityKey: 'session-a',
  scope: { groupId: 'group-a', siteId: 'site-a', areaId: 'area-a', registryId: 'camera-a', workflowId: 'workflow-a',
    policyRevision: 'policy-a', requiredRoleIds: ['role-a'] },
  result: { available: true as const, groupId: 'group-a', groupName: 'Reception group', rev: 2, leadPrincipalId: 'staff-a',
    escalationPolicy: record.escalationPolicy, members: [{ principalId: 'staff-a', label: 'Owner internal label', enabled: true,
      onDuty: true, isLead: true, cameraAuthorized: false, hasRequiredTaskRoles: true }] },
};

const owner = () => ({
  list: jest.fn<ReturnType<StaffGroupsPanelProps['list']>, Parameters<StaffGroupsPanelProps['list']>>().mockResolvedValue({ groups: [record] }),
  read: jest.fn<ReturnType<StaffGroupsPanelProps['read']>, Parameters<StaffGroupsPanelProps['read']>>(),
  upsert: jest.fn<ReturnType<StaffGroupsPanelProps['upsert']>, Parameters<StaffGroupsPanelProps['upsert']>>(),
  archive: jest.fn<ReturnType<StaffGroupsPanelProps['archive']>, Parameters<StaffGroupsPanelProps['archive']>>(),
});

async function render(adapters: ReturnType<typeof owner>, overrides: Partial<StaffGroupsPanelProps> = {}) {
  await act(async () => root.render(<StaffGroupsPanel tenantId="tenant-a" authorityKey="session-a" canRead canWrite
    users={[{ id: 'staff-a', label: 'Reception staff', roleLabels: ['Duty lead'] }]}
    sites={[{ id: 'site-a', label: 'Main site' }]} areas={[{ id: 'area-a', siteId: 'site-a', label: 'Main door' }]}
    cameras={[{ id: 'camera-a', siteId: 'site-a', areaId: 'area-a', label: 'Reception camera' }]}
    {...adapters} {...overrides} />));
}

function button(label: string) {
  const match = [...host.querySelectorAll('button')].find(element => element.textContent?.trim() === label);
  if (!match) throw new Error(`Missing button ${label}`);
  return match;
}

async function click(label: string) { await act(async () => button(label).click()); }

async function selectSite() {
  const select = host.querySelector('section select');
  if (!(select instanceof HTMLSelectElement)) throw new Error('Missing staff group site selector');
  await act(async () => { select.value = 'site-a'; select.dispatchEvent(new Event('change', { bubbles: true })); });
}

async function submit() {
  await act(async () => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
}

beforeEach(() => {
  mockLocale = 'en';
  mockCloseAutoFocus = undefined;
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  let sequence = 0;
  Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true,
    value: () => `00000000-0000-4000-8000-${String(++sequence).padStart(12, '0')}` });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it('keeps Arabic read-only access separate from mutation and makes no call without read permission', async () => {
  mockLocale = 'ar';
  const adapters = owner();
  await render(adapters, { canRead: false });
  expect(adapters.list).not.toHaveBeenCalled();
  expect(host.textContent).toContain('الوصول إلى مجموعات الموظفين غير متاح.');
  await render(adapters, { canWrite: false });
  expect(host.querySelector('section')?.dir).toBe('rtl');
  expect(host.textContent).toContain('Reception group');
  expect(host.textContent).not.toContain('إنشاء مجموعة موظفين');
  expect(host.textContent).not.toContain('أرشفة Reception group');
});

it('reads back a conflict and requires a fresh explicit save of the current revision', async () => {
  const adapters = owner();
  const newer = { ...record, name: 'Updated by owner', rev: 3 };
  adapters.upsert.mockRejectedValueOnce(new StaffGroupsRequestError(409)).mockResolvedValueOnce({ ...newer, rev: 4 });
  adapters.read.mockResolvedValueOnce(newer);
  await render(adapters);
  await click('Edit Reception group');
  await submit();
  expect(adapters.upsert).toHaveBeenCalledTimes(1);
  expect(adapters.upsert.mock.calls[0][0]).toMatchObject({ groupId: record.groupId, expectedRev: 2 });
  expect(adapters.read).toHaveBeenCalledWith({ groupId: record.groupId }, expect.any(AbortSignal));
  expect(host.querySelector('form input') as HTMLInputElement).toHaveProperty('value', 'Updated by owner');
  expect(host.textContent).toContain('Review the latest details before trying again.');
  await submit();
  expect(adapters.upsert.mock.calls[1][0]).toMatchObject({ groupId: record.groupId, expectedRev: 3 });
  expect(adapters.upsert.mock.calls[1][0].commandId).not.toBe(adapters.upsert.mock.calls[0][0].commandId);
  expect(host.textContent).toContain('Staff group saved.');
});

it('saves a new staff group with an explicit lead and initial revision', async () => {
  const adapters = owner();
  adapters.upsert.mockResolvedValueOnce({ ...record, groupId: 'group-new', name: 'New response team', rev: 1 });
  await render(adapters);
  await click('Create staff group');
  const input = host.querySelector('form input')! as HTMLInputElement;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setValue.call(input, 'New response team');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const members = [...host.querySelectorAll('fieldset')].find(fieldset => fieldset.querySelector('legend')?.textContent === 'Members' && fieldset.querySelector('input[type="checkbox"]'))!;
  const member = members.querySelector('input[type="checkbox"]') as HTMLInputElement;
  await act(async () => member.click());
  const lead = [...host.querySelectorAll<HTMLSelectElement>('form select')]
    .find(select => [...select.options].some(option => option.value === 'staff-a'))!;
  await act(async () => { lead.value = 'staff-a'; lead.dispatchEvent(new Event('change', { bubbles: true })); });
  await submit();
  expect(adapters.upsert.mock.calls[0][0]).toMatchObject({ name: 'New response team', expectedRev: 0,
    memberPrincipalIds: ['staff-a'], leadPrincipalId: 'staff-a', commandId: expect.any(String) });
  expect(adapters.upsert.mock.calls[0][0].groupId).toBeUndefined();
  expect(host.textContent).toContain('New response team');
});

it('keeps one pending archive command and reuses its ID on an uncertain retry', async () => {
  const adapters = owner();
  let fail!: (error: Error) => void;
  adapters.archive.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
  adapters.archive.mockResolvedValueOnce({ ...record, archived: true, rev: 3 });
  await render(adapters);
  await click('Archive Reception group');
  await click('Confirm archive');
  expect(button('Confirm archive').disabled).toBe(true);
  await click('Confirm archive');
  expect(adapters.archive).toHaveBeenCalledTimes(1);
  await act(async () => fail(new Error('lost reply')));
  await click('Confirm archive');
  expect(adapters.archive.mock.calls[1][0]).toEqual(adapters.archive.mock.calls[0][0]);
  expect(adapters.archive.mock.calls[0][0]).toMatchObject({ groupId: record.groupId, expectedRev: 2 });
  expect(host.textContent).not.toContain('Reception group');
  expect(host.textContent).toContain('Staff group archived.');
});

it('discards a prior actor response and clears saved details after a scoped denial', async () => {
  const previous = owner();
  let finish!: (result: { groups: StaffGroupRecord[] }) => void;
  previous.list.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await render(previous);
  const current = owner();
  current.list.mockResolvedValueOnce({ groups: [{ ...record, name: 'Current group' }] });
  current.upsert.mockRejectedValueOnce(new StaffGroupsRequestError(403));
  await render(current, { authorityKey: 'session-b' });
  expect(previous.list.mock.calls[0][1].aborted).toBe(true);
  await act(async () => finish({ groups: [{ ...record, name: 'Prior actor group' }] }));
  expect(host.textContent).not.toContain('Prior actor group');
  await click('Edit Current group');
  await submit();
  expect(host.textContent).toContain('Staff groups access is unavailable.');
  expect(host.textContent).not.toContain('Current group');
  expect(host.querySelector('form')).toBeNull();
});

it('displays configured scope and duty hours with unavailable readiness when no owner check is supplied', async () => {
  const adapters = owner();
  adapters.list.mockResolvedValue({ groups: [{ ...record, siteIds: ['site-a'], areaIds: ['area-a'],
    dutySchedule: { timezone: 'Asia/Kolkata', windows: [{ days: [1, 2], start: '20:00', end: '04:00' }] } }] });
  await render(adapters);
  const card = host.querySelector('section li')!;
  for (const label of ['Revision 2', 'Main site', 'Main door', 'Lead', 'Reception staff', 'Asia/Kolkata', 'Mon, Tue 20:00–04:00', 'Readiness unavailable']) {
    expect(card.textContent).toContain(label);
  }
  expect(card.textContent).not.toContain('Quick Fix');
});

it('opens the existing revision editor from a checked blocker without writing any change', async () => {
  const adapters = owner();
  await render(adapters, { readiness: [checked] });
  expect(host.querySelector('section li')?.textContent).toContain('Readiness unavailable');
  await selectSite();
  expect(host.textContent).toContain('Checked camera Reception camera');
  expect(host.textContent).toContain('Ineligible for checked scope');
  expect(host.textContent).toContain('Camera access required');
  expect(host.textContent).not.toContain('Owner internal label');
  expect(button('Review camera access').getAttribute('aria-label')).toBe('Review camera access Reception staff (Reception group)');
  await click('Review camera access');
  expect(host.querySelector('form input')).toHaveProperty('value', record.name);
  expect(adapters.upsert).not.toHaveBeenCalled();
  expect(adapters.archive).not.toHaveBeenCalled();
});

it('conceals mismatched readiness and keeps an exact Arabic check read-only', async () => {
  mockLocale = 'ar';
  const adapters = owner();
  await render(adapters, { canWrite: false, readiness: [
    { ...checked, tenantId: 'tenant-other' }, { ...checked, authorityKey: 'prior-session' },
    { ...checked, result: { ...checked.result, rev: 1 } },
    { ...checked, scope: { ...checked.scope, siteId: 'site-other' } },
    { ...checked, scope: { ...checked.scope, registryId: 'camera-other' } },
  ] });
  await selectSite();
  expect(host.querySelector('section')?.dir).toBe('rtl');
  expect(host.textContent).toContain('الجاهزية غير متاحة');
  expect(host.textContent).not.toContain('غير مؤهل للنطاق المفحوص');
  await render(adapters, { canWrite: false, readiness: [checked] });
  expect(host.textContent).toContain('غير مؤهل للنطاق المفحوص');
  expect(host.textContent).toContain('يلزم الوصول إلى الكاميرا');
  expect(host.textContent).not.toContain('مراجعة الوصول إلى الكاميرا');
});

it('renders the live Ticketing cards from IAM identities and never fills missing readiness with preview data', async () => {
  const adapters = owner();
  adapters.list.mockResolvedValue({ groups: [{ ...record, siteIds: ['site-a'], areaIds: ['area-a'],
    memberPrincipalIds: ['staff-a', 'unknown-staff'] }] });
  await render(adapters, { ticketingPane: true });
  expect(button('Create Group')).toBeDefined();
  const card = host.querySelector('section ul > li');
  expect(card?.classList.contains('rounded-2xl')).toBe(true);
  expect(card?.querySelector('h3')?.textContent).toBe('Reception group');
  expect(card?.textContent).toContain('Main site · Areas: Main door');
  expect([...card!.querySelectorAll('ol > li span[aria-hidden="true"]')].map(row => row.textContent)).toEqual(['1', '2']);
  expect(card?.textContent).toContain('Reception staff');
  expect(card?.textContent).toContain('Duty lead');
  expect(card?.textContent).toContain('Staff name unavailable');
  expect(card?.textContent).toContain('Readiness unavailable');
  expect(card?.textContent).not.toContain('unknown-staff');
  expect(card?.textContent).not.toContain('Quick Fix');
  await click('Create Group');
  expect(host.querySelector('form')).not.toBeNull();
  expect(adapters.upsert).not.toHaveBeenCalled();
});

it('dismisses the staff group editor on Escape and restores the opening button without saving', async () => {
  const adapters = owner();
  await render(adapters, { ticketingPane: true });
  const trigger = button('Create Group');
  trigger.focus();
  await click('Create Group');
  const name = host.querySelector<HTMLInputElement>('form input')!;
  name.focus();
  expect(document.activeElement).toBe(name);
  await act(async () => name.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
  expect(host.querySelector('form')).toBeNull();
  const close = new Event('focus', { cancelable: true });
  mockCloseAutoFocus?.(close);
  expect(close.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(trigger);
  expect(adapters.upsert).not.toHaveBeenCalled();
});

it('keeps the editor open on Enter and while a save is pending', async () => {
  const adapters = owner();
  let finishSave!: (saved: StaffGroupRecord) => void;
  adapters.upsert.mockReturnValueOnce(new Promise(resolve => { finishSave = resolve; }));
  await render(adapters);
  await click('Edit Reception group');
  const name = host.querySelector<HTMLInputElement>('form input')!;
  await act(async () => name.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(host.querySelector('form')).not.toBeNull();
  await submit();
  expect(adapters.upsert).toHaveBeenCalledTimes(1);
  await act(async () => name.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
  expect(host.querySelector('form')).not.toBeNull();
  await act(async () => finishSave({ ...record, rev: 3 }));
  expect(host.querySelector('form')).toBeNull();
});

it('shows Ticketing Quick Fix only when a verified duty issue is actionable for the current writer', async () => {
  const adapters = owner();
  const dutyCheck = { ...checked, result: { ...checked.result, members: checked.result.members.map(member =>
    ({ ...member, cameraAuthorized: true, onDuty: false })) } };
  await render(adapters, { ticketingPane: true, readiness: [checked] });
  await selectSite();
  expect(host.textContent).toContain('Camera access required');
  expect(host.textContent).toContain('Delivery reachability unavailable');
  expect(host.textContent).not.toContain('Quick Fix');
  await render(adapters, { ticketingPane: true, readiness: [dutyCheck] });
  expect(host.textContent).toContain('Outside duty hours');
  await click('Quick Fix');
  expect(host.querySelector('form input')).toHaveProperty('value', record.name);
  expect(adapters.upsert).not.toHaveBeenCalled();
  await render(adapters, { ticketingPane: true, canWrite: false, readiness: [dutyCheck] });
  await selectSite();
  expect(host.textContent).toContain('Outside duty hours');
  expect(host.textContent).not.toContain('Quick Fix');
  expect(host.textContent).not.toContain('Create Group');
});
