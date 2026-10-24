'use client';

import * as React from 'react';
import type { ResolvedTenantMenuConfig } from '@/lib/menu-config';
import { MenuConfigProvider } from '@/components/providers/menu-config-provider';
import { ThemeProvider } from '@/components/providers/theme-provider';
import { ToastProvider } from '@/components/ui/toast';
import { Toaster } from '@/components/ui/toaster';
import { SessionProvider } from 'next-auth/react';
import { IdleLogout } from '@/components/providers/idle-logout';
import { PwaProvider } from '@/components/providers/pwa-provider';
import { LocaleProvider } from '@/components/providers/locale-provider';
import { EffectiveAccessProvider } from '@/components/providers/effective-access-provider';
import { LegalAcceptanceProvider } from '@/components/providers/legal-acceptance-provider';
import { AuthenticatedLifetime } from '@/components/providers/authenticated-lifetime';

let workerPromise: Promise<void> | null = null;

async function enableMocking() {
  if (typeof window === 'undefined') return null;
  if (!('serviceWorker' in navigator)) return null;

  // The mock-server import has to sit inside a positively tested branch rather
  // than behind an early `return`. Webpack folds this `if` away when the build
  // has NEXT_PUBLIC_MSW set to anything but 'on' and then never creates the
  // chunk; written as a guard clause it shipped msw's 234 kB into every
  // production build, where nothing ever fetches it.
  if (process.env.NEXT_PUBLIC_MSW === 'on') {
    if (!workerPromise) {
      workerPromise = import('@/mocks/browser')
        .then(async ({ worker }) => {
          await worker.start({
            onUnhandledRequest: 'bypass',
            serviceWorker: {
              url: '/mockServiceWorker.js',
            },
          });
        })
        .catch((error) => {
          console.error('[MSW] failed to start', error);
          workerPromise = null;
        });
    }
  }

  return workerPromise;
}
export function AppProviders({
  children,
  menuConfig,
}: {
  children: React.ReactNode;
  menuConfig: ResolvedTenantMenuConfig;
}) {
  React.useEffect(() => {
    const shouldMock = process.env.NEXT_PUBLIC_MSW === 'on';
    if (shouldMock) {
      enableMocking();
    }
  }, []);

  return (
    <MenuConfigProvider value={menuConfig}>
      <SessionProvider>
        <AuthenticatedLifetime>
        <LocaleProvider>
          <LegalAcceptanceProvider>
            <EffectiveAccessProvider>
              <IdleLogout />
              <PwaProvider>
                <ThemeProvider attribute="class" defaultTheme="dark" enableSystem>
                  <ToastProvider>
                    {children}
                    <Toaster />
                  </ToastProvider>
                </ThemeProvider>
              </PwaProvider>
            </EffectiveAccessProvider>
          </LegalAcceptanceProvider>
        </LocaleProvider>
        </AuthenticatedLifetime>
      </SessionProvider>
    </MenuConfigProvider>
  );
}
