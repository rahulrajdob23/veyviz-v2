/** @jest-environment jsdom */
import React, { act, useCallback, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { useDashboardStatsStream } from './use-dashboard-stats-stream';
import { useCurrentEstimateRevalidation } from '@/components/dashboard/current-estimate';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => 'tenant:actor:session' }));
jest.mock('@/lib/authenticated-fetch', () => ({ authenticatedFetch: async () => ({ ok: true, json: async () => ({ ticket: 'test-ticket' }) }) }));
jest.mock('@/lib/dashboard-stats-adapter', () => ({
  parseDashboardStatsFrame: (value: unknown) => value,
  parseDashboardStatsPayload: (_section: string, payload: unknown) => payload,
}));

class FakeSocket {
  static OPEN = 1;
  static instances: FakeSocket[] = [];
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  subscription: { subscriptionId: string; generation: number } | null = null;
  constructor() { FakeSocket.instances.push(this); }
  send(value: string) { this.subscription = JSON.parse(value); }
  close() { this.readyState = 3; this.onclose?.(); }
  frame(value: Record<string, unknown>) {
    this.onmessage?.({ data: JSON.stringify({ ...this.subscription, streamEpoch: 'epoch', ...value }) });
  }
}

let ownerValue = 10;
let ownerSucceeds = true;
let reads = 0;
function ConnectedCurrent() {
  const [value, setValue] = useState(10);
  const history = useDashboardStatsStream('site-a', { mode: 'rolling', durationMs: 86_400_000 }, 'site-estimate-history', 'allowed', 'tenant');
  const refetch = useCallback(async () => {
    reads++;
    if (!ownerSucceeds) return false;
    setValue(ownerValue);
    return true;
  }, []);
  const invalidateRetained = useCallback(() => {}, []);
  const { verified } = useCurrentEstimateRevalidation({ enabled: true, siteId: 'site-a', authorityKey: 'tenant/site-a/reader', history, refetch, invalidateRetained });
  return <output>{verified ? value : 'unavailable'}</output>;
}

it('revalidates the independent current owner on history updates, visible resume and authorization change', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const originalSocket = globalThis.WebSocket;
  const originalVisibility = Object.getOwnPropertyDescriptor(document, 'visibilityState');
  Object.defineProperty(globalThis, 'WebSocket', { configurable: true, value: FakeSocket });
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  if (!crypto.randomUUID) Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: () => 'test-subscription' });
  jest.useFakeTimers();
  FakeSocket.instances = []; ownerValue = 10; ownerSucceeds = true; reads = 0;
  const host = document.createElement('div'); const root = createRoot(host);
  try {
    await act(async () => { root.render(<ConnectedCurrent />); });
    expect(host.textContent).toBe('10'); // history has not delivered a snapshot
    const socket = FakeSocket.instances[0];
    await act(async () => { socket.onopen?.(); });
    const history = { siteEstimateHistory: { current: { tenantId: 'tenant', status: 'available', observedAt: new Date().toISOString() }, readAt: new Date().toISOString(), points: [], truncated: false } };
    await act(async () => {
      socket.frame({ kind: 'snapshot.begin', snapshotId: 's', parts: 1, deliverySeq: 1 });
      socket.frame({ kind: 'snapshot.part', snapshotId: 's', parts: 1, index: 0, section: 'site-estimate-history', sectionVersion: 1, siteId: 'site-a', payload: history, deliverySeq: 2 });
      socket.frame({ kind: 'snapshot.end', snapshotId: 's', parts: 1, deliverySeq: 3 });
      socket.frame({ kind: 'caught_up', deliverySeq: 4 });
    });
    ownerValue = 12;
    await act(async () => { socket.frame({ kind: 'section.replace', section: 'site-estimate-history', siteId: 'site-a', payload: history, deliverySeq: 5 }); });
    expect(host.textContent).toBe('12');
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    const beforeHidden = reads; ownerValue = 13;
    await act(async () => { socket.frame({ kind: 'section.replace', section: 'site-estimate-history', siteId: 'site-a', payload: history, deliverySeq: 6 }); });
    expect(reads).toBe(beforeHidden);
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(host.textContent).toBe('13');
    ownerValue = 14;
    await act(async () => { socket.close(); jest.advanceTimersByTime(3000); });
    const reconnected = FakeSocket.instances[1];
    await act(async () => { reconnected.onopen?.(); });
    await act(async () => {
      reconnected.frame({ kind: 'snapshot.begin', snapshotId: 's2', parts: 1, deliverySeq: 1 });
      reconnected.frame({ kind: 'snapshot.part', snapshotId: 's2', parts: 1, index: 0, section: 'site-estimate-history', sectionVersion: 2, siteId: 'site-a', payload: history, deliverySeq: 2 });
      reconnected.frame({ kind: 'snapshot.end', snapshotId: 's2', parts: 1, deliverySeq: 3 });
      reconnected.frame({ kind: 'caught_up', deliverySeq: 4 });
    });
    expect(host.textContent).toBe('14');
    ownerSucceeds = false;
    await act(async () => { reconnected.frame({ kind: 'resync_required', reason: 'authorization_changed', deliverySeq: 5 }); });
    expect(host.textContent).toBe('unavailable');
    ownerSucceeds = true; ownerValue = 15;
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(host.textContent).toBe('15');
  } finally {
    await act(async () => root.unmount());
    Object.defineProperty(globalThis, 'WebSocket', { configurable: true, value: originalSocket });
    if (originalVisibility) Object.defineProperty(document, 'visibilityState', originalVisibility);
    jest.useRealTimers();
  }
});
