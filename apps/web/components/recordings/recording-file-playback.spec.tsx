/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { catalogItem, catalogMeta } from './catalog-test-data';
import { catalogSegment } from './catalog';
import { RecordingFilePlayback, recordingFileAtUtc, type RecordingFileFilters } from './recording-file-playback';
import type { RecordingSegment } from '@veyviz/shared';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
jest.mock('@/i18n/navigation', () => ({ Link: 'a' }));
let mockScope = 'scope-a';
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => mockScope }));
const item = (id: string, from: number, to: number, cameraId = 'camera-1') => catalogItem({ id, cameraId, capture: { from, to }, sortAt: from });
const first = catalogSegment(item('first', 0, 60_000));
const next = catalogSegment(item('next', 60_000, 120_000));
let host: HTMLDivElement, root: ReturnType<typeof createRoot>, selected: RecordingSegment, loaded: RecordingSegment[], allowed: boolean, filters: RecordingFileFilters;
let transition: jest.Mock, transport: jest.Mock;
let originalFetch: typeof fetch;
const view = () => <RecordingFilePlayback segment={selected} loadedSegments={loaded} canPlayback={allowed} canReadEvents={false} locale="en" filters={filters} onSelect={() => undefined} onTransition={transition} />;
const render = () => act(async () => root.render(view()));
beforeEach(() => {
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  mockScope = 'scope-a'; selected = first; loaded = [first, next]; allowed = true; filters = {};
  transition = jest.fn((target: RecordingSegment) => { selected = target; root.render(view()); return true; });
  originalFetch = globalThis.fetch;
  transport = jest.fn(async (url: string) => ({ ok: true, json: async () => ({ item: String(url).endsWith('/next') ? item('next', 60_000, 120_000) : item('first', 0, 60_000) }) } as Response));
  globalThis.fetch = transport;
  jest.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
  jest.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); globalThis.fetch = originalFetch; jest.restoreAllMocks(); });
async function click(label: string) {
  const button = [...host.querySelectorAll('button')].find(value => value.textContent?.includes(label));
  expect(button).toBeDefined(); await act(async () => button!.click());
}
async function seek(at: number) {
  const input = host.querySelector('input[aria-label="Selected timeline UTC"]') as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, String(at));
    input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await click('Seek to time');
}
async function metadata(video: HTMLVideoElement, seconds = 60) {
  Object.defineProperty(video, 'duration', { configurable: true, value: seconds });
  Object.defineProperty(video, 'seekable', { configurable: true, value: { length: 1, start: () => 0, end: () => seconds } });
  Object.defineProperty(video, 'readyState', { configurable: true, value: 2 });
  await act(async () => video.dispatchEvent(new Event('loadedmetadata')));
}

it('resolves UTC using real half-open capture intervals, stable overlap identity and the exact camera', () => {
  expect(recordingFileAtUtc([next, first], 'camera-1', 0)?.id).toBe('first');
  expect(recordingFileAtUtc([first, next], 'camera-1', 60_000)?.id).toBe('next');
  expect(recordingFileAtUtc([first, next], 'camera-1', 120_000)).toBeNull();
  const unknown = catalogSegment(catalogItem({ id: 'unknown', sourceOwner: 'alerts', capture: null }));
  expect(recordingFileAtUtc([unknown], 'camera-1', 0)).toBeNull();
  expect(recordingFileAtUtc([first], 'camera-2', 0)).toBeNull();
  expect(recordingFileAtUtc([{ ...first, hasMedia: false }], 'camera-1', 0)).toBeNull();
});

it('keeps timeline browsing/deep links passive and disables cross-file seek until explicit Play', async () => {
  await render(); expect(host.querySelector('video')).toBeNull(); expect(transport).not.toHaveBeenCalled();
  const button = [...host.querySelectorAll('button')].find(value => value.textContent === 'Seek to time')!;
  expect(button.disabled).toBe(true); await seek(70_000);
  expect(transition).not.toHaveBeenCalled(); expect(transport).not.toHaveBeenCalled(); expect(host.querySelector('video')).toBeNull();
});

it('rechecks a destination owner, detaches old media and starts only at the actual seekable offset', async () => {
  await render(); await click('Play recording'); const old = host.querySelector('video')!;
  await seek(70_000);
  expect(transport.mock.calls[0][0]).toBe('/web-api/recording-catalog/recordings/next');
  expect(transition).toHaveBeenCalledWith(next); expect(old.getAttribute('src')).toBeNull();
  const video = host.querySelector('video')!;
  expect(video.getAttribute('src')).toBe('/web-api/media/recordings/next/clip');
  expect(video.hasAttribute('autoplay')).toBe(false); expect(video.className).toContain('invisible');
  await metadata(video); expect(video.currentTime).toBe(10);
  await act(async () => video.dispatchEvent(new Event('seeked')));
  expect(video.className).not.toContain('invisible'); expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1);
  await act(async () => video.dispatchEvent(new Event('timeupdate')));
  expect(host.textContent).toContain('1970-01-01T00:01:10.000Z');
});

