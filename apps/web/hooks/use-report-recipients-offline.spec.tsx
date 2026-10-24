/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { useReportRecipientsOffline } from './use-report-recipients-offline';
import { getReportRecipientsSnapshot, queueReportRecipientsUpdate } from '@/lib/pwa/report-recipients';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
jest.mock('@/lib/pwa/report-recipients', () => ({
  ...jest.requireActual('@/lib/pwa/report-recipients'),
  getReportRecipientsSnapshot: jest.fn(async () => null),
  getReportRecipientsQueueCount: jest.fn(async () => 0),
  setReportRecipientsSnapshot: jest.fn(async () => undefined),
  queueReportRecipientsUpdate: jest.fn(async () => undefined),
}));

it('suspends empty authority, clears old recipients immediately and cancels a late save without queueing it', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const originalFetch = globalThis.fetch;
  const requests: { signal?: AbortSignal | null; finish: (emails: string[]) => void; fail: () => void }[] = [];
  globalThis.fetch = jest.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((resolve, reject) => {
    requests.push({ signal: init?.signal,
      finish: emails => resolve({ ok: true, json: async () => ({ emails }) } as Response),
      fail: () => reject(new Error('Network unavailable')),
    });
  }));
  let result!: ReturnType<typeof useReportRecipientsOffline>;
  function Probe({ scope }: { scope: string }) {
    result = useReportRecipientsOffline(scope);
    return <div>{result.emails.join(',')}</div>;
  }
  const container = document.createElement('div');
  const root = createRoot(container);
  const render = async (scope: string) => { await act(async () => { root.render(<Probe scope={scope} />); }); };
  try {
    jest.mocked(getReportRecipientsSnapshot).mockClear();
    await render('');
    expect(getReportRecipientsSnapshot).not.toHaveBeenCalled();
    expect(requests).toHaveLength(0);
    expect(await result.saveRecipients(['blocked@example.com'])).toBe('cancelled');
    await render('tenant/user/session-a');
    await act(async () => { requests[0].finish(['old@example.com']); });
    expect(container.textContent).toBe('old@example.com');
    let saving!: ReturnType<typeof result.saveRecipients>;
    await act(async () => { saving = result.saveRecipients(['pending@example.com']); });
    const oldSave = requests[1];
    await render('tenant/user/session-b');
    expect(container.textContent).toBe('');
    expect(oldSave.signal?.aborted).toBe(true);
    await act(async () => { oldSave.fail(); expect(await saving).toBe('cancelled'); });
    expect(queueReportRecipientsUpdate).not.toHaveBeenCalled();
    await act(async () => { requests[2].finish(['current@example.com']); });
    expect(container.textContent).toBe('current@example.com');
  } finally {
    await act(async () => { root.unmount(); });
    globalThis.fetch = originalFetch;
  }
});
