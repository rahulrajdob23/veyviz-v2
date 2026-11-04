/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { ManualIncidentEntry } from './manual-incident-entry';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
jest.mock('next-intl', () => ({ useLocale: () => 'en' }));
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => 'scope' }));
jest.mock('@/lib/authenticated-fetch', () => ({ authenticatedFetch: jest.fn() }));
const fetchMock = jest.mocked(authenticatedFetch);
const uuidDescriptor = Object.getOwnPropertyDescriptor(globalThis.crypto, 'randomUUID');
beforeEach(() => { fetchMock.mockReset(); Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: () => 'command' }); });
afterEach(() => { if (uuidDescriptor) Object.defineProperty(globalThis.crypto, 'randomUUID', uuidDescriptor); else delete (globalThis.crypto as Partial<Crypto>).randomUUID; });
it('retries the same manual report after an unknown response and opens only the returned owner IDs', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  fetchMock.mockRejectedValueOnce(new Error('lost')).mockResolvedValueOnce({ ok: true, json: async () => ({ incidentId: 'incident', eventId: 'event', manual: true }) } as Response);
  const host = document.createElement('div'); const root = createRoot(host); const created = jest.fn();
  try {
    await act(async () => root.render(<ManualIncidentEntry owner="owner" cameraId="camera-a" cameraName="Entrance" onCreated={created} />));
    await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Create manual incident')!.click());
    const text = host.querySelector('textarea')!; const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    await act(async () => { setter.call(text, 'Staff observed a problem'); text.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Submit report')!.click());
    expect(host.textContent).toContain('Retry the same request');
    await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Retry report')!.click());
    expect(fetchMock).toHaveBeenCalledTimes(2); expect(fetchMock.mock.calls[1][2]?.body).toEqual(fetchMock.mock.calls[0][2]?.body);
    expect(created).toHaveBeenCalledWith('incident', 'event');
  } finally { await act(async () => root.unmount()); }
});
it('discards a late response after its selected camera owner unmounts', async () => {
  let finish!: (response: Response) => void; fetchMock.mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const host = document.createElement('div'); const root = createRoot(host); const created = jest.fn();
  await act(async () => root.render(<ManualIncidentEntry owner="owner" cameraId="camera-a" cameraName="Entrance" onCreated={created} />));
  await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Create manual incident')!.click());
  const text = host.querySelector('textarea')!; const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  await act(async () => { setter.call(text, 'Staff report'); text.dispatchEvent(new Event('input', { bubbles: true })); });
  await act(async () => { [...host.querySelectorAll('button')].find(button => button.textContent === 'Submit report')!.click(); });
  await act(async () => root.unmount());
  await act(async () => finish({ ok: true, json: async () => ({ incidentId: 'incident', eventId: 'event', manual: true }) } as Response));
  expect(created).not.toHaveBeenCalled();
});