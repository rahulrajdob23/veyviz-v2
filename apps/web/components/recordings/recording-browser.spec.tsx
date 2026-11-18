/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { RecordingSegment } from '@veyviz/shared';
import { RecordingBrowser, type RecordingBrowserCamera } from './recording-browser';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));

const cameras: RecordingBrowserCamera[] = [
  { id: 'camera-a', segmentCameraId: 'camera-a', name: 'Entrance', siteName: 'North site', floorName: 'Ground floor', zoneName: 'Lobby' },
  { id: 'camera-b', segmentCameraId: 'camera-b', name: 'Loading bay', siteName: 'North site' },
];
const recording: RecordingSegment = {
  id: 'recording-a', cameraId: 'camera-a', label: 'Door opened',
  start: '2026-11-08T10:00:00Z', end: '2026-11-08T10:01:12Z',
  vaultKey: 'private-provider-locator', signedUrl: 'https://private.invalid/video',
};

describe('recording directory', () => {
  let host: HTMLDivElement;
  let root: Root;
  const onSelect = jest.fn();
  const render = async (segments: RecordingSegment[] = [recording], locale = 'en') => {
    await act(async () => { root.render(<RecordingBrowser cameras={cameras} segments={segments} onSelect={onSelect} locale={locale} />); });
  };
  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    onSelect.mockReset();
  });
  afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); });

  it('keeps empty cameras navigable and selects metadata without allocating a player', async () => {
    await render();
    expect(host.querySelectorAll('section')).toHaveLength(1);
    expect(host.querySelector('table')).not.toBeNull();
    expect(host.querySelector('section[aria-label="Entrance"] button[aria-expanded]')?.getAttribute('aria-expanded')).toBe('true');
    expect([...host.querySelectorAll('details')].find(value => value.textContent?.includes('Cameras with no matches'))?.open).toBe(false);
    await act(async () => [...host.querySelectorAll('summary')].find(value => value.textContent?.includes('Cameras with no matches'))!.click());
    expect(host.textContent).toContain('No recordings match these filters.');
    expect(host.querySelector('img')).toBeNull();
    await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="Open player: Entrance · Door opened"]')!.click(); });
    expect(onSelect).toHaveBeenCalledWith(recording);
    expect(host.querySelector('video, audio, iframe, source')).toBeNull();
    expect(host.innerHTML).not.toContain('/clip');
    expect(host.innerHTML).not.toContain('private-provider-locator');
    expect(host.innerHTML).not.toContain('private.invalid');
    expect(host.querySelector('tbody tr td')?.textContent).toBe('Recording');
    expect(host.textContent).toContain('1:12');
  });

  it('keeps multiple camera groups open without starting video', async () => {
    await render([recording, { ...recording, id: 'second', cameraId: 'camera-b' }]);
    const groups = [...host.querySelectorAll<HTMLButtonElement>('section button[aria-expanded]')];
    expect(groups.map(group => group.getAttribute('aria-expanded'))).toEqual(['true', 'false']);
    expect(host.querySelectorAll('table')).toHaveLength(1);
    await act(async () => groups[1].click());
    expect(groups.map(group => group.getAttribute('aria-expanded'))).toEqual(['true', 'true']);
    expect(host.querySelectorAll('table')).toHaveLength(2);
    expect(host.querySelector('video')).toBeNull(); expect(onSelect).not.toHaveBeenCalled();
  });

  it('switches to a flat list without exposing segments outside the supplied camera scope', async () => {
    await render([recording, { ...recording, id: 'foreign-recording', cameraId: 'foreign-camera', label: 'Private other camera' }]);
    const grid = Array.from(host.querySelectorAll('button')).find(button => button.textContent?.startsWith('Flat List'))!;
    await act(async () => { grid.click(); });
    expect(grid.getAttribute('aria-pressed')).toBe('true');
    expect(host.querySelectorAll('section')).toHaveLength(0);
    expect(host.querySelectorAll('img')).toHaveLength(0);
    expect(host.textContent).not.toContain('Private other camera');
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('opens scoped Live and Play independently from the clickable flat row', async () => {
    const onOpenLive = jest.fn();
    await act(async () => { root.render(<RecordingBrowser cameras={cameras} segments={[recording]}
      onSelect={onSelect} locale="en" onOpenLive={onOpenLive} canOpenLive={id => id === 'camera-a'} />); });
    const grid = [...host.querySelectorAll('button')].find(button => button.textContent?.startsWith('Flat List'))!;
    await act(async () => grid.click());
    const row = host.querySelector<HTMLTableRowElement>('tbody tr')!;
    const [live, play] = row.querySelectorAll('button');
    await act(async () => live.click());
    expect(onOpenLive).toHaveBeenCalledWith('camera-a');
    expect(onSelect).not.toHaveBeenCalled();
    await act(async () => play.click());
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(recording, 'play');
    await act(async () => row.click());
    expect(onSelect).toHaveBeenCalledTimes(2);
  });

  it('searches camera names and location labels, with no claim of server-wide completeness', async () => {
    await render();
    const search = host.querySelector('input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'Lobby');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.querySelectorAll('section')).toHaveLength(1);
    expect(host.querySelector('section')?.getAttribute('aria-label')).toBe('Entrance');
    expect(host.textContent).not.toContain('Loading bay');
  });

  it('renders Arabic RTL and truthful unavailable time for invalid source metadata', async () => {
    await render([{ ...recording, start: 'invalid', end: 'invalid' }], 'ar');
    expect(host.firstElementChild?.getAttribute('dir')).toBe('rtl');
    expect(host.textContent).toContain('الوقت غير متاح');
    expect([...host.querySelectorAll('tbody td[dir="ltr"]')].at(-1)?.textContent).toBe('—');
    expect(host.innerHTML).not.toContain('Invalid Date');
  });

  it('keeps a large unloaded camera inventory collapsed without mounting media or thousands of rows', async () => {
    const many = Array.from({ length: 5000 }, (_, index) => ({ id: `camera-${index}`, segmentCameraId: `camera-${index}`, name: `Camera ${index}`, siteName: 'Site' }));
    await act(async () => { root.render(<RecordingBrowser cameras={many} segments={[]} onSelect={onSelect} locale="en" />); });
    expect(host.querySelectorAll('section')).toHaveLength(0);
    expect(host.querySelector('img, video, audio, source, iframe')).toBeNull();
    expect(host.textContent).toContain('Cameras with no matches (5000)');
  });
});
