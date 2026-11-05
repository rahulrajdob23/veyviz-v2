/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { StaffFollowUpChoices } from './staff-follow-up-choices';
import { readStaffFollowUpChoices } from './staff-follow-up-client';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
jest.mock('./staff-follow-up-client', () => ({ readStaffFollowUpChoices: jest.fn() }));

it('applies only an available workflow and eligible staff and keeps existing settings when choices fail', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'), root = createRoot(host), change = jest.fn(), availability = jest.fn();
  const policy = { tenantId: 'tenant', followUp: { workflow: 'operations_ledger', taskPolicyRevision: 'old', ownerId: 'old-staff', verificationRequired: true } } as never;
  jest.mocked(readStaffFollowUpChoices).mockResolvedValueOnce({ items: [{ workflowId: 'north', name: 'North', revision: 'r1', attendanceDueMs: 60000, acceptanceDueMs: 1001, cameraIds: ['camera'], principals: [{ id: 'staff', label: 'Staff' }] }], nextCursor: null, principalSearchLimited: false });
  await act(async () => { root.render(<StaffFollowUpChoices scope="scope" policy={policy} canEdit onChange={change} onAvailability={availability} />); await Promise.resolve(); });
  const select = (label: string) => Array.from(host.querySelectorAll('label')).find(item => item.textContent?.includes(label))!.querySelector('select')!;
  await act(async () => { const element = select('Existing task workflow'); element.value = 'north'; element.dispatchEvent(new Event('change', { bubbles: true })); });
  await act(async () => { const element = select('Responsible staff'); element.value = 'staff'; element.dispatchEvent(new Event('change', { bubbles: true })); });
  await act(async () => { const element = Array.from(host.querySelectorAll('label')).find(item => item.textContent?.includes('Acceptance due'))!.querySelector('input')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(element, '1.001'); element.dispatchEvent(new Event('input', { bubbles: true })); });
  await act(async () => Array.from(host.querySelectorAll('button')).find(item => item.textContent === 'Apply staff settings')!.click());
  expect(change).toHaveBeenCalledWith(expect.objectContaining({ workflowId: 'north', taskPolicyRevision: 'r1', ownerId: 'staff', acceptanceDueMs: 1001 }));
  jest.mocked(readStaffFollowUpChoices).mockRejectedValueOnce(new Error('unavailable'));
  await act(async () => { root.render(<StaffFollowUpChoices scope="other" policy={policy} canEdit onChange={change} onAvailability={availability} />); await Promise.resolve(); });
  expect(host.textContent).toContain('Existing settings are preserved');
  expect(host.textContent).toContain('Staff name unavailable'); expect(host.textContent).not.toContain('old-staff');
  expect(change).toHaveBeenCalledTimes(1); expect((policy as {followUp:{ownerId:string}}).followUp.ownerId).toBe('old-staff');
  await act(async () => root.unmount());
});

it('shows only current eligible owner labels when reopening saved staff settings', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'), root = createRoot(host), change = jest.fn();
  const policy = { tenantId: 'tenant', followUp: { workflow: 'operations_ledger', workflowId: 'north', taskPolicyRevision: 'r1', ownerId: 'private-owner', backupId: 'private-backup', verificationRequired: true } } as never;
  jest.mocked(readStaffFollowUpChoices).mockResolvedValueOnce({ items: [{ workflowId: 'north', name: 'North', revision: 'r1', attendanceDueMs: 60000, acceptanceDueMs: 1000, cameraIds: ['camera'], principals: [{ id: 'private-owner', label: 'Owner Name' }, { id: 'private-backup', label: 'Backup Name' }] }], nextCursor: null, principalSearchLimited: false });
  await act(async () => { root.render(<StaffFollowUpChoices scope="scope" policy={policy} canEdit onChange={change} onAvailability={jest.fn()} />); await Promise.resolve(); });
  expect(host.textContent).toContain('responsible staff: Owner Name; backup: Backup Name');
  expect(host.textContent).not.toContain('private-owner'); expect(host.textContent).not.toContain('private-backup'); expect(change).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});
