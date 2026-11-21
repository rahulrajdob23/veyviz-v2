'use client';

import * as React from 'react';
import { createServiceWorkerUpdateCoordinator } from '@/lib/pwa/service-worker-update';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import {
  PWA_QUEUE_EVENT,
  flushReportRecipientsQueue,
  getReportRecipientsQueueCount,
} from '@/lib/pwa/report-recipients';
import { flushPolygonsQueue, getPolygonsQueueCount } from '@/lib/pwa/polygons';
import {
  resolvePwaInstallAvailability,
  type PwaInstallAvailability,
} from '@/lib/pwa/install-state';
import { PWA_INSTALL_STATE_EVENT, type BrowserInstallPromptEvent } from '@/lib/pwa/install-prompt';

type PwaContextValue = {
  scope: string | null;
  canInstall: boolean;
  installApp: () => Promise<boolean>;
  isInstalled: boolean;
  installAvailability: PwaInstallAvailability;
  isOnline: boolean;
  queueCount: number;
  refreshQueueState: () => Promise<void>;
  reloadForUpdate: () => void;
  syncing: boolean;
  updateAvailable: boolean;
};

const PwaContext = React.createContext<PwaContextValue>({
  scope: null,
  canInstall: false,
  installApp: async () => false,
  isInstalled: false,
  installAvailability: 'unavailable',
  isOnline: true,
  queueCount: 0,
  refreshQueueState: async () => undefined,
  reloadForUpdate: () => undefined,
  syncing: false,
  updateAvailable: false,
});

function detectStandalone() {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone)
  );
}

function isLocalPwaHostname(hostname: string) {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname.endsWith('.localtest.me');
}

function isCertificateRegistrationError(error: unknown) {
  const message =
    error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return (
    message.includes('ssl certificate') ||
    message.includes('certificate error') ||
    message.includes('cert_authority_invalid')
  );
}

function isPwaRegistrationEnabled() {
  if (process.env.NODE_ENV !== 'production' || process.env.NEXT_PUBLIC_MSW === 'on') {
    return false;
  }
  if (typeof window === 'undefined') {
    return false;
  }
  if (process.env.NEXT_PUBLIC_PWA_REGISTER_ON_LOCAL === 'true') {
    return true;
  }
  return !isLocalPwaHostname(window.location.hostname);
}

