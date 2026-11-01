'use client';

import * as React from 'react';
import { useSession } from 'next-auth/react';
import { useLocale, useTranslations } from 'next-intl';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { AUTHENTICATED_SCOPE_CHANGED_EVENT } from '@/lib/authenticated-scope';
import { installAuthenticatedFetch } from '@/lib/authenticated-fetch-adapter';
import { clearOperatorReadingSnapshots } from '@/lib/operator-reading-cache';

export function AuthenticatedLifetime({ children }: { children: React.ReactNode }) {
  const scope = useAuthenticatedScope();
  const locale = useLocale();
  const installationKey = JSON.stringify([scope, locale]);
  const { update } = useSession();
  const t = useTranslations('shell.auth');
  const [blocked, setBlocked] = React.useState(false);
  const [installedScope, setInstalledScope] = React.useState<string | null>();
  const synchronizing = React.useRef(false);
  React.useLayoutEffect(() => {
    clearOperatorReadingSnapshots();
    const remove = installAuthenticatedFetch(scope, locale);
    setInstalledScope(installationKey);
    return remove;
  }, [scope, locale]);
  React.useEffect(() => {
    const synchronize = () => {
      if (synchronizing.current) return;
      synchronizing.current = true;
      clearOperatorReadingSnapshots();
      setBlocked(true);
      void update().then(() => setBlocked(false)).catch(() => undefined)
        .finally(() => { synchronizing.current = false; });
    };
    window.addEventListener(AUTHENTICATED_SCOPE_CHANGED_EVENT, synchronize);
    return () => window.removeEventListener(AUTHENTICATED_SCOPE_CHANGED_EVENT, synchronize);
  }, [update]);
  if (blocked || installedScope !== installationKey) {
    return <div role="status" className="p-8">{t('signingInDescription')}</div>;
  }
  // Remount providers and page-local state before a new login can render old results.
  return <React.Fragment key={scope ?? 'signed-out'}>{children}</React.Fragment>;
}
