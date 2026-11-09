/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { IncidentEventHistory } from './incident-event-history';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
let mockScope = 'tenant-a';
const mockFetch = jest.fn();
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => mockScope }));
jest.mock('@/store/alertsStream', () => ({ useAlertsStream: (selector: (value: unknown) => unknown) => selector({ scope: mockScope, connectionRevision: 0 }) }));
jest.mock('@/lib/authenticated-fetch', () => ({ authenticatedFetch: (...args: unknown[]) => mockFetch(...args) }));
jest.mock('@/components/alerts/alert-snapshot-image', () => ({ AlertSnapshotImage: () => null }));
jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

describe('incident task history', () => {
  it('renders one scoped owner fact and does not display the old tenant after switching', async () => {
    mockScope = 'tenant-a'; mockFetch.mockReset().mockResolvedValue({ ok: true, json: async () => ({ sourceEvents: [],
      ledgerFacts: [{ id: 'fact-a', occurredAt: 10, action: 'resolve', actorId: 'operator-a', hasEvidence: true }] }) });
    const host = document.createElement('div'); const root = createRoot(host);
    await act(async () => { root.render(React.createElement(IncidentEventHistory, { incidentId: 'incident-a', detectionCount: 1 })); });
    const details = host.querySelector('details')!;
    await act(async () => { details.open = true; details.dispatchEvent(new Event('toggle')); });
    expect(host.textContent).toContain('Task resolve by operator-a');
    expect(host.textContent).toContain('Evidence recorded');
    expect(host.textContent?.match(/Task resolve by operator-a/g)).toHaveLength(1);
    mockScope = 'tenant-b';
    mockFetch.mockReset().mockResolvedValue({ ok: true, json: async () => ({ sourceEvents: [], ledgerFacts: [] }) });
    await act(async () => { root.render(React.createElement(IncidentEventHistory, { incidentId: 'incident-a', detectionCount: 1 })); });
    expect(host.textContent).not.toContain('operator-a');
    await act(async () => { root.unmount(); });
  });
  it('distinguishes committed acceptance and attendance deadlines without inventing the assignee', async () => {
    mockScope = 'tenant-a'; mockFetch.mockReset().mockResolvedValue({ ok: true, json: async () => ({ sourceEvents: [],
      ledgerFacts: ['acceptance', 'attendance'].map((deadlineKind, index) => ({ id: `deadline-${index}`, occurredAt: index + 1,
        action: 'overdue', deadlineKind, actorId: 'operations-ledger-service', hasEvidence: false })) }) });
    const host = document.createElement('div'); const root = createRoot(host);
    await act(async () => { root.render(React.createElement(IncidentEventHistory, { incidentId: 'incident-a' })); });
    await act(async () => { const details = host.querySelector('details')!; details.open = true; details.dispatchEvent(new Event('toggle')); });
    expect(host.textContent).toContain('taskAcceptanceOverdue by operations-ledger-service');
    expect(host.textContent).toContain('taskAttendanceOverdue by operations-ledger-service');
    expect(host.textContent).not.toContain('assigned by');
    await act(async () => { root.unmount(); });
  });
});
