'use client';

import * as React from 'react';
import { usePathname } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useSession } from 'next-auth/react';
import { ContextPanel, ContextPanelProvider } from '@/components/layout/context-panel';
import { OperatorShell } from '@/components/layout/operator-shell';
import { Sidebar, SidebarNav } from '@/components/layout/sidebar';
import { TopBar } from '@/components/layout/top-bar';
import { useRouter } from '@/i18n/navigation';
import { isRtlLocale, stripLocaleFromPathname } from '@/lib/i18n';
import { getRouteContext } from '@/lib/shell-context';
import { cn } from '@/lib/utils';
import {
  isOperatorSession,
  useLegalAcceptance,
} from '@/components/providers/legal-acceptance-provider';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { BILLING_RECOVERY_ROUTE, isPayOnlyAccess, isPayOnlyExemptPath } from '@/lib/menu-config';
import { useGlobalSiteOptionsSync } from '@/hooks/use-global-site-options';
import { useShellStore } from '@/store/shell';
import { sessionRecoveryLogin } from '@/lib/auth/session-recovery';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { useGlobalSiteScope } from '@/hooks/use-global-site-scope';
import type { EnabledTicketingNavigation } from '@/lib/ticketing-navigation';

// `/billing` joins these because a lapsed customer has no enabled menus: rendering the sidebar
// and top bar around them would offer navigation to screens their subscription no longer buys.
// Same shape as `/legal/accept` — signed in, blocked, one screen, no chrome.
const AUTH_ROUTES = [
  '/login',
  '/register',
  '/legal/accept',
  '/legal/docs',
  '/billing',
];

function isAuthRoute(pathname?: string | null) {
  if (!pathname) return false;
  return AUTH_ROUTES.some((route) => pathname.startsWith(route));
}

