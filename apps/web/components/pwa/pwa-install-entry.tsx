'use client';

import * as React from 'react';
import { CheckCircle2, Download, ExternalLink, RefreshCw, XCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { usePwa } from '@/components/providers/pwa-provider';
import { cn } from '@/lib/utils';

export function PwaInstallEntry({ compact = false }: { compact?: boolean }) {
  const t = useTranslations('pwa');
  const { installApp, installAvailability, reloadForUpdate, updateAvailable } = usePwa();
  const [installing, setInstalling] = React.useState(false);

  const install = async () => {
    if (installAvailability !== 'prompt') return;
    setInstalling(true);
    try {
      await installApp();
    } finally {
      setInstalling(false);
    }
  };

  const icon =
    installAvailability === 'installed' ? (
      <CheckCircle2 className="h-4 w-4" />
    ) : installAvailability === 'unavailable' ? (
      <XCircle className="h-4 w-4" />
    ) : installAvailability === 'browser-menu' ? (
      <ExternalLink className="h-4 w-4" />
    ) : (
      <Download className="h-4 w-4" />
    );
  const label =
    installAvailability === 'installed'
      ? t('alreadyInstalled')
      : installAvailability === 'browser-menu'
        ? t('installFromBrowserMenu')
        : installAvailability === 'unavailable'
          ? t('installationUnavailable')
          : installing
            ? t('installing')
            : t('installApp');

  return (
    <div
      data-testid="pwa-persistent-install-entry"
      className={cn(
        'border-border bg-card flex min-w-0 flex-wrap items-center gap-3 rounded-lg border p-3 sm:flex-nowrap',
        compact && 'mb-2 w-full',
      )}
    >
      <span className="text-muted-foreground flex-shrink-0">{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{label}</p>
        {!compact ? (
          <p className="text-muted-foreground text-xs">{t('installDescription')}</p>
        ) : null}
      </div>
      {installAvailability === 'prompt' ? (
        <Button
          type="button"
          size="sm"
          className="shrink-0"
          onClick={() => void install()}
          disabled={installing}
        >
          {t('installApp')}
        </Button>
      ) : null}
      {updateAvailable ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="shrink-0"
          onClick={reloadForUpdate}
        >
          <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
          {t('updateReady')}
        </Button>
      ) : null}
    </div>
  );
}
