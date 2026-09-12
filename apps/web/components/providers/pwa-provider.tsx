'use client';

import * as React from 'react';
import { createServiceWorkerUpdateCoordinator } from '@/lib/pwa/service-worker-update';
import { useSession } from 'next-auth/react';
import { buildPwaScope } from '@/lib/pwa/scope';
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

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
};

type PwaContextValue = {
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
  const { data: session } = useSession();
  const scope = React.useMemo(
    () => buildPwaScope(session?.tenant, session?.user?.email),
    [session?.tenant, session?.user?.email],
  );
  const [isOnline, setIsOnline] = React.useState(true);
  const [isInstalled, setIsInstalled] = React.useState(false);
  const [browserInstallSupported, setBrowserInstallSupported] = React.useState(false);
  const [queueCount, setQueueCount] = React.useState(0);
  const [syncing, setSyncing] = React.useState(false);
  const [updateAvailable, setUpdateAvailable] = React.useState(false);
  const [deferredInstallPrompt, setDeferredInstallPrompt] =
    React.useState<BeforeInstallPromptEvent | null>(null);
  const registrationRef = React.useRef<ServiceWorkerRegistration | null>(null);
  const updateCoordinatorRef = React.useRef(createServiceWorkerUpdateCoordinator());

  const refreshQueueState = React.useCallback(async () => {
    const [reportRecipientsQueueCount, polygonsQueueCount] = await Promise.all([
      getReportRecipientsQueueCount(scope),
      getPolygonsQueueCount(scope),
    ]);
    setQueueCount(reportRecipientsQueueCount + polygonsQueueCount);
  }, [scope]);

  const flushQueue = React.useCallback(async () => {
    if (!scope || typeof window === 'undefined' || !window.navigator.onLine) {
      await refreshQueueState();
      return;
    }

    setSyncing(true);
    try {
      await Promise.all([flushReportRecipientsQueue(scope), flushPolygonsQueue(scope)]);
    } finally {
      setSyncing(false);
      await refreshQueueState();
    }
  }, [refreshQueueState, scope]);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;

    setIsOnline(window.navigator.onLine);
    setIsInstalled(detectStandalone());
    setBrowserInstallSupported(window.isSecureContext && 'serviceWorker' in window.navigator);

    const handleOnline = () => {
      setIsOnline(true);
      void flushQueue();
    };
    const handleOffline = () => setIsOnline(false);
    const handleInstalled = () => {
      setIsInstalled(true);
      setDeferredInstallPrompt(null);
    };
    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setDeferredInstallPrompt(event as BeforeInstallPromptEvent);
    };
    const handleQueueChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ scope?: string }>).detail;
      if (!detail?.scope || detail.scope === scope) {
        void refreshQueueState();
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('appinstalled', handleInstalled);
    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt as EventListener);
    window.addEventListener(PWA_QUEUE_EVENT, handleQueueChanged as EventListener);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('appinstalled', handleInstalled);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt as EventListener);
      window.removeEventListener(PWA_QUEUE_EVENT, handleQueueChanged as EventListener);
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
    if (!deferredInstallPrompt) return false;

    await deferredInstallPrompt.prompt();
    const choice = await deferredInstallPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      setDeferredInstallPrompt(null);
      return true;
    }
    return false;
  }, [deferredInstallPrompt]);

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
