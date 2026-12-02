import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { randomUUID } from 'expo-crypto';
import { TicketActions } from '../../../src/redesign-v2/alerts/components/TicketActions';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { changeAppLanguage } from '../../../src/redesign-v2/i18n/instance';

jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'command-1') }));

type Props = React.ComponentProps<typeof TicketActions>;
type Read = NonNullable<Props['read']>;
type Ticket = Extract<Read['result'], { available: true }>;
const scope = { tenantId: 'tenant', principalId: 'responder', sessionId: 'session', siteId: 'site', registryId: 'camera', incidentId: 'incident' };
const context = { ...scope, eventId: 'event', cycleId: 'cycle' };
const first: Read = { scope, result: {
  available: true, tenantId: scope.tenantId, siteId: scope.siteId, registryId: scope.registryId,
  incidentId: scope.incidentId, eventId: context.eventId,
  task: { cycleId: context.cycleId, eventVersion: 4, state: 'unclaimed', severity: 'high', assigneeId: null,
    assignedGroupId: 'group', staffGroupRevision: 2, workflowId: 'workflow', policyRevision: 'revision', verificationRequired: false },
  actions: [{ action: 'claim', evidenceRefs: {} }],
} };
const base = first.result as Ticket;
const updated = (patch: Partial<Ticket['task']> = {}, actions: Ticket['actions'] = []): Read => ({ scope, result: {
  ...base, task: { ...base.task, eventVersion: 5, state: 'assigned', assigneeId: 'owner', ...patch }, actions,
} });

function setup(overrides: Partial<Props> = {}) {
  const props: Props = { scope, read: first, online: true, submit: jest.fn(), refresh: jest.fn(), ...overrides };
  const view = () => <ThemeProvider scheme="light"><TicketActions {...props} /></ThemeProvider>;
  const ui = render(view());
  return { ...ui, update(next: Partial<Props>) { Object.assign(props, next); ui.rerender(view()); } };
}

it('binds one online claim to the owner version and waits for scoped readback', async () => {
  const submit = jest.fn().mockResolvedValue('accepted');
  let confirm!: (read: Read) => void;
  const refresh = jest.fn(() => new Promise<Read>(resolve => { confirm = resolve; }));
  const ui = setup({ submit, refresh });
  const claim = ui.getByRole('button', { name: 'Claim ticket' });
  fireEvent.press(claim);
  fireEvent.press(claim);
  expect(submit).toHaveBeenCalledTimes(1);
  expect(submit).toHaveBeenCalledWith(context, { action: 'claim', eventId: 'event', cycleId: 'cycle', expectedVersion: 4, commandId: 'command-1' }, expect.anything());
  await waitFor(() => expect(refresh).toHaveBeenCalledWith(context, expect.anything()));
  expect(ui.getByText('Unclaimed')).toBeTruthy();
  expect(ui.getByText('High priority')).toBeTruthy();
  expect(ui.getByText('Waiting for confirmation from the ticket owner.')).toBeTruthy();
  await act(async () => { confirm(updated()); });
  expect(ui.getByText('Assigned')).toBeTruthy();
  expect(ui.queryByRole('button', { name: 'Claim ticket' })).toBeNull();
});

it('releases a ticket without a note or a rejected evidenceRefs field', async () => {
  const submit = jest.fn().mockResolvedValue('accepted');
  const read = updated({ assigneeId: scope.principalId }, [{ action: 'release', evidenceRefs: {} }]);
  const refresh = jest.fn().mockResolvedValue(updated({ eventVersion: 6, state: 'unclaimed', assigneeId: null }));
  const ui = setup({ read, submit, refresh });
  fireEvent.press(ui.getByRole('button', { name: 'Release ticket' }));
  fireEvent.press(ui.getByRole('button', { name: 'Release ticket' }));
  await ui.findByText('Unclaimed');
  expect(submit).toHaveBeenCalledWith(context, { action: 'release', eventId: 'event', cycleId: 'cycle', expectedVersion: 5,
    commandId: 'command-1' }, expect.anything());
});

it('refreshes a conflict without resubmitting, then shows the newer same-ticket owner status', async () => {
  const submit = jest.fn().mockResolvedValue('conflict');
  const refresh = jest.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(updated());
  const ui = setup({ submit, refresh });
  fireEvent.press(ui.getByRole('button', { name: 'Claim ticket' }));
  await ui.findByText('This ticket changed. Refresh before taking another action.');
  fireEvent.press(ui.getByRole('button', { name: 'Refresh ticket' }));
  await ui.findByText('This ticket changed. Review the current status.');
  expect(ui.getByText('Assigned')).toBeTruthy();
  expect(submit).toHaveBeenCalledTimes(1);
  expect(refresh).toHaveBeenCalledTimes(2);
});

