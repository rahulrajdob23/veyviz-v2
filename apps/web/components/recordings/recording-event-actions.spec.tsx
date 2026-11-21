/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { RecordingEventActions } from './recording-event-actions';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
const mockTriage = jest.fn();
let mockCanWrite = true;
let mockDetail = { id: 'incident-a', tenantId: 'tenant-a', cameraId: 'camera-a', siteId: 'site-a', triageStatus: 'new', sourceEvents: [{ id: 'event-a' }] };
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: () => ({ access: {}, loading: false, error: null }) }));
jest.mock('@/lib/access-control', () => ({ hasAccess: () => mockCanWrite }));
jest.mock('@/components/alerts/workspace/use-alerts-workspace', () => ({ useAlertsWorkspace: () => ({
  rows: [{ id: 'event-a', tenantId: 'tenant-a', cameraId: 'camera-a', triageStatus: 'new' }], detail: mockDetail,
  loading: false, previousFilters: false, error: null, detailLoading: false, detailError: null, forbidden: false,
  mutation: null, mutationError: null, triage: mockTriage,
}) }));

it('requires a matched authorized event and incident before offering owner actions', async () => {
  const host = document.createElement('div'); const root = createRoot(host);
  const render = () => <RecordingEventActions eventId="event-a" incidentId="incident-a" cameraId="camera-a" siteId="site-a" locale="en" onClose={() => undefined} />;
  try {
    await act(async () => root.render(render()));
    await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Acknowledge')!.click());
    expect(mockTriage).toHaveBeenCalledWith(expect.objectContaining({ id: 'event-a', incidentId: 'incident-a' }), 'acknowledged');
    mockTriage.mockClear(); mockCanWrite = false;
    await act(async () => root.render(render()));
    expect(host.textContent).not.toContain('Acknowledge');
    mockCanWrite = true; mockDetail = { ...mockDetail, cameraId: 'other-camera' };
    await act(async () => root.render(render()));
    expect(host.textContent).toContain('could not be confirmed'); expect(host.textContent).not.toContain('Resolve');
    expect(mockTriage).not.toHaveBeenCalled();
  } finally { await act(async () => root.unmount()); mockCanWrite = true; mockDetail = { ...mockDetail, cameraId: 'camera-a' }; }
});

it('keeps acknowledgement separate and withholds resolution until the ticket authority is available', async () => {
  const host = document.createElement('div'); const root = createRoot(host);
  const render = (resolutionUnavailable = false) => <RecordingEventActions eventId="event-a" incidentId="incident-a" cameraId="camera-a" siteId="site-a" locale="en" resolutionUnavailable={resolutionUnavailable} onClose={() => undefined} />;
  try {
    await act(async () => root.render(render(true)));
    expect(host.textContent).toContain('Ticket actions are unavailable');
    expect(host.textContent).not.toContain('Resolve');
    expect(host.textContent).not.toContain('Claim');
    await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Acknowledge')!.click());
    expect(mockTriage.mock.calls.map(([, status]) => status)).toEqual(['acknowledged']);
    await act(async () => root.render(render()));
    await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Resolve')!.click());
    expect(mockTriage.mock.calls.map(([, status]) => status)).toEqual(['acknowledged', 'resolved']);
  } finally { await act(async () => root.unmount()); mockTriage.mockClear(); }
});
