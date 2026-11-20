export type BrowserInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
};

declare global {
  interface Window {
    __veyvizPwaInstall?: { prompt: BrowserInstallPromptEvent | null; installed: boolean };
  }
}

export const PWA_INSTALL_STATE_EVENT = 'veyviz:pwa-install';

// Browser install events belong to the document, not an authenticated provider's lifetime.
export const PWA_INSTALL_PROMPT_SCRIPT = `(() => {
  if (window.__veyvizPwaInstall) return;
  const state = window.__veyvizPwaInstall = { prompt: null, installed: false };
  const notify = () => window.dispatchEvent(new Event('${PWA_INSTALL_STATE_EVENT}'));
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    state.prompt = event;
    state.installed = false;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    state.prompt = null;
    state.installed = true;
    notify();
  });
})();`;
