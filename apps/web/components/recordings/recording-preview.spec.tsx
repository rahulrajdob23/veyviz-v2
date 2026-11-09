/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { RecordingPreview, recordingPositionUtc } from './recording-preview';
import type { RecordingSegment } from '@veyviz/shared';
import { catalogSegment } from './catalog';
import { catalogItem } from './catalog-test-data';
jest.mock('@/i18n/navigation', () => ({ Link: 'a' }));
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => 'scope' }));

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));

const segment: RecordingSegment = { id: 'rec-1', cameraId: 'camera-1', start: '2026-11-08T00:00:00Z', end: '2026-11-08T00:01:00Z', hasMedia: true };
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  jest.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
  jest.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); jest.restoreAllMocks(); });
const render = (value = segment, canPlayback = true, canReadEvents = false) => act(async () => root.render(<RecordingPreview segment={value} canPlayback={canPlayback} canReadEvents={canReadEvents} locale="en" />));
async function click(label: string) {
  const button = [...host.querySelectorAll('button')].find(item => item.textContent?.includes(label));
  expect(button).toBeDefined(); await act(async () => button!.click());
}

it('maps actual media seconds to the source UTC interval without inventing time beyond it', () => {
  expect(recordingPositionUtc(segment, 0)).toBe('2026-11-08T00:00:00.000Z');
  expect(recordingPositionUtc(segment, 10)).toBe('2026-11-08T00:00:10.000Z');
  expect(recordingPositionUtc(segment, 60)).toBe('2026-11-08T00:01:00.000Z');
  for (const seconds of [-1, 61, NaN, Infinity]) expect(recordingPositionUtc(segment, seconds)).toBeNull();
  expect(recordingPositionUtc({ start: 'invalid', end: segment.end }, 0)).toBeNull();
});

it('keeps selection/deep-link rendering still-only until Play, including a missing still', async () => {
  await render();
  expect(host.querySelector('video')).toBeNull();
  expect(host.innerHTML).not.toContain('/clip');
  expect(host.querySelector('img')?.getAttribute('src')).toBe('/web-api/media/recordings/rec-1/thumbnail');
  await act(async () => host.querySelector('img')!.dispatchEvent(new Event('error')));
  expect(host.textContent).toContain('Preview unavailable'); expect(host.querySelector('video')).toBeNull();
  await click('Play recording');
  expect(host.querySelector('video')?.getAttribute('src')).toBe('/web-api/media/recordings/rec-1/clip');
});

it('uses Alert owner proxies only after Play and never maps unknown clip capture to a fabricated UTC', async () => {
  const alert = catalogSegment(catalogItem({ id: 'alerts:alert-1', sourceId: 'alert-1', sourceOwner: 'alerts', kind: 'event_clip', capture: null }));
  await render(alert); expect(host.querySelector('video')).toBeNull();
  expect(host.querySelector('img')?.getAttribute('src')).toBe('/web-api/media/alerts/alert-1/preview');
  await click('Play recording'); const video = host.querySelector('video')!;
  expect(video.getAttribute('src')).toBe('/web-api/media/alerts/alert-1/clip');
  Object.defineProperty(video, 'duration', { configurable: true, value: 20 });
  await act(async () => { video.dispatchEvent(new Event('loadedmetadata')); video.dispatchEvent(new Event('loadeddata')); video.dispatchEvent(new Event('timeupdate')); });
  expect(host.querySelector('time')).toBeNull(); expect(host.querySelector('output')?.textContent).toBe('0 / 20 s');
  await render(catalogSegment(catalogItem({ id: 'alerts:alert-1', sourceId: 'recording-2' })));
  expect(video.getAttribute('src')).toBeNull(); expect(host.querySelector('video')).toBeNull();
});

it('resets the session on recording/source change and releases its reader', async () => {
  await render(); await click('Play recording'); const old = host.querySelector('video')!;
  await render({ ...segment, id: 'rec-2' });
  expect(old.getAttribute('src')).toBeNull(); expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled();
  expect(HTMLMediaElement.prototype.load).toHaveBeenCalled(); expect(host.querySelector('video')).toBeNull();
  await click('Play recording'); expect(host.querySelector('video')?.getAttribute('src')).toContain('/rec-2/clip');
  await render({ ...segment, id: 'rec-2', start: '2026-11-08T01:00:00Z', end: '2026-11-08T01:01:00Z' });
  expect(host.querySelector('video')).toBeNull();
});

it('removes media immediately when access is lost and never restarts on access restoration', async () => {
  await render(); await click('Play recording'); await render(segment, false);
  expect(host.querySelector('video')).toBeNull(); expect(host.textContent).toContain('Playback is not allowed');
  await render(); expect(host.querySelector('video')).toBeNull();
});

it('does not offer Play for missing media or a denied actor', async () => {
  await render({ ...segment, hasMedia: false }); expect(host.querySelector('button')).toBeNull();
  await render(segment, false); expect(host.querySelector('button')).toBeNull();
});