it('conceals refreshed state from an unrelated ticket cycle', async () => {
  const ui = setup({ submit: jest.fn().mockResolvedValue('conflict'), refresh: jest.fn().mockResolvedValue(updated({ cycleId: 'foreign-cycle' })) });
  fireEvent.press(ui.getByRole('button', { name: 'Claim ticket' }));
  await ui.findByText('Ticket actions are unavailable for your current access.');
  expect(ui.queryByText('Assigned')).toBeNull();
  expect(ui.queryByRole('button', { name: 'Claim ticket' })).toBeNull();
});

it('ignores a late in-flight result after same-account reauthentication', async () => {
  let finish!: (result: 'conflict') => void;
  const submit = jest.fn(() => new Promise<'conflict'>(resolve => { finish = resolve; }));
  const refresh = jest.fn();
  const ui = setup({ submit, refresh });
  fireEvent.press(ui.getByRole('button', { name: 'Claim ticket' }));
  ui.update({ scope: { ...scope, sessionId: 'new-session' } });
  expect(ui.queryByText('Unclaimed')).toBeNull();
  await act(async () => { finish('conflict'); });
  expect(refresh).not.toHaveBeenCalled();
  expect(ui.queryByText('This ticket changed. Review the current status.')).toBeNull();
});

it('shows matching queued and syncing commands without submitting or generating a command offline', () => {
  const submit = jest.fn();
  const ui = setup({ online: false, submit });
  jest.mocked(randomUUID).mockClear();
  fireEvent.press(ui.getByRole('button', { name: 'Claim ticket' }));
  expect(ui.getByText('Reconnect to act on this ticket.')).toBeTruthy();
  const command = { action: 'claim' as const, eventId: 'event', cycleId: 'cycle', expectedVersion: 4, commandId: 'stored-command' };
  ui.update({ pending: { scope: context, command, state: 'queued' } });
  expect(ui.getByText('Action queued. Ownership has not changed yet.')).toBeTruthy();
  ui.update({ online: true, pending: { scope: context, command, state: 'syncing' } });
  fireEvent.press(ui.getByRole('button', { name: 'Claim ticket' }));
  expect(ui.getByText('Waiting for confirmation from the ticket owner.')).toBeTruthy();
  ui.update({ online: false, pending: { scope: { ...context, sessionId: 'foreign-session' }, command, state: 'queued' } });
  expect(ui.queryByText('Action queued. Ownership has not changed yet.')).toBeNull();
  expect(submit).not.toHaveBeenCalled();
  expect(randomUUID).not.toHaveBeenCalled();
});

it('uses only owner-offered actions and requires a note and a code for resolution', async () => {
  const submit = jest.fn().mockResolvedValue('queued');
  const refresh = jest.fn();
  const ui = setup({ submit, refresh, read: updated({ state: 'attended' }, [
    { action: 'resolve', evidenceRefs: { snapshotObjectId: 'scoped-evidence' } },
  ]) });
  expect(ui.queryByRole('button', { name: 'Claim ticket' })).toBeNull();
  fireEvent.press(ui.getByRole('button', { name: 'Resolve ticket' }));
  fireEvent.press(ui.getByRole('button', { name: 'Resolve ticket' }));
  expect(submit).not.toHaveBeenCalled();
  fireEvent.changeText(ui.getByLabelText('Action note'), '  Confirmed in person  ');
  fireEvent.press(ui.getByRole('button', { name: 'False alarm' }));
  fireEvent.press(ui.getByRole('button', { name: 'Resolve ticket' }));
  await ui.findByText('Action queued. Ownership has not changed yet.');
  expect(submit).toHaveBeenCalledWith(context, { action: 'resolve', eventId: 'event', cycleId: 'cycle', expectedVersion: 5,
    commandId: 'command-1', note: 'Confirmed in person', reasonCode: 'false_alarm', evidenceRefs: { snapshotObjectId: 'scoped-evidence' } }, expect.anything());
  expect(refresh).not.toHaveBeenCalled();
});

it('uses Arabic ticket copy for a regional Arabic locale', async () => {
  await act(async () => { await changeAppLanguage('ar', 'ar-SA'); });
  const ui = setup({ online: false });
  expect(ui.getByRole('button', { name: 'استلام التذكرة' })).toBeTruthy();
  expect(ui.getByText('أعد الاتصال لاتخاذ إجراء بشأن هذه التذكرة.')).toBeTruthy();
});
