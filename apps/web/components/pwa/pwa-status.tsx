'use client';

import * as React from 'react';
import { Download, RefreshCw, WifiOff } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { usePwa } from '@/components/providers/pwa-provider';

export function PwaStatus() {
  const t = useTranslations('pwa');
  const {
    canInstall,
    installApp,
    isOnline,
    queueCount,
    reloadForUpdate,
    syncing,
    updateAvailable,
  } = usePwa();
  const [installing, setInstalling] = React.useState(false);

  const handleInstall = async () => {
    setInstalling(true);
    try {
      await installApp();
    } finally {
      setInstalling(false);
    }
  };

  const shouldRender = !isOnline || queueCount > 0 || syncing || updateAvailable || canInstall;
  if (!shouldRender) return null;

  return (
    <div className="flex items-center gap-2">
      {!isOnline ? (
        <span
          data-testid="pwa-offline-indicator"
          className={cn(
            'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.16em]',
            'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
          )}
        >
          <WifiOff className="h-3.5 w-3.5" />
          {t('offline')}
        </span>
      ) : null}

      {syncing ? (
        <span
          data-testid="pwa-syncing-indicator"
          className={cn(
            'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.16em]',
            'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300',
          )}
        >
          <RefreshCw className="h-3.5 w-3.5 animate-spin" />
          {t('syncing')}
        </span>
      ) : null}

      {queueCount > 0 ? (
        <span
          data-testid="pwa-queue-count"
          className={cn(
            'inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.16em]',
            'border-slate-400/40 bg-slate-500/10 text-slate-700 dark:text-slate-200',
          )}
        >
          {t('queued', { count: queueCount })}
        </span>
      ) : null}

      {updateAvailable ? (
        <Button
          data-testid="pwa-update-button"
          type="button"
          size="sm"
          variant="outline"
          className="h-8 rounded-full px-3 text-[11px] uppercase tracking-[0.16em]"
          onClick={reloadForUpdate}
        >
          {t('updateReady')}
        </Button>
      ) : null}

      {canInstall ? (
        <Button
          data-testid="pwa-install-button"
          type="button"
          size="sm"
          variant="outline"
          className="h-8 rounded-full px-3 text-[11px] uppercase tracking-[0.16em]"
          onClick={handleInstall}
          disabled={installing}
        >
          <Download className="mr-1.5 h-3.5 w-3.5" />
          {installing ? t('installing') : t('installApp')}
        </Button>
      ) : null}
    </div>
  );
}