it('keeps same-file UTC seek on the existing media element and does not allocate another source', async () => {
  await render(); await click('Play recording'); const video = host.querySelector('video')!; await metadata(video);
  await act(async () => video.dispatchEvent(new Event('loadeddata'))); await seek(10_000);
  expect(host.querySelector('video')).toBe(video); expect(video.currentTime).toBe(10);
  expect(transport.mock.calls.every(call => call[0] === '/web-api/recording-catalog/recordings/first')).toBe(true);
});

it('uses one bounded camera/time lookup with the current lineage and kind when the file is not loaded', async () => {
  loaded = [first]; filters = { siteId: 'site-1', floorId: 'floor-1', zoneId: 'zone-1', kind: 'unknown', from: 0, to: 180_000 };
  const filteredItem = { ...item('next', 60_000, 120_000), floorId: 'floor-1', zoneId: 'zone-1' };
  transport.mockImplementation(async (url: string) => ({ ok: true, json: async () => String(url).includes('?')
    ? { data: [filteredItem], meta: { ...catalogMeta, hasNextPage: false, nextCursor: null } }
    : { item: filteredItem } } as Response));
  await render(); await click('Play recording'); await seek(70_000);
  const query = new URL(transport.mock.calls[0][0], window.location.origin).searchParams;
  expect(Object.fromEntries(query)).toEqual({ cameraId: 'camera-1', from: '70000', to: '70000', limit: '100', siteId: 'site-1', floorId: 'floor-1', zoneId: 'zone-1', kind: 'unknown' });
  expect(transport).toHaveBeenCalledTimes(2); expect(transition).toHaveBeenCalledWith(catalogSegment(filteredItem));
});

it('does not equate an empty or incomplete bounded lookup to absent history or fall back to NVR/Live', async () => {
  loaded = [first]; filters = { from: 0, to: 180_000 };
  transport.mockResolvedValue({ ok: true, json: async () => ({ data: [], meta: catalogMeta }) });
  await render(); await click('Play recording'); const video = host.querySelector('video'); await seek(90_000);
  expect(host.textContent).toContain('This does not prove footage is absent'); expect(transition).not.toHaveBeenCalled();
  expect(host.querySelector('video')).toBe(video); expect(transport).toHaveBeenCalledTimes(1);
  expect(transport.mock.calls[0][0]).not.toMatch(/historical|live/);
});

it('continues only at an actual ended boundary into a touching loaded file, never across a gap', async () => {
  await render(); await click('Play recording'); const video = host.querySelector('video')!; await metadata(video);
  await act(async () => video.dispatchEvent(new Event('loadeddata'))); video.currentTime = 60;
  await act(async () => video.dispatchEvent(new Event('ended')));
  expect(transition).toHaveBeenCalledWith(next);
  transition.mockClear(); loaded = [next, catalogSegment(item('after-gap', 130_000, 180_000))]; await render();
  const nextVideo = host.querySelector('video')!; await metadata(nextVideo); await act(async () => nextVideo.dispatchEvent(new Event('loadeddata'))); nextVideo.currentTime = 60;
  await act(async () => nextVideo.dispatchEvent(new Event('ended')));
  expect(transition).not.toHaveBeenCalled(); expect(host.textContent).toContain('This does not prove footage is absent');
  expect(transport).toHaveBeenCalledTimes(1);
});

it('holds denied or changed source metadata instead of carrying Play into another camera/source', async () => {
  transport.mockResolvedValue({ ok: false, status: 403 });
  await render(); await click('Play recording'); const old = host.querySelector('video'); await seek(70_000);
  expect(transition).not.toHaveBeenCalled(); expect(host.querySelector('video')).toBeNull(); expect(old?.getAttribute('src')).toBeNull();
  expect(host.textContent).toContain('current playback access could not be verified');
  transport.mockResolvedValue({ ok: true, json: async () => ({ item: item('next', 60_000, 120_000, 'camera-2') }) });
  await click('Play recording');
  await seek(70_000); expect(transition).not.toHaveBeenCalled();
});

it('ignores a late exact response after actor/scope changes and never resumes when access returns', async () => {
  let release!: (response: Response) => void; transport.mockImplementation(() => new Promise<Response>(resolve => { release = resolve; }));
  await render(); await click('Play recording'); await seek(70_000);
  mockScope = 'scope-b'; allowed = false; await render();
  await act(async () => release({ ok: true, json: async () => ({ item: item('next', 60_000, 120_000) }) } as Response));
  expect(transition).not.toHaveBeenCalled(); expect(host.querySelector('video')).toBeNull();
  allowed = true; await render(); expect(host.querySelector('video')).toBeNull();
});

it('requires the latest page authority callback even after a successful exact owner read', async () => {
  transition.mockReturnValue(false); await render(); await click('Play recording'); const old = host.querySelector('video'); await seek(70_000);
  expect(host.querySelector('video')).toBeNull(); expect(old?.getAttribute('src')).toBeNull(); expect(host.textContent).toContain('Playback did not move');
});
