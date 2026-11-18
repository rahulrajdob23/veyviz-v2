/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { RecordingSegment } from '@veyviz/shared';
import { loadedRecordingCoverage, RecordingTimeline } from './recording-timeline';
import { catalogItem } from './catalog-test-data';
import { catalogSegment } from './catalog';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));

const file = (id: string, start: number, end: number, cameraId = 'camera-a'): RecordingSegment => ({
  id, cameraId, start: new Date(start).toISOString(), end: new Date(end).toISOString(), hasMedia: true,
});

it('seeks once on timeline drag release only when playback is authorized', async () => {
  const host = document.createElement('div'); const root = createRoot(host); const seek = jest.fn();
  const active = file('active', 0, 10000);
  const view = (allowed: boolean) => <RecordingTimeline segment={active} loadedSegments={[active]} locale="en" onSelect={() => undefined} canSeekUtc={allowed} onSeekUtc={seek} />;
  try {
    await act(async () => root.render(view(true)));
    const track = host.querySelector<HTMLElement>('[data-testid="recording-timeline-track"]')!;
    Object.defineProperty(track, 'getBoundingClientRect', { value: () => ({ left: 10, width: 100 }) });
    Object.defineProperty(track, 'setPointerCapture', { value: jest.fn() });
    const pointer = (type: string, x: number) => { const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x }); Object.defineProperty(event, 'pointerId', { value: 1 }); return event; };
    await act(async () => { track.dispatchEvent(pointer('pointerdown', 30)); track.dispatchEvent(pointer('pointermove', 60)); });
    expect(seek).not.toHaveBeenCalled();
    await act(async () => track.dispatchEvent(pointer('pointerup', 60)));
    expect(seek).toHaveBeenCalledTimes(1); expect(seek).toHaveBeenCalledWith(5000);
    await act(async () => root.render(view(false)));
    await act(async () => { track.dispatchEvent(pointer('pointerdown', 60)); track.dispatchEvent(pointer('pointerup', 60)); });
    expect(seek).toHaveBeenCalledTimes(1);
    await act(async () => root.render(view(true)));
    await act(async () => track.dispatchEvent(pointer('pointerdown', 30)));
    await act(async () => root.render(view(false)));
    await act(async () => root.render(view(true)));
    await act(async () => track.dispatchEvent(pointer('pointerup', 60)));
    expect(seek).toHaveBeenCalledTimes(1);
  } finally { await act(async () => root.unmount()); }
});

it('uses authorized owner-specific stills and a placeholder without fetching playback media', async () => {
  const host = document.createElement('div'); const root = createRoot(host);
  const alert = catalogSegment(catalogItem({ id: 'catalog-alert', sourceId: 'alert-a', sourceOwner: 'alerts', cameraId: 'camera-a',
    capture: { from: 0, to: 1000 }, media: { owner: 'alerts', sourceId: 'alert-a', thumbnail: true, playback: true } }));
  const missing = catalogSegment(catalogItem({ id: 'catalog-missing', sourceId: 'file-b', cameraId: 'camera-a',
    capture: { from: 1000, to: 2000 }, media: { owner: 'recordings', sourceId: 'file-b', thumbnail: false, playback: true } }));
  try {
    await act(async () => root.render(<RecordingTimeline segment={alert} loadedSegments={[missing]} locale="en" onSelect={() => undefined} />));
    expect([...host.querySelectorAll('img')].map(image => image.getAttribute('src'))).toEqual(['/web-api/media/alerts/alert-a/preview']);
    expect(host.textContent).toContain('Thumbnail unavailable');
    await act(async () => host.querySelector('img')!.dispatchEvent(new Event('error')));
    expect(host.querySelector('img')).toBeNull();
    expect(host.querySelector('video, audio, source')).toBeNull(); expect(host.innerHTML).not.toContain('/clip');
  } finally { await act(async () => root.unmount()); }
});

it('computes gaps from the union of loaded intervals without claiming a full-day recording', () => {
  const result = loadedRecordingCoverage([file('later', 5000, 6000), file('overlap', 1000, 3000), file('first', 0, 2000), file('touching', 3000, 4000), file('foreign', 0, 10000, 'camera-b')], 'camera-a');
  expect(result.files.map(item => item.segment.id)).toEqual(['first', 'overlap', 'touching', 'later']);
  expect(result.gaps).toEqual([{ from: 4000, to: 5000 }]);
  expect([result.from, result.to]).toEqual([0, 6000]);
});

