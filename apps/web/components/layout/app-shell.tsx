'use client';

import * as React from 'react';
import { usePathname } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useSession } from 'next-auth/react';
import { ContextPanel, ContextPanelProvider } from '@/components/layout/context-panel';
import { Sidebar, SidebarNav } from '@/components/layout/sidebar';
import { TopBar } from '@/components/layout/top-bar';
import { useRouter } from '@/i18n/navigation';
import { isRtlLocale, stripLocaleFromPathname } from '@/lib/i18n';
import { getRouteContext } from '@/lib/shell-context';
import { cn } from '@/lib/utils';
import { useLegalAcceptance } from '@/components/providers/legal-acceptance-provider';
import { useGlobalSiteOptionsSync } from '@/hooks/use-global-site-options';

const AUTH_ROUTES = ['/login', '/register', '/reports/template', '/legal/accept', '/legal/docs'];

function isAuthRoute(pathname?: string | null) {
  if (!pathname) return false;
  return AUTH_ROUTES.some((route) => pathname.startsWith(route));
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const locale = useLocale();
  const tShell = useTranslations('shell.auth');
  const { data: session, status } = useSession();
  const legal = useLegalAcceptance();
  const normalizedPathname = stripLocaleFromPathname(pathname);
  const authRoute = isAuthRoute(normalizedPathname);
  const isAuthenticated = status === 'authenticated' && !session?.error;
  const routeContext = getRouteContext(normalizedPathname);
  const globalSiteOptionsEnabled =
    isAuthenticated &&
    !authRoute &&
    !legal.loading &&
    !legal.error &&
    legal.status?.productAccessAllowed !== false;
  const globalSiteOptionsResetKey = [
    session?.tenant ?? '',
    session?.user?.email ?? '',
    session?.user?.name ?? '',
    session?.authMode ?? '',
  ].join(':');
  const [expanded, setExpanded] = React.useState(false);
  const hoverTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  useGlobalSiteOptionsSync({
    enabled: globalSiteOptionsEnabled,
    resetKey: globalSiteOptionsResetKey,
  });

  React.useEffect(() => {
    if (!isAuthenticated || authRoute || legal.loading) {
      return;
    }
    if (legal.status && !legal.status.productAccessAllowed) {
      const next = pathname || '/';
      const target = `/legal/accept?next=${encodeURIComponent(next)}`;
      router.replace(target as Parameters<typeof router.replace>[0]);
    }
  }, [authRoute, isAuthenticated, legal.loading, legal.status, pathname, router]);

  const handleSidebarEnter = React.useCallback(() => {
    if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
    setExpanded(true);
  }, []);

  const handleSidebarLeave = React.useCallback(() => {
    hoverTimerRef.current = setTimeout(() => setExpanded(false), 100);
  }, []);

  React.useEffect(
    () => () => {
      if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
    },
    [],
  );

  if (authRoute) {
    return (
      <div className="bg-background text-foreground flex min-h-screen">
        <main className="flex min-h-screen flex-1 flex-col">{children}</main>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="bg-background text-foreground grid min-h-screen place-items-center px-6 text-center">
        <div>
          <h1 className="text-lg font-semibold">{tShell('signingInTitle')}</h1>
          <p className="text-muted-foreground mt-2 text-sm">{tShell('signingInDescription')}</p>
        </div>
      </div>
    );
  }

  if (
    !authRoute &&
    (legal.loading || Boolean(legal.error) || (legal.status && !legal.status.productAccessAllowed))
  ) {
    return (
      <div className="bg-background text-foreground grid min-h-screen place-items-center px-6 text-center">
        <div>
          <h1 className="text-lg font-semibold">{tShell('legalGateTitle')}</h1>
          <p className="text-muted-foreground mt-2 text-sm">
            {legal.error ?? tShell('legalGateDescription')}
          </p>
        </div>
      </div>
    );
  }

  return (
    <ContextPanelProvider>
      <div className="bg-background text-foreground flex min-h-screen">
        <aside
          onMouseEnter={handleSidebarEnter}
          onMouseLeave={handleSidebarLeave}
          className={cn(
            'border-border glass-panel relative hidden flex-shrink-0 flex-col backdrop-blur-sm xl:flex',
            'transition-[width] duration-200 ease-in-out',
            isRtlLocale(locale) ? 'border-l' : 'border-r',
            expanded ? 'w-60' : 'w-16',
          )}
          style={expanded ? { zIndex: 40 } : undefined}
        >
          <div className="sticky top-0 flex h-screen w-full flex-col overflow-hidden">
            <div className="flex flex-1 flex-col overflow-y-auto overflow-x-hidden">
              <Sidebar expanded={expanded} />
            </div>
          </div>
        </aside>

        {expanded ? (
          <div
            className="fixed inset-0 z-30 2xl:hidden"
            onClick={() => setExpanded(false)}
            aria-hidden
          />
        ) : null}

        <div className="flex min-w-0 flex-1 flex-col">
          <TopBar routeContext={routeContext} sidebarNavContent={<SidebarNav />} />
          <main className="flex-1 overflow-y-auto overflow-x-hidden">
            <div className="app-page-padding safe-px">{children}</div>
          </main>
        </div>

        <ContextPanel routeContext={routeContext} />
      </div>
    </ContextPanelProvider>
  );
}
