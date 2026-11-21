/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { PwaProvider, usePwa } from '../providers/pwa-provider';
import { PwaInstallEntry } from './pwa-install-entry';
import { PWA_INSTALL_PROMPT_SCRIPT } from '@/lib/pwa/install-prompt';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => null }));

let pwa: ReturnType<typeof usePwa>;
function InstallSurface() {
  pwa = usePwa();
  return <PwaInstallEntry compact />;
}

function installEvent(outcome: 'accepted' | 'dismissed', prompt = jest.fn().mockResolvedValue(undefined)) {
  return Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
    prompt,
    userChoice: Promise.resolve({ outcome, platform: 'web' }),
  });
}

describe('profile installation', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let standalone: EventTarget & { matches: boolean };

  beforeAll(() => { window.eval(PWA_INSTALL_PROMPT_SCRIPT); });

  beforeEach(async () => {
    window.__veyvizPwaInstall!.prompt = null;
    window.__veyvizPwaInstall!.installed = false;
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    standalone = Object.assign(new EventTarget(), { matches: false });
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => standalone });
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: {} });
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => root.render(<PwaProvider><InstallSurface /></PwaProvider>));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it('shows usable browser and iOS instructions when no native prompt is offered', async () => {
    expect(pwa.installAvailability).toBe('browser-menu');
    await act(async () => container.querySelector('button')!.click());
    expect(container.querySelector('[role="status"]')?.textContent).toContain('installInstructionsBrowser');
    expect(container.textContent).toContain('installInstructionsIos');
    expect(container.querySelector('button')?.disabled).toBe(false);
  });

  it('keeps a prompt offered before the authenticated provider mounts', async () => {
    await act(async () => root.unmount());
    const event = installEvent('dismissed');
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    root = createRoot(container);
    await act(async () => root.render(<PwaProvider><InstallSurface /></PwaProvider>));
    expect(pwa.installAvailability).toBe('prompt');
    await act(async () => container.querySelector('button')!.click());
    expect(event.prompt).toHaveBeenCalledTimes(1);
  });

  it('preserves an offered event across authentication remounts but never revives a consumed event', async () => {
    const event = installEvent('dismissed');
    await act(async () => { window.dispatchEvent(event); });
    await act(async () => root.unmount());
    root = createRoot(container);
    await act(async () => root.render(<PwaProvider><InstallSurface /></PwaProvider>));
    expect(pwa.canInstall).toBe(true);
    await act(async () => container.querySelector('button')!.click());
    await act(async () => root.unmount());
    root = createRoot(container);
    await act(async () => root.render(<PwaProvider><InstallSurface /></PwaProvider>));
    expect(pwa.canInstall).toBe(false);
    expect(await pwa.installApp()).toBe(false);
    expect(event.prompt).toHaveBeenCalledTimes(1);
  });

  it('remembers installation completed while the authenticated provider was unmounted', async () => {
    await act(async () => { window.dispatchEvent(installEvent('dismissed')); });
    await act(async () => root.unmount());
    window.dispatchEvent(new Event('appinstalled'));
    root = createRoot(container);
    await act(async () => root.render(<PwaProvider><InstallSurface /></PwaProvider>));
    expect(pwa.installAvailability).toBe('installed');
    expect(container.querySelector('button')).toBeNull();
    expect(await pwa.installApp()).toBe(false);
  });

  it.each(['accepted', 'dismissed'] as const)('consumes a native prompt once even when %s, then accepts a fresh event', async outcome => {
    const event = installEvent(outcome);
    await act(async () => { window.dispatchEvent(event); });
    expect(pwa.canInstall).toBe(true);
    expect(event.defaultPrevented).toBe(true);
    await act(async () => container.querySelector('button')!.click());
    expect(event.prompt).toHaveBeenCalledTimes(1);
    expect(pwa.canInstall).toBe(false);
    expect(await pwa.installApp()).toBe(false);
    const next = installEvent('dismissed');
    await act(async () => { window.dispatchEvent(next); });
    await act(async () => { await pwa.installApp(); });
    expect(next.prompt).toHaveBeenCalledTimes(1);
  });

  it('recovers from a rejected browser prompt without leaving a broken install button', async () => {
    const event = installEvent('dismissed', jest.fn().mockRejectedValue(new Error('prompt no longer available')));
    await act(async () => { window.dispatchEvent(event); });
    await act(async () => container.querySelector('button')!.click());
    expect(pwa.canInstall).toBe(false);
    expect(container.textContent).toContain('installationHelp');
    expect(container.querySelector('[role="status"]')).not.toBeNull();
  });

  it('does not reuse a pending event across the profile and header buttons', async () => {
    let finish!: () => void;
    const event = installEvent('dismissed', jest.fn().mockReturnValue(new Promise<void>(resolve => { finish = resolve; })));
    await act(async () => { window.dispatchEvent(event); });
    let first!: Promise<boolean>;
    await act(async () => {
      first = pwa.installApp();
      expect(await pwa.installApp()).toBe(false);
    });
    expect(event.prompt).toHaveBeenCalledTimes(1);
    expect(pwa.canInstall).toBe(false);
    await act(async () => { finish(); await first; });
  });

  it('reflects an installed app when the display mode changes and clears native promotion', async () => {
    await act(async () => { window.dispatchEvent(installEvent('dismissed')); });
    await act(async () => {
      standalone.matches = true;
      standalone.dispatchEvent(new Event('change'));
      window.dispatchEvent(new Event('appinstalled'));
    });
    expect(pwa.installAvailability).toBe('installed');
    expect(container.textContent).toContain('alreadyInstalled');
    expect(container.querySelector('button')).toBeNull();
    expect(await pwa.installApp()).toBe(false);
  });
});