it('excludes malformed intervals and keeps absent coverage distinct from zero', () => {
  expect(loadedRecordingCoverage([{ ...file('invalid', 0, 1), start: 'invalid' }, file('reverse', 10, 0)], 'camera-a'))
    .toEqual({ files: [], gaps: [], from: undefined, to: undefined });
  expect(loadedRecordingCoverage([file('zero', 0, 0)], 'camera-a')).toMatchObject({ from: 0, to: 0, gaps: [] });
});

it('selects a loaded file passively and labels gaps as incomplete metadata, including RTL', async () => {
  const host = document.createElement('div'); const root = createRoot(host); const onSelect = jest.fn();
  const active = file('active', 0, 2000); const next = file('next', 3000, 4000);
  try {
    await act(async () => root.render(<RecordingTimeline segment={active} loadedSegments={[active, next]} locale="en" onSelect={onSelect} />));
    expect(host.textContent).toContain('Gaps do not prove footage is absent');
    expect(host.querySelector('video, audio, source')).toBeNull();
    expect([...host.querySelectorAll('img')].map(image => image.getAttribute('src'))).toEqual([
      '/web-api/media/recordings/active/thumbnail', '/web-api/media/recordings/next/thumbnail',
    ]);
    const buttons = host.querySelectorAll<HTMLButtonElement>('section > ul:first-of-type button');
    expect(buttons[0].disabled).toBe(true);
    await act(async () => buttons[1].click());
    expect(onSelect).toHaveBeenCalledWith(next);
    expect(host.innerHTML).not.toContain('/clip');
    await act(async () => root.render(<RecordingTimeline segment={active} loadedSegments={[next]} locale="ar" onSelect={onSelect} />));
    expect(host.textContent).toContain('الملفات المحملة');
    expect(host.firstElementChild?.getAttribute('dir')).toBe('rtl');
    expect(host.querySelector('[aria-label="حدود المخطط الزمني"]')?.getAttribute('dir')).toBe('ltr');
    expect(host.querySelectorAll('section > ul:first-of-type button')).toHaveLength(2);
    expect(host.querySelector('[aria-label="تكبير المخطط الزمني"]')).not.toBeNull();
  } finally { await act(async () => root.unmount()); }
});

it('exposes a keyboard UTC value and actual media position without starting a passive file selection', async () => {
  const host = document.createElement('div'); const root = createRoot(host); const onSeekUtc = jest.fn();
  try {
    await act(async () => root.render(<RecordingTimeline segment={file('first', 0, 2000)} loadedSegments={[]} locale="ar" onSelect={() => undefined}
      seekFrom={0} seekTo={10_000} positionUtc={1000} canSeekUtc onSeekUtc={onSeekUtc} />));
    const input = host.querySelector('input')!;
    expect(input.getAttribute('dir')).toBe('ltr'); expect(input.getAttribute('aria-valuetext')).toBe('1970-01-01T00:00:00.000Z');
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '5000'); input.dispatchEvent(new Event('input', { bubbles: true })); });
    expect(input.getAttribute('aria-valuetext')).toBe('1970-01-01T00:00:05.000Z');
    await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === 'الانتقال إلى الوقت')!.click());
    expect(onSeekUtc).toHaveBeenCalledWith(5000); expect(host.querySelector('time')?.dateTime).toBeDefined(); expect(host.querySelector('video')).toBeNull();
  } finally { await act(async () => root.unmount()); }
});

it('seeks authorized event markers only during an explicitly started seekable session', async () => {
  const host = document.createElement('div'); const root = createRoot(host); const seek = jest.fn();
  const segment = { ...file('first', 0, 10_000), alertMarkers: [
    { id: 'one', at: new Date(2000).toISOString(), type: 'Door', severity: 'high' },
    { id: 'two', at: new Date(8000).toISOString(), type: 'Motion', severity: 'low' },
  ] };
  const render = (canReadEvents: boolean, canSeekUtc: boolean) => <RecordingTimeline segment={segment} loadedSegments={[]} locale="en"
    onSelect={() => undefined} seekFrom={0} seekTo={10_000} positionUtc={5000} canReadEvents={canReadEvents} canSeekUtc={canSeekUtc} onSeekUtc={seek} />;
  try {
    await act(async () => root.render(render(false, true)));
    expect(host.querySelector('[aria-label^="Door ·"]')).toBeNull();
    await act(async () => root.render(render(true, false)));
    const marker = host.querySelector<HTMLButtonElement>('[aria-label^="Door ·"]')!;
    expect(marker.disabled).toBe(true); marker.click(); expect(seek).not.toHaveBeenCalled();
    await act(async () => root.render(render(true, true)));
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label^="Door ·"]')!.click());
    expect(seek).toHaveBeenLastCalledWith(2000);
    await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Next event')!.click());
    expect(seek).toHaveBeenLastCalledWith(8000);
  } finally { await act(async () => root.unmount()); }
});