export function PwaProvider({ children }: { children: React.ReactNode }) {
  const scope = useAuthenticatedScope();
  const lifetime = React.useMemo(() => ({ scope, controller: new AbortController() }), [scope]);
  const lifetimeRef = React.useRef(lifetime);
  lifetimeRef.current = lifetime;
  const [isOnline, setIsOnline] = React.useState(true);
  const [isInstalled, setIsInstalled] = React.useState(false);
  const [browserInstallSupported, setBrowserInstallSupported] = React.useState(false);
  const [queueCount, setQueueCount] = React.useState(0);
  const [syncing, setSyncing] = React.useState(false);
  const [visibleLifetime, setVisibleLifetime] = React.useState(lifetime);
  if (visibleLifetime !== lifetime) {
    setVisibleLifetime(lifetime);
    setQueueCount(0);
    setSyncing(false);
  }
  const [updateAvailable, setUpdateAvailable] = React.useState(false);
  const [deferredInstallPrompt, setDeferredInstallPrompt] =
    React.useState<BrowserInstallPromptEvent | null>(null);
  const registrationRef = React.useRef<ServiceWorkerRegistration | null>(null);
  const updateCoordinatorRef = React.useRef(createServiceWorkerUpdateCoordinator());

  React.useEffect(() => {
    if (lifetime.controller.signal.aborted) lifetime.controller = new AbortController();
    return () => lifetime.controller.abort();
  }, [lifetime]);

  const refreshQueueState = React.useCallback(async () => {
    if (!scope || lifetimeRef.current !== lifetime || lifetime.controller.signal.aborted) return;
    const [reportRecipientsQueueCount, polygonsQueueCount] = await Promise.all([
      getReportRecipientsQueueCount(scope),
      getPolygonsQueueCount(scope),
    ]);
    if (lifetimeRef.current === lifetime && !lifetime.controller.signal.aborted) setQueueCount(reportRecipientsQueueCount + polygonsQueueCount);
  }, [scope, lifetime]);

  const flushQueue = React.useCallback(async () => {
    const isCurrent = () => lifetimeRef.current === lifetime && !lifetime.controller.signal.aborted;
    if (!scope || !isCurrent() || typeof window === 'undefined' || !window.navigator.onLine) {
      await refreshQueueState();
      return;
    }

    setSyncing(true);
    try {
      await Promise.all([flushReportRecipientsQueue(scope, lifetime.controller.signal, isCurrent), flushPolygonsQueue(scope, undefined, lifetime.controller.signal, isCurrent)]);
    } finally {
      if (!isCurrent()) return;
      setSyncing(false);
      await refreshQueueState();
    }
  }, [refreshQueueState, scope, lifetime]);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;

    setIsOnline(window.navigator.onLine);
    setBrowserInstallSupported(window.isSecureContext && 'serviceWorker' in window.navigator);

    const handleOnline = () => {
      setIsOnline(true);
      void flushQueue();
    };
    const handleOffline = () => setIsOnline(false);
    const syncInstallState = () => {
      const state = window.__veyvizPwaInstall;
      setIsInstalled(detectStandalone() || Boolean(state?.installed));
      setDeferredInstallPrompt(state?.prompt ?? null);
    };
    const standalone = window.matchMedia('(display-mode: standalone)');
    const handleQueueChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ scope?: string }>).detail;
      if (!detail?.scope || detail.scope === scope) {
        void refreshQueueState();
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener(PWA_INSTALL_STATE_EVENT, syncInstallState);
    window.addEventListener(PWA_QUEUE_EVENT, handleQueueChanged as EventListener);
    standalone.addEventListener('change', syncInstallState);
    syncInstallState();

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener(PWA_INSTALL_STATE_EVENT, syncInstallState);
      window.removeEventListener(PWA_QUEUE_EVENT, handleQueueChanged as EventListener);
      standalone.removeEventListener('change', syncInstallState);
    };
  }, [flushQueue, refreshQueueState, scope]);

  React.useEffect(() => {
    void refreshQueueState();
  }, [refreshQueueState]);

  React.useEffect(() => {
    if (!isPwaRegistrationEnabled() || typeof window === 'undefined') return;
    if (!('serviceWorker' in navigator)) return;

    let cancelled = false;

    const handleControllerChange = () => {
      updateCoordinatorRef.current.handleControllerChange(() => window.location.reload());
    };

    const register = async () => {
      try {
        const registration = await navigator.serviceWorker.register('/sw.js');
        if (cancelled) return;

        registrationRef.current = registration;
        setUpdateAvailable(Boolean(registration.waiting));

        registration.addEventListener('updatefound', () => {
          const worker = registration.installing;
          if (!worker) return;

          worker.addEventListener('statechange', () => {
            if (worker.state === 'installed' && navigator.serviceWorker.controller) {
              setUpdateAvailable(true);
            }
          });
        });

        navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);
      } catch (error) {
        if (isLocalPwaHostname(window.location.hostname) && isCertificateRegistrationError(error)) {
          return;
        }
        console.warn('[pwa] service worker registration failed', error);
      }
    };

    void register();

    return () => {
      cancelled = true;
      navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
    };
  }, []);

  const installApp = React.useCallback(async () => {
    const state = window.__veyvizPwaInstall;
    const prompt = state?.prompt;
    if (!state || !prompt || state.installed || detectStandalone()) return false;
    // A browser install event is single-use, including dismissal and failure.
    state.prompt = null;
    window.dispatchEvent(new Event(PWA_INSTALL_STATE_EVENT));
    try {
      await prompt.prompt();
      const choice = await prompt.userChoice;
      return choice.outcome === 'accepted';
    } catch {
      return false;
    }
  }, []);

  const reloadForUpdate = React.useCallback(() => {
    const waitingWorker = registrationRef.current?.waiting;
    if (waitingWorker) {
      updateCoordinatorRef.current.requestActivation(waitingWorker);
      return;
    }
    window.location.reload();
  }, []);

  return (
    <PwaContext.Provider
      value={{
        scope,
        canInstall: Boolean(deferredInstallPrompt) && !isInstalled,
        installApp,
        isInstalled,
        installAvailability: resolvePwaInstallAvailability({
          isInstalled,
          hasDeferredPrompt: Boolean(deferredInstallPrompt),
          browserInstallSupported,
        }),
        isOnline,
        queueCount,
        refreshQueueState,
        reloadForUpdate,
        syncing,
        updateAvailable,
      }}
    >
      {children}
    </PwaContext.Provider>
  );
}

export function usePwa() {
  return React.useContext(PwaContext);
}
