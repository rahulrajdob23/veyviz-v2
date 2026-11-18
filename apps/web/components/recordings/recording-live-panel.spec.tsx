/** @jest-environment jsdom */
import React, { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { LiveCamera } from '@/lib/live-camera';
import { RecordingLivePanel } from './recording-live-panel';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
const mockMounted: string[] = [];
const mockReleased: string[] = [];
jest.mock('@/components/live/sd-playback-surface', () => {
  const R = require('react') as typeof React;
  return { __esModule: true, default: ({ camera, demandActive }: { camera: LiveCamera; demandActive: boolean }) => {
    R.useEffect(() => { mockMounted.push(camera.id); return () => { mockReleased.push(camera.id); }; }, [camera.id]);
    return R.createElement('div', { 'data-testid': 'live-surface', 'data-camera': camera.id, 'data-demand': String(demandActive) });
  } };
});

const camera = (id: string): LiveCamera => ({ id, name: `Camera ${id}`, site: 'site-a', agentId: 'agent-a', status: 'online', fps: 15, alertCount: 0, streams: { sd: '', hd: '' }, rtspUrl: '' });
const cameras = [camera('one'), camera('two')];

beforeEach(() => { mockMounted.length = 0; mockReleased.length = 0; (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

it('switches the authorized camera and releases the old playback demand on close', async () => {
  const host = document.createElement('div'); const root = createRoot(host); const close = jest.fn();
  function Fixture() {
    const [selected, setSelected] = useState('one');
    return <RecordingLivePanel cameras={cameras} cameraId={selected} onCameraChange={setSelected} onClose={close} locale="en" />;
  }
  try {
    await act(async () => root.render(<Fixture />));
    expect(host.querySelector('[data-testid="live-surface"]')?.getAttribute('data-camera')).toBe('one');
    expect(host.querySelector('[data-testid="live-surface"]')?.getAttribute('data-demand')).toBe('true');
    const select = host.querySelector<HTMLSelectElement>('select')!;
    await act(async () => { select.value = 'two'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(mockReleased).toEqual(['one']); expect(mockMounted).toEqual(['one', 'two']);
    expect(host.querySelector('[data-testid="live-surface"]')?.getAttribute('data-camera')).toBe('two');
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Close live feed"]')!.click());
    expect(close).toHaveBeenCalledTimes(1); expect(mockReleased).toEqual(['one', 'two']);
    expect(host.querySelector('[data-testid="live-surface"]')).toBeNull();
  } finally { await act(async () => root.unmount()); }
});

it('releases demand while minimized and resumes only the selected camera when restored', async () => {
  const host = document.createElement('div'); const root = createRoot(host);
  try {
    await act(async () => root.render(<RecordingLivePanel cameras={cameras} cameraId="one" onCameraChange={jest.fn()} onClose={jest.fn()} locale="en" />));
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Minimize live feed"]')!.click());
    expect(host.querySelector('[data-testid="live-surface"]')).toBeNull(); expect(mockReleased).toEqual(['one']);
    expect(host.querySelector('button[aria-label="Restore live feed"]')?.getAttribute('aria-expanded')).toBe('false');
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Restore live feed"]')!.click());
    expect(mockMounted).toEqual(['one', 'one']);
  } finally { await act(async () => root.unmount()); }
});

it('stops a feed removed from the supplied authorized camera list', async () => {
  const host = document.createElement('div'); const root = createRoot(host);
  const props = { cameraId: 'one', onCameraChange: jest.fn(), onClose: jest.fn(), locale: 'en' };
  try {
    await act(async () => root.render(<RecordingLivePanel {...props} cameras={cameras} />));
    await act(async () => root.render(<RecordingLivePanel {...props} cameras={[cameras[1]]} />));
    expect(mockReleased).toEqual(['one']); expect(host.querySelector('[data-testid="live-surface"]')).toBeNull();
    expect(host.textContent).toContain('unavailable for live playback');
  } finally { await act(async () => root.unmount()); }
});

it('moves by keyboard and pointer without leaving the viewport', async () => {
  const host = document.createElement('div'); const root = createRoot(host);
  const oldWidth = Object.getOwnPropertyDescriptor(window, 'innerWidth'); const oldHeight = Object.getOwnPropertyDescriptor(window, 'innerHeight');
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 800 }); Object.defineProperty(window, 'innerHeight', { configurable: true, value: 600 });
  try {
    await act(async () => root.render(<RecordingLivePanel cameras={cameras} cameraId="one" onCameraChange={jest.fn()} onClose={jest.fn()} locale="en" />));
    const panel = host.querySelector<HTMLElement>('[aria-label="Live camera feed"]')!;
    const handle = host.querySelector<HTMLButtonElement>('button[aria-label="Move live window with arrow keys"]')!;
    const start = parseFloat(panel.style.left);
    await act(async () => handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
    expect(parseFloat(panel.style.left)).toBe(start - 20);
    await act(async () => {
      handle.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 100, clientY: 100, button: 0 }));
      window.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 9999, clientY: 9999 }));
      window.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
    });
    expect(parseFloat(panel.style.left)).toBeLessThanOrEqual(390); expect(parseFloat(panel.style.top)).toBeLessThanOrEqual(320);
    expect(parseFloat(panel.style.left)).toBeGreaterThanOrEqual(0); expect(parseFloat(panel.style.top)).toBeGreaterThanOrEqual(0);
  } finally {
    await act(async () => root.unmount());
    if (oldWidth) Object.defineProperty(window, 'innerWidth', oldWidth);
    if (oldHeight) Object.defineProperty(window, 'innerHeight', oldHeight);
  }
});
