/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { RecordingExport, readRecordingExport } from './recording-export';
import { catalogSegment } from './catalog';
import { catalogItem } from './catalog-test-data';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
let mockScope = 'scope-a';
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => mockScope }));
jest.mock('@/lib/authenticated-fetch', () => ({ authenticatedFetch: jest.fn() }));
const id = '12345678-1234-4234-8234-123456789012';
const segment = catalogSegment(catalogItem());
const job = { id, recordingId: 'recording-1', cameraId: 'camera-1', status: 'completed', expiresAt: Date.now() + 60000, output: { contentType: 'video/mp4', sizeBytes: 1000 } };

it('accepts the server ISO expiry and rejects invalid expiry values', () => {
  const expiry = new Date(Date.now() + 60000).toISOString();
  expect(readRecordingExport({ ...job, expiresAt: expiry }, segment).expiresAt).toBe(Date.parse(expiry));
  expect(readRecordingExport({ ...job, expiresAt: expiry, output: { ...job.output, actualFrameBounds: null, durationMs: null } }, segment).status).toBe('completed');
  expect(() => readRecordingExport({ ...job, expiresAt: 'not-a-date' }, segment)).toThrow();
});
let host: HTMLDivElement; let root: ReturnType<typeof createRoot>;
beforeEach(() => { host = document.createElement('div'); root = createRoot(host); Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: () => id }); });
afterEach(async () => { await act(async () => root.unmount()); jest.useRealTimers(); jest.resetAllMocks(); mockScope = 'scope-a'; });
const click = async (label: string) => act(async () => Array.from(host.querySelectorAll('button')).find(button => button.textContent === label)!.click());
it('creates no export while browsing and exposes only a completed private owner download', async () => {
  jest.mocked(authenticatedFetch).mockResolvedValue({ ok: true, json: async () => job } as Response);
  await act(async () => root.render(<RecordingExport segment={segment} canExport locale="en" />));
  expect(authenticatedFetch).not.toHaveBeenCalled(); expect(host.querySelector('a')).toBeNull();
  await click('Request export');
  expect(authenticatedFetch).toHaveBeenCalledWith('scope-a', '/web-api/recordings/recording-1/exports', expect.objectContaining({ method: 'POST', body: JSON.stringify({ idempotencyKey: id }) }));
  expect(host.querySelector('a')!.getAttribute('href')).toBe(`/web-api/recordings/exports/${id}/content`);
});
it('submits selected UTC bounds and shows actual decoded-frame bounds rather than an invented exact duration', async () => {
  jest.mocked(authenticatedFetch).mockResolvedValue({ ok: true, json: async () => ({ ...job, selectedInterval: { from: 0, to: 60000 }, output: { ...job.output, checksumSha256: 'a'.repeat(64), actualFrameBounds: { from: 0, to: 59966 }, durationMs: 60000 } }) } as Response);
  await act(async () => root.render(<RecordingExport segment={segment} canExport locale="en" />)); await click('Selected interval'); await click('Request export');
  expect(JSON.parse(String(jest.mocked(authenticatedFetch).mock.calls[0][2]!.body)).selectedInterval).toEqual({ from: 0, to: 60000 });
  expect(host.textContent).toContain('Actual decoded-frame bounds'); expect(host.textContent).toContain('1970-01-01T00:00:59.966Z');
});
it('rejects cross-source and unverified selected completion and never sends Alert IDs to Recording jobs', async () => {
  expect(() => readRecordingExport({ ...job, recordingId: 'other-recording' }, segment)).toThrow();
  expect(() => readRecordingExport({ ...job, selectedInterval: { from: 0, to: 60000 } }, segment, { from: 0, to: 60000 })).toThrow();
  const alert = catalogSegment(catalogItem({ id: 'alerts:alert-1', sourceOwner: 'alerts', sourceId: 'alert-1', capture: null }));
  await act(async () => root.render(<RecordingExport segment={alert} canExport locale="en" />));
  expect(host.querySelector('a')!.getAttribute('href')).toBe('/web-api/media/alerts/alert-1/download');
  expect(host.textContent).toContain('unknown capture bounds'); expect(authenticatedFetch).not.toHaveBeenCalled();
});
it('aborts a creation on scope change and ignores its late completion', async () => {
  let finish: (response: Response) => void = () => undefined; let signal: AbortSignal;
  jest.mocked(authenticatedFetch).mockImplementation((_scope, _path, init) => { signal = init!.signal as AbortSignal; return new Promise(resolve => { finish = resolve; }); });
  await act(async () => root.render(<RecordingExport segment={segment} canExport locale="en" />)); await click('Request export');
  mockScope = 'scope-b'; await act(async () => root.render(<RecordingExport segment={segment} canExport locale="en" />));
  expect(signal!.aborted).toBe(true); await act(async () => finish({ ok: true, json: async () => job } as Response));
  expect(host.querySelector('a')).toBeNull();
});
it('stops the bounded status poll even when authorized topology names refresh on every poll', async () => {
  jest.useFakeTimers({ doNotFake: ['Date', 'performance'] });
  let reads = 0;
  jest.mocked(authenticatedFetch).mockImplementation(async (_scope, _path, init) => ({ ok: true, json: async () => ({ ...job, status: init?.method === 'POST' ? 'queued' : ++reads % 2 ? 'running' : 'queued', output: undefined }) } as Response));
  await act(async () => root.render(<RecordingExport segment={segment} canExport locale="en" />)); await click('Request export');
  for (let index = 0; index < 70; index += 1) {
    await act(async () => root.render(<RecordingExport segment={{ ...segment, cameraName: `Authorized name ${index}` }} canExport locale="en" />));
    await act(async () => { jest.advanceTimersByTime(2000); });
  }
  expect(authenticatedFetch).toHaveBeenCalledTimes(61); // One explicit create, then at most 60 status reads.
  expect(host.textContent).toContain('Automatic status checks stopped');
  expect(host.querySelector('a')).toBeNull();
});