export function AppShell({ children, ticketingNavigation }: {
  children: React.ReactNode;
  ticketingNavigation?: EnabledTicketingNavigation;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const locale = useLocale();
  const tShell = useTranslations('shell.auth');
  const { data: session, status } = useSession();
  const identityScope = useAuthenticatedScope();
  const { ready: siteReady, invalidSite } = useGlobalSiteScope();
  const legal = useLegalAcceptance();
  const { access, loading: accessLoading } = useEffectiveAccess();
  const normalizedPathname = stripLocaleFromPathname(pathname);
  // Alerts owns internal queue/inspector scrolling; its percentage heights need a bounded shell.
  const viewportAlerts = normalizedPathname === '/alerts';
  const scrollWithinViewport = viewportAlerts || normalizedPathname === '/recordings';
  const authRoute = isAuthRoute(normalizedPathname);
  const isAuthenticated = Boolean(identityScope);
  const routeContext = getRouteContext(normalizedPathname);
  // LEGAL-001: staff are not customers. See the legal gate below, and `isOperatorSession`.
  const operatorSession = isOperatorSession(session);
  // `!operatorSession` is not redundant with the legal terms and it is not pre-existing caution: it
  // is a hole this fix would otherwise OPEN. The operator's legal error is what holds this false
  // today, so exempting them from the gate would switch on `useSites` and `useInventoryCameras` and
  // point the console at two more customer APIs `PlatformRealmGuard` refuses.
  const globalSiteOptionsEnabled =
    isAuthenticated &&
    !authRoute &&
    !operatorSession &&
    !legal.loading &&
    !legal.error &&
    legal.status?.productAccessAllowed !== false;
  const globalSiteOptionsResetKey = identityScope ?? '';
  const [expanded, setExpanded] = React.useState(false);
  const setSidebarOpen = useShellStore((state) => state.setSidebarOpen);
  const hoverTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const siteAuthority = useGlobalSiteOptionsSync({
    enabled: globalSiteOptionsEnabled,
    resetKey: globalSiteOptionsResetKey,
  });

  React.useEffect(() => {
    if (authRoute) return;
    const target = sessionRecoveryLogin(status, session?.error, window.location.href, window.location.origin, locale);
    if (target) router.replace(target as Parameters<typeof router.replace>[0]);
  }, [authRoute, locale, pathname, router, session?.error, status]);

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

  // BILL-001: a lapsed customer keeps sign-in, and every screen routes them to "pay to restore".
  // Same shape as the legal gate above — signed in, blocked, one screen — and it lives here rather
  // than in MenuRouteGate because the gate only guards the four routes that use it and its no-route
  // fallback is shared with tenants that have simply had every menu disabled. AppShell wraps every
  // route in `app/[locale]/layout.tsx`, so this one expression is the choke point for all of them.
  //
  // The exemption list is PAY_ONLY_EXEMPT_PREFIXES, not `authRoute`. Reusing AUTH_ROUTES here was
  // the round-3 defect: that list means "no product chrome", and `/reports/template` is on it as a
  // headless print surface — which handed a product screen an entitlement exemption and landed a
  // lapsed customer on an access-denied page instead of `/billing`. Coverage is now the default and
  // each exemption is named and justified beside the constant.
  //
  // KNOWN GAP, declared rather than closed in this lane. "Choke point" is true once the access
  // summary has resolved and false before it: while `accessLoading` is true `payOnly` is false, so a
  // covered route that is ALSO chrome-free falls through to `if (authRoute)` below and renders its
  // children for that window. TWO routes are in that class, not one — an earlier version of this
  // comment named only the first, and the second is the one that mattered:
  //  - `/reports/template` renders a loading placeholder until its own `accessLoading` clears
  //    (`app/[locale]/reports/template/page.tsx:211`) and an access-denied page after (`:226`), so
  //    nothing leaks and nothing happens.
  //  - `/register` was worse, because its render is not passive: it auto-starts a Keycloak
  //    registration on mount (`app/[locale]/register/register-client.tsx:45-50`), so a lapsed
  //    customer cold-loading it left for Keycloak before the redirect below could fire. That is
  //    closed one layer up, in `middleware.ts`, which refuses the ARRIVAL whenever the request
  //    carries a session — the only place with the answer before anything renders. Nothing in this
  //    file can close it: a cold load starts at `status === 'loading'`, where `isAuthenticated` is
  //    false too, so `payOnly` and `isAuthenticated` are both false in exactly the window that
  //    needed guarding.
  // What remains open here is the render, not a side effect: a covered chrome-free route may paint
  // for one access-summary round trip. The ordering test in
  // `app/[locale]/billing/page.spec.ts:174` compares source POSITIONS and cannot see this — it
  // proves the pay-only branch sits above the chrome-free one, not that the chrome-free one is
  // unreachable while access is loading. Closing it means holding every covered route until access
  // resolves, which changes first paint for every screen; that is a shell-wide change, not a
  // billing one.
  const payOnly =
    isAuthenticated &&
    !accessLoading &&
    !isPayOnlyExemptPath(normalizedPathname) &&
    isPayOnlyAccess(access);

  React.useEffect(() => {
    if (!payOnly) {
      return;
    }
    router.replace(BILLING_RECOVERY_ROUTE as Parameters<typeof router.replace>[0]);
  }, [payOnly, router]);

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

  if (payOnly) {
    // The replace above is already in flight. Rendering here would flash the sidebar and the
    // screens the subscription no longer buys. This has to sit ABOVE the chrome-free branch: a
    // covered route can also be chrome-free (`/reports/template` is), and the chrome-free branch
    // renders `children` — so below it the redirect would fire and the screen would render anyway.
    return null;
  }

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

  // STAFF GET STAFF CHROME. Above the legal gate and above the product shell, because a member of
  // Veyviz staff is not a customer in either respect: they hold no acceptance rows (LEGAL-001) and
  // they have no cameras, no sites and no product menus, so every piece of customer furniture below
  // this line is either empty or a refused request for them.
  //
  // This is the second half of the owner's "its operator console not product users" — the first half
  // is `confineOperatorSession` in `middleware.ts`, which stops them ARRIVING on a customer route.
  // That one eliminates the class; this one makes the console look like what it is. Both are needed:
  // without the redirect a bookmark still lands on a product screen, and without this shell the
  // console still renders inside the customer sidebar whose logo caused the report.
  if (operatorSession) {
    return <OperatorShell>{children}</OperatorShell>;
  }

  // LEGAL-001: the three active legal documents are CUSTOMER end-user terms, and seeding them onto
  // the operator realm is forbidden — so an operator holds no acceptance rows and never will. The
  // console therefore does not consult customer legal status at all, rather than consulting it and
  // passing: `productAccessAllowed` would be false for an operator, so merely reaching the read
  // would move this wall rather than remove it.
  //
  // `LegalAcceptanceProvider` also declines to make the request, so this term is the second of two
  // independent halves rather than the only one. It is still load-bearing on its own: the provider
  // starts an authenticated session at `loading: true` before its effect runs, which is the first
  // of the three customer cases below.
  if (
    !authRoute &&
    !operatorSession &&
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
      <div className={cn('bg-background text-foreground flex', scrollWithinViewport ? 'h-dvh min-h-0 overflow-hidden' : 'min-h-screen')}>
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
          <div className="sticky top-0 flex h-dvh w-full flex-col overflow-hidden">
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <Sidebar expanded={expanded} ticketingNavigation={ticketingNavigation} />
            </div>
          </div>
        </aside>

        <div className={cn('flex min-w-0 flex-1 flex-col', scrollWithinViewport && 'min-h-0')}>
          <TopBar
            routeContext={routeContext}
            sidebarNavContent={<SidebarNav ticketingNavigation={ticketingNavigation} onNavigate={() => setSidebarOpen(false)} />}
          />
          <main className={cn('flex-1 overflow-y-auto overflow-x-hidden', scrollWithinViewport && 'min-h-0')}>
            <div className={cn('app-page-padding safe-px', viewportAlerts && 'h-full min-h-0')}>
              {!siteReady ? (
                <div role="status" className="px-6 py-12 text-center">
                  <h1 className="text-lg font-semibold">
                    {invalidSite ? tShell('siteUnavailableTitle') : siteAuthority.error
                      ? tShell('siteErrorTitle') : tShell('siteLoadingTitle')}
                  </h1>
                  <p className="text-muted-foreground mt-2 text-sm">
                    {invalidSite ? tShell('siteUnavailableDescription') : tShell('siteLoadingDescription')}
                  </p>
                  {siteAuthority.error ? <button type="button" className="mt-4 rounded border px-4 py-2"
                    onClick={siteAuthority.refetch}>{tShell('siteRetry')}</button> : null}
                </div>
              ) : children}
            </div>
          </main>
        </div>

        <ContextPanel routeContext={routeContext} />
      </div>
    </ContextPanelProvider>
  );
}
