/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { catalogItem, catalogMeta } from './catalog-test-data';
import { catalogSegment, readCatalogSelection } from './catalog';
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
let transition: jest.Mock, transport: jest.Mock, selection: jest.Mock;
let originalFetch: typeof fetch;
let suspended = false;
const view = () => <RecordingFilePlayback segment={selected} loadedSegments={loaded} canPlayback={allowed} canReadEvents={false} locale="en" filters={filters} onSelect={selection} onTransition={transition} suspended={suspended} />;
const render = () => act(async () => root.render(view()));
beforeEach(() => {
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  mockScope = 'scope-a'; selected = first; loaded = [first, next]; allowed = true; filters = {}; suspended = false;
  selection = jest.fn(); transition = jest.fn((target: RecordingSegment) => { selected = target; root.render(view()); return true; });
  originalFetch = globalThis.fetch;
  transport = jest.fn(async (url: string) => ({ ok: true, json: async () => ({ item: String(url).endsWith('/next?includeFidelity=1') ? item('next', 60_000, 120_000) : item('first', 0, 60_000) }) } as Response));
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

it('fullscreens the player workspace with its timeline rather than video alone', async () => {
  await render();
  const workspace = host.querySelector<HTMLElement>('#recordings-file-workspace')!;
  const request = jest.fn().mockResolvedValue(undefined);
  Object.defineProperty(workspace, 'requestFullscreen', { configurable: true, value: request });
  await click('Full Screen');
  expect(request).toHaveBeenCalledTimes(1);
  expect(workspace.querySelector('[aria-label="Recording timeline"]')).not.toBeNull();
});

it('shows only the selected camera files in the studio sidebar and selects without playing', async () => {
  loaded = [first, next, catalogSegment(item('other', 0, 60_000, 'camera-2'))];
  await render();
  await click('4h');
  selection.mockImplementation((target: RecordingSegment) => { selected = target; root.render(view()); });
  const sidebar = host.querySelector('[aria-label="Loaded camera recordings"]')!;
  expect(sidebar.querySelectorAll('li > button')).toHaveLength(2);
  expect(sidebar.textContent).not.toContain('camera-2');
  await act(async () => (sidebar.querySelectorAll('li > button')[1] as HTMLButtonElement).click());
  expect(selection).toHaveBeenCalledWith(next);
  expect([...host.querySelectorAll('button')].find(button => button.textContent === '4h')?.getAttribute('aria-pressed')).toBe('true');
  expect(host.querySelector('video')).toBeNull(); expect(transport).not.toHaveBeenCalled();
});

it('browses saved clips newest first using event time, real stills and playable no-preview fallbacks', async () => {
  const savedClip = (id: string, occurredAt: number, thumbnail: boolean, playback = true, cameraId = 'camera-1') => catalogSegment(catalogItem({
    id: `alerts:${id}`, sourceId: id, sourceOwner: 'alerts', kind: 'event_clip', cameraId, cameraName: 'Safety demo',
    sortAt: 0, capture: null, media: { owner: 'alerts', sourceId: id, thumbnail, playback },
    occurrence: { eventId: id, incidentId: null, cameraId, occurredAt, typeKey: 'safety-check', typeLabel: 'Safety check', description: '', severity: 'low', severitySource: 'original_event' },
  }));
  selected = savedClip('current', Date.parse('2026-11-04T12:00:00Z'), true);
  const missing = savedClip('missing', Date.parse('2026-11-04T11:00:00Z'), false);
  const unavailable = savedClip('unavailable', Date.parse('2026-11-04T10:00:00Z'), false, false);
  const foreign = savedClip('foreign', Date.parse('2026-11-04T09:00:00Z'), true, true, 'camera-2');
  loaded = [unavailable, missing, selected, foreign, next];
  filters = { from: 0, to: 86_400_000 };
  await render();
  const sidebar = host.querySelector('[aria-label="Loaded camera recordings"]')!;
  const cards = Array.from(sidebar.querySelectorAll<HTMLButtonElement>('li > button'));
  expect(sidebar.textContent).toContain('AI clips');
  expect(cards.map(card => card.querySelector('time')?.dateTime)).toEqual(['2026-11-04T12:00:00.000Z', '2026-11-04T11:00:00.000Z', '2026-11-04T10:00:00.000Z']);
  expect(cards[0].getAttribute('aria-current')).toBe('true');
  const still = cards[0].querySelector('img')!;
  expect(still.getAttribute('src')).toBe('/web-api/media/alerts/current/preview');
  expect(still.getAttribute('loading')).toBe('lazy');
  expect(cards[1].textContent).toContain('No preview');
  expect(cards[2].textContent).toContain('Playback unavailable');
  expect(host.querySelector('[aria-label="Recording timeline"]')).toBeNull();
  expect(host.querySelector('video')).toBeNull();
  await act(async () => still.dispatchEvent(new Event('error')));
  expect(cards[0].textContent).toContain('No preview');
  await act(async () => cards[1].click());
  expect(selection).toHaveBeenLastCalledWith(missing, 'play');
  await act(async () => (host.querySelectorAll<HTMLButtonElement>('[aria-label="Loaded camera recordings"] li > button')[2]).click());
  expect(selection).toHaveBeenLastCalledWith(unavailable);
  expect(transport).not.toHaveBeenCalled();
});

it('keeps the timeline and export accessible with Alert Details collapsed by default', async () => {
  await act(async () => root.render(<RecordingFilePlayback segment={first} loadedSegments={loaded} canPlayback canReadEvents={false}
    locale="en" filters={{}} onSelect={selection} onTransition={transition} onBack={jest.fn()}
    filterAction={<button type="button">Filters</button>} actions={<a href="/test-export">Download Recording MP4</a>} />));
  const details = host.querySelector('details')!;
  const summary = details.querySelector('summary')!;
  const side = host.querySelector('aside')!;
  expect(summary.textContent).toBe('Alert Details');
  expect(details.open).toBe(false);
  expect(side.firstElementChild?.getAttribute('aria-label')).toBe('Loaded camera recordings');
  expect(side.querySelector('a[href="/test-export"]')?.closest('details')).toBeNull();
  expect(host.querySelector('#recordings-file-workspace > div:first-child')?.textContent).toContain('Filters');
  await act(async () => summary.click());
  expect(details.open).toBe(true);
  await act(async () => summary.click());
  expect(details.open).toBe(false);
});

it('shows the selected camera location and excludes clips with conflicting explicit lineage', async () => {
  const lineage = { siteId: 'site-1', floorId: 'floor-1', zoneId: 'zone-1' };
  const clip = (id: string, location: Partial<typeof lineage> = {}) => catalogSegment(catalogItem({
    id, cameraName: 'Safety demo', kind: 'event_clip', ...lineage, ...location,
  }));
  const target = { ...clip('selected'), floorName: 'Ground floor', zoneName: 'Receiving' };
  const absentLineage = catalogSegment(catalogItem({ id: 'no-lineage', kind: 'event_clip', siteId: null, floorId: null, zoneId: null }));
  const files = [target, absentLineage, clip('other-site', { siteId: 'site-2' }), clip('other-floor', { floorId: 'floor-2' }), clip('other-zone', { zoneId: 'zone-2' })];
  await act(async () => root.render(<RecordingFilePlayback segment={target} loadedSegments={files} canPlayback canReadEvents={false}
    locale="en" filters={{}} onSelect={selection} onTransition={transition} siteName="Rameez Supermarket" />));
  const sidebar = host.querySelector('[aria-label="Loaded camera recordings"]')!;
  expect(sidebar.textContent).toContain('Rameez Supermarket › Ground floor › Receiving');
  expect(sidebar.querySelector('h3')?.textContent).toContain('Safety demo');
  expect(Array.from(sidebar.querySelectorAll('img')).map(image => image.getAttribute('src'))).toEqual([
    '/web-api/media/recordings/no-lineage/thumbnail', '/web-api/media/recordings/selected/thumbnail',
  ]);
});

it('rechecks a destination owner, detaches old media and starts only at the actual seekable offset', async () => {
  await render(); await click('Play recording'); const old = host.querySelector('video')!;
  await seek(70_000);
  expect(transport.mock.calls[0][0]).toBe('/web-api/recording-catalog/recordings/next?includeFidelity=1');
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
  expect(transport.mock.calls.every(call => call[0] === '/web-api/recording-catalog/recordings/first?includeFidelity=1')).toBe(true);
});

it('uses one bounded camera/time lookup with the current lineage and kind when the file is not loaded', async () => {
  loaded = [first]; filters = { siteId: 'site-1', floorId: 'floor-1', zoneId: 'zone-1', kind: 'unknown', from: 0, to: 180_000 };
  const filteredItem = { ...item('next', 60_000, 120_000), floorId: 'floor-1', zoneId: 'zone-1' };
  transport.mockImplementation(async (url: string) => ({ ok: true, json: async () => String(url).includes('/recording-catalog?')
    ? { data: [filteredItem], meta: { ...catalogMeta, hasNextPage: false, nextCursor: null } }
    : { item: filteredItem } } as Response));
  await render(); await click('Play recording'); await seek(70_000);
  const query = new URL(transport.mock.calls[0][0], window.location.origin).searchParams;
  expect(Object.fromEntries(query)).toEqual({ cameraId: 'camera-1', from: '70000', to: '70000', limit: '100', includeFidelity: '1', siteId: 'site-1', floorId: 'floor-1', zoneId: 'zone-1', kind: 'unknown' });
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
  expect(transition).not.toHaveBeenCalled(); expect(host.textContent).toContain('Playback finished. No next recording was found among the loaded files.');
  expect(transport).toHaveBeenCalledTimes(1);
});

it('reports a normal finish without attempting continuation when capture bounds are unknown', async () => {
  selected = catalogSegment(catalogItem({ id: 'unknown-bounds', cameraId: 'camera-1', capture: null, sortAt: 0 }));
  loaded = [selected];
  await render(); await click('Play recording'); const video = host.querySelector('video')!; await metadata(video);
  await act(async () => video.dispatchEvent(new Event('loadeddata'))); video.currentTime = 60;
  await act(async () => video.dispatchEvent(new Event('ended')));
  expect(host.textContent).toContain('Playback finished.');
  expect(transition).not.toHaveBeenCalled(); expect(transport).not.toHaveBeenCalled();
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

it('stops playback and ignores a pending seek when a sidebar file is selected', async () => {
  let release!: (response: Response) => void; transport.mockImplementation(() => new Promise<Response>(resolve => { release = resolve; }));
  selection.mockImplementation((target: RecordingSegment) => { selected = target; root.render(view()); });
  await render(); await click('Play recording'); const old = host.querySelector('video')!; await seek(70_000);
  const sidebar = host.querySelector('[aria-label="Loaded camera recordings"]')!;
  await act(async () => (sidebar.querySelectorAll('li > button')[1] as HTMLButtonElement).click());
  expect(selection).toHaveBeenCalledWith(next); expect(host.querySelector('video')).toBeNull(); expect(old.getAttribute('src')).toBeNull();
  await act(async () => release({ ok: true, json: async () => ({ item: item('next', 60_000, 120_000) }) } as Response));
  expect(transition).not.toHaveBeenCalled(); expect(host.querySelector('video')).toBeNull();
});

it('cancels pending seek when Live suspends playback and does not restart after closing', async () => {
  let release!: (response: Response) => void; transport.mockImplementation(() => new Promise<Response>(resolve => { release = resolve; }));
  await render(); await click('4h'); await click('Play recording'); const old = host.querySelector('video')!; await seek(70_000);
  suspended = true; await render();
  expect(old.getAttribute('src')).toBeNull(); expect(host.querySelector('video')).toBeNull();
  suspended = false; await render();
  await act(async () => release({ ok: true, json: async () => ({ item: item('next', 60_000, 120_000) }) } as Response));
  expect(transition).not.toHaveBeenCalled(); expect(host.querySelector('video')).toBeNull();
  expect([...host.querySelectorAll('button')].find(button => button.textContent === '4h')?.getAttribute('aria-pressed')).toBe('true');
});

it('requires the latest page authority callback even after a successful exact owner read', async () => {
  transition.mockReturnValue(false); await render(); await click('Play recording'); const old = host.querySelector('video'); await seek(70_000);
  expect(host.querySelector('video')).toBeNull(); expect(old?.getAttribute('src')).toBeNull(); expect(host.textContent).toContain('Playback did not move');
});

it('opens the owner-linked continuous file at the event time even under the AI Clips filter', async () => {
  const destination = item('continuous-1', 60_000, 120_000);
  const continuous = { ...destination, kind: 'continuous' as const };
  const alert = catalogItem({ id: 'alerts:a', sourceId: 'a', sourceOwner: 'alerts', kind: 'event_clip', capture: null,
    occurrence: { eventId: 'a', incidentId: null, cameraId: 'camera-1', occurredAt: 72_000, typeKey: 'test', typeLabel: null, description: '', severity: 'high', severitySource: 'original_event' } });
  selected = readCatalogSelection({ item: alert, continuousContext: { sourceId: continuous.sourceId, atUtc: 72_000 } });
  loaded = [selected]; filters = { kind: 'event_clip' };
  transport.mockResolvedValue({ ok: true, json: async () => ({ item: continuous }) });
  await render();
  expect(host.querySelector('video')).toBeNull();
  await click('Open Moment in Full Continuous Stream');
  expect(transport).toHaveBeenCalledTimes(1);
  expect(transport.mock.calls[0][0]).toBe('/web-api/recording-catalog/recordings/continuous-1?includeFidelity=1');
  expect(transition).toHaveBeenCalledWith(catalogSegment(continuous));
  const video = host.querySelector('video')!;
  expect(video.hasAttribute('autoplay')).toBe(false);
  await metadata(video);
  expect(video.currentTime).toBe(12);
  await act(async () => video.dispatchEvent(new Event('seeked')));
  expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1);
});

it('does not start a continuous target whose camera, site or type no longer matches', async () => {
  const alert = catalogItem({ id: 'alerts:a', sourceId: 'a', sourceOwner: 'alerts', kind: 'event_clip', capture: null,
    occurrence: { eventId: 'a', incidentId: null, cameraId: 'camera-1', occurredAt: 72_000, typeKey: 'test', typeLabel: null, description: '', severity: 'high', severitySource: 'original_event' } });
  selected = readCatalogSelection({ item: alert, continuousContext: { sourceId: 'x', atUtc: 72_000 } });
  loaded = [selected];
  await render();
  for (const patch of [{ cameraId: 'different' }, { siteId: 'different' }, { kind: 'unknown' as const }]) {
    transport.mockResolvedValue({ ok: true, json: async () => ({ item: catalogItem({ ...item('x', 60_000, 120_000), kind: 'continuous', ...patch }) }) });
    await click('Open Moment in Full Continuous Stream');
    expect(transition).not.toHaveBeenCalled();
    expect(host.querySelector('video')).toBeNull();
    expect(host.textContent).toContain('Playback did not move');
  }
});