it('ends an existing session if its camera or availability changes with the same recording ID/time', async () => {
  await render(); await click('Play recording');
  await render({ ...segment, cameraId: 'other-camera' }); expect(host.querySelector('video')).toBeNull();
  await click('Play recording'); const old = host.querySelector('video')!;
  await render({ ...segment, cameraId: 'other-camera', hasMedia: false });
  expect(host.querySelector('video')).toBeNull(); expect(old.getAttribute('src')).toBeNull();
  await render({ ...segment, cameraId: 'other-camera' }); expect(host.querySelector('video')).toBeNull();
});

it('retries a failed started session only on explicit action, preserving the exact source', async () => {
  await render(); await click('Play recording'); const old = host.querySelector('video')!;
  await act(async () => old.dispatchEvent(new Event('error')));
  expect(host.textContent).toContain('Playback is unavailable');
  expect(host.querySelector('video')?.getAttribute('src')).toBe('/web-api/media/recordings/rec-1/clip');
  await click('Refresh link'); expect(host.querySelector('video')?.getAttribute('src')).toBe('/web-api/media/recordings/rec-1/clip?retry=1');
  expect(old.getAttribute('src')).toBeNull();
});

it('uses actual media duration/position and seeks markers only inside reported seekable ranges', async () => {
  await render({ ...segment, alertMarkers: [{ id: 'event-1', at: '2026-11-08T00:00:10Z', type: 'Configured event' }] }, true, true);
  expect(host.querySelector('input')).toBeNull(); await click('Play recording'); const video = host.querySelector('video')!;
  Object.defineProperty(video, 'duration', { configurable: true, value: 20 });
  Object.defineProperty(video, 'seekable', { configurable: true, value: { length: 1, start: () => 0, end: () => 5 } });
  await act(async () => { video.dispatchEvent(new Event('loadedmetadata')); video.dispatchEvent(new Event('loadeddata')); });
  expect(host.querySelector('input')?.max).toBe('20');
  const marker = host.querySelector('button[aria-label="Recording position: Configured event"]') as HTMLButtonElement;
  await act(async () => marker.click()); expect(video.currentTime).toBe(0);
  Object.defineProperty(video, 'seekable', { configurable: true, value: { length: 1, start: () => 5, end: () => 20 } });
  await act(async () => marker.click()); expect(video.currentTime).toBe(10);
  await act(async () => video.dispatchEvent(new Event('timeupdate'))); expect(host.querySelector('output')?.textContent).toBe('10 / 20 s');
  expect(host.querySelector('time')?.getAttribute('datetime')).toBe('2026-11-08T00:00:10.000Z');
  await render({ ...segment, alertMarkers: [{ id: 'event-1', at: '2026-11-08T00:00:10Z', type: 'Configured event' }] }, true, false);
  expect(host.textContent).not.toContain('Configured event'); expect(host.querySelector('video')).toBe(video);
});

it('buffers an explicit file continuation until the requested offset is actually seekable and acknowledged', async () => {
  await act(async () => root.render(<RecordingPreview segment={segment} canPlayback locale="en" startRequest={{ id: 1, at: Date.parse(segment.start) + 10_000 }} />));
  const video = host.querySelector('video')!;
  Object.defineProperty(video, 'duration', { configurable: true, value: 60 });
  Object.defineProperty(video, 'readyState', { configurable: true, value: 2 });
  Object.defineProperty(video, 'seekable', { configurable: true, value: { length: 1, start: () => 0, end: () => 5 } });
  await act(async () => { video.dispatchEvent(new Event('loadedmetadata')); video.dispatchEvent(new Event('loadeddata')); });
  expect(video.currentTime).toBe(0); expect(video.preload).toBe('auto'); expect(video.hasAttribute('autoplay')).toBe(false); expect(video.className).toContain('invisible'); expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
  Object.defineProperty(video, 'seekable', { configurable: true, value: { length: 1, start: () => 0, end: () => 60 } });
  await act(async () => video.dispatchEvent(new Event('progress'))); expect(video.currentTime).toBe(10);
  await act(async () => video.dispatchEvent(new Event('seeked')));
  expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1); expect(video.className).not.toContain('invisible');
  await render({ ...segment, id: 'unrelated' }); expect(host.querySelector('video')).toBeNull(); expect(video.getAttribute('src')).toBeNull();
});

it('cannot turn unknown Alert capture or an out-of-bounds continuation into autoplay', async () => {
  const unknown = catalogSegment(catalogItem({ id: 'alerts:a', sourceId: 'a', sourceOwner: 'alerts', capture: null }));
  await act(async () => root.render(<RecordingPreview segment={unknown} canPlayback locale="en" startRequest={{ id: 1, at: 0 }} />));
  expect(host.querySelector('video')).toBeNull();
  await act(async () => root.render(<RecordingPreview segment={segment} canPlayback locale="en" startRequest={{ id: 2, at: Date.parse(segment.end) + 1 }} />));
  expect(host.querySelector('video')).toBeNull();
});
