/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { RecordingSegment } from '@veyviz/shared';
import { loadedRecordingCoverage, RecordingTimeline } from './recording-timeline';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));

const file = (id: string, start: number, end: number, cameraId = 'camera-a'): RecordingSegment => ({
  id, cameraId, start: new Date(start).toISOString(), end: new Date(end).toISOString(), hasMedia: true,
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
    expect(host.querySelector('video, img, audio, source')).toBeNull();
    const buttons = host.querySelectorAll('button');
    expect(buttons[0].disabled).toBe(true);
    await act(async () => buttons[1].click());
    expect(onSelect).toHaveBeenCalledWith(next);
    expect(host.innerHTML).not.toContain('/clip');
    await act(async () => root.render(<RecordingTimeline segment={active} loadedSegments={[next]} locale="ar" onSelect={onSelect} />));
    expect(host.textContent).toContain('الملفات المحملة');
    expect(host.firstElementChild?.getAttribute('dir')).toBe('rtl');
    expect(host.querySelector('[aria-label="حدود المخطط الزمني"]')?.getAttribute('dir')).toBe('ltr');
    expect(host.querySelectorAll('button')).toHaveLength(2);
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
