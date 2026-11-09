/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { RecordingEvents } from './recording-events';
import { catalogSegment } from './catalog';
import { catalogItem } from './catalog-test-data';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { uniqueCatalogOccurrences } from '@veyviz/contracts/dist/recording-catalog';
jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
jest.mock('@/i18n/navigation', () => ({ Link: ({ prefetch: _prefetch, ...props }: Record<string, unknown>) => require('react').createElement('a', props) }));
let mockScope: string | null = 'scope-a';
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => mockScope }));
jest.mock('@/lib/authenticated-fetch', () => ({ authenticatedFetch: jest.fn() }));
const event = { eventId: 'event-1', incidentId: 'incident-1', cameraId: 'camera-1', occurredAt: 1000, typeKey: 'door', typeLabel: 'Door', description: 'Owner description', severity: 'critical', severitySource: 'original_event' as const };
const segment = catalogSegment(catalogItem({ occurrence: event, events: { authorized: true, count: null, deferred: true } }));

it('loads events only when opened, deduplicates retained/marker occurrences and uses actual source UTC jumps', async () => {
  const host = document.createElement('div'); const root = createRoot(host); const jump = jest.fn();
  jest.mocked(authenticatedFetch).mockResolvedValue({ ok: true, json: async () => ({ data: [event, event], meta: { authorized: true, total: 1, hasNextPage: false, nextCursor: null, countConsistency: 'live_occurrences' } }) } as Response);
  try {
    await act(async () => root.render(<RecordingEvents segment={segment} locale="en" seekWindow={{ from: 0, to: 2000 }} onSeekUtc={jump} />));
    expect(authenticatedFetch).not.toHaveBeenCalled();
    await act(async () => host.querySelector('button')!.click());
    expect(authenticatedFetch).toHaveBeenCalledWith('scope-a', '/web-api/recording-catalog/recordings/recording-1/events?limit=100', expect.objectContaining({ cache: 'no-store' }));
    expect(host.querySelectorAll('li')).toHaveLength(1);
    expect(uniqueCatalogOccurrences([event, event, { ...event, cameraId: 'camera-2' }])).toHaveLength(2);
    expect(host.textContent).toContain('critical'); expect(host.textContent).toContain('Owner description');
    await act(async () => Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Jump to event time')!.click());
    expect(jump).toHaveBeenCalledWith(1000);
    expect(host.querySelector('a')!.href).toContain('alertId=event-1');
    expect(host.querySelector('video')).toBeNull();
  } finally { await act(async () => root.unmount()); jest.resetAllMocks(); }
});
it('aborts and clears old scoped occurrences without requesting an unauthorized event join', async () => {
  const host = document.createElement('div'); const root = createRoot(host); let signal: AbortSignal;
  jest.mocked(authenticatedFetch).mockImplementation((_scope, _url, init) => { signal = init!.signal as AbortSignal; return new Promise(() => undefined); });
  try {
    await act(async () => root.render(<RecordingEvents segment={segment} locale="en" />));
    await act(async () => host.querySelector('button')!.click()); expect(host.textContent).toContain('Owner description');
    mockScope = 'scope-b';
    await act(async () => root.render(<RecordingEvents segment={catalogSegment(catalogItem())} locale="en" />));
    expect(signal!.aborted).toBe(true); expect(host.textContent).not.toContain('Owner description');
    expect(authenticatedFetch).toHaveBeenCalledTimes(1);
  } finally { await act(async () => root.unmount()); mockScope = 'scope-a'; jest.resetAllMocks(); }
});
it('loads actual camera-window events lazily without inventing a Recording ID and preserves UTC zero', async () => {
  const host = document.createElement('div'); const root = createRoot(host); const jump = jest.fn();
  jest.mocked(authenticatedFetch).mockResolvedValue({ ok: true, json: async () => ({ data: [event, event], meta: { authorized: true, total: 1, hasNextPage: false, nextCursor: null, countConsistency: 'live_occurrences' } }) } as Response);
  try {
    await act(async () => root.render(<RecordingEvents window={{ cameraId: 'camera-1', from: 0, to: 2000 }} locale="en" seekWindow={{ from: 0, to: 1999 }} onSeekUtc={jump} />));
    expect(authenticatedFetch).not.toHaveBeenCalled();
    await act(async () => host.querySelector('button')!.click());
    expect(authenticatedFetch).toHaveBeenCalledWith('scope-a', '/web-api/recording-catalog/events?cameraId=camera-1&from=0&to=2000&limit=100', expect.objectContaining({ cache: 'no-store' }));
    expect(host.querySelectorAll('li')).toHaveLength(1);
    await act(async () => Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Jump to event time')!.click());
    expect(jump).toHaveBeenCalledWith(1000); expect(host.textContent).toContain('Original event severity');
    expect(host.querySelector('video')).toBeNull();
  } finally { await act(async () => root.unmount()); jest.resetAllMocks(); }
});
it('distinguishes current event-scope denial from empty history and clears previously authorized event data', async () => {
  const host = document.createElement('div'); const root = createRoot(host);
  jest.mocked(authenticatedFetch).mockResolvedValue({ ok: true, json: async () => ({ data: [], meta: { authorized: false, total: 0, hasNextPage: false, nextCursor: null, countConsistency: 'live_occurrences' } }) } as Response);
  try {
    await act(async () => root.render(<RecordingEvents segment={segment} locale="en" />));
    await act(async () => host.querySelector('button')!.click());
    expect(host.textContent).toContain('Event access for this camera is not authorized');
    expect(host.textContent).not.toContain('Owner description'); expect(host.textContent).not.toContain('No related events');
    expect(host.querySelectorAll('li')).toHaveLength(0);
  } finally { await act(async () => root.unmount()); jest.resetAllMocks(); }
});
