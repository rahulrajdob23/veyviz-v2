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

describe('thumbnail-only recording browser', () => {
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
    expect(host.querySelectorAll('section')).toHaveLength(2);
    expect(host.textContent).toContain('No loaded recordings for this camera.');
    const image = host.querySelector('img');
    expect(image?.getAttribute('src')).toBe('/web-api/media/recordings/recording-a/thumbnail');
    expect(image?.getAttribute('loading')).toBe('lazy');
    await act(async () => { (host.querySelector('[aria-label="View recording details: Entrance · Door opened"]') as HTMLButtonElement).click(); });
    expect(onSelect).toHaveBeenCalledWith(recording);
    expect(host.querySelector('video, audio, iframe, source')).toBeNull();
    expect(host.innerHTML).not.toContain('/clip');
    expect(host.innerHTML).not.toContain('private-provider-locator');
    expect(host.innerHTML).not.toContain('private.invalid');
    expect(host.textContent).toContain('Kind unavailable');
    expect(host.textContent).toContain('1:12');
  });

  it('uses a still placeholder on thumbnail failure and retries for a different recording', async () => {
    await render();
    await act(async () => { host.querySelector('img')!.dispatchEvent(new Event('error')); });
    expect(host.querySelector('img')).toBeNull();
    expect(host.textContent).toContain('Thumbnail unavailable');
    await render([{ ...recording, id: 'recording-b' }]);
    expect(host.querySelector('img')?.getAttribute('src')).toBe('/web-api/media/recordings/recording-b/thumbnail');
    expect(host.querySelector('video')).toBeNull();
  });

  it('switches to a flat grid without exposing segments outside the supplied camera scope', async () => {
    await render([recording, { ...recording, id: 'foreign-recording', cameraId: 'foreign-camera', label: 'Private other camera' }]);
    const grid = Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Grid')!;
    await act(async () => { grid.click(); });
    expect(grid.getAttribute('aria-pressed')).toBe('true');
    expect(host.querySelectorAll('section')).toHaveLength(0);
    expect(host.querySelectorAll('img')).toHaveLength(1);
    expect(host.textContent).not.toContain('Private other camera');
    expect(onSelect).not.toHaveBeenCalled();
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
    expect(host.textContent).toContain('المدة غير متاحة');
    expect(host.innerHTML).not.toContain('Invalid Date');
  });
});
