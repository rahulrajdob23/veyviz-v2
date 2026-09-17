'use client';

import * as React from 'react';
import Image from 'next/image';
import Link from 'next/link';
import type { Route } from 'next';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { LogOut } from 'lucide-react';
import { useSession } from 'next-auth/react';
import { brandAssetUrl, getBrandSurfaceAssets } from '@/lib/brand-assets';
import { stripLocaleFromPathname } from '@/lib/i18n';
import { performLogout } from '@/lib/logout';
import {
  PLATFORM_AREA_PREFIX,
  PLATFORM_STAFF_PATH,
  activeNavHref,
} from '@/lib/platform/operator-portal';
import { cn } from '@/lib/utils';

/**
 * The chrome a member of Veyviz staff gets. Not the product's.
 *
 * The owner's report was "its operator console not product users so clicking the logo icon shouldn't
 * show the dashboard tab and access denied". The logo was one symptom of one cause: every screen in
 * this application is wrapped in `AppShell`, `AppShell` renders the customer sidebar, and that sidebar
 * hard-codes a logo pointing at the customer dashboard. Staff got the customer's furniture.
 *
 * WHY THIS IS A SEPARATE SHELL RATHER THAN A BRANCH INSIDE THE CUSTOMER ONE. A branch would leave the
 * two audiences sharing a component, so every future change to the product sidebar is another chance
 * to leak a customer destination into the console. A staff session reaching this file cannot render a
 * product nav item, because there is no product nav item in it to render.
 *
 * WHY NOT NEXT.JS ROUTE GROUPS, which is the other way to draw this line and the one the architecture
 * proposal reaches for. Route groups would move twenty-one product directories, split the locale
 * layout, delete `AUTH_ROUTES`, relocate the tenant-derived menu config, and redden `app-shell.spec.ts`
 * — and TENANT-001 has already been decided, under which the console needs its own HOST and this whole
 * question gets re-answered. Doing the directory move now is doing it twice. This file is the boundary
 * the owner asked for at the cost of one component; the route-group move stays available and cheaper
 * once TENANT-001 lands, because the console's own libraries are imported by nothing in the product.
 *
 * NO CUSTOMER API IS CALLED FROM HERE, and that is not incidental. `PlatformRealmGuard` confines the
 * operator realm to `/api/platform/**`, so the product's own chrome — sites, cameras, the alert
 * counter, the effective-access summary — is a row of refused requests for a staff session. This shell
 * reads the session it already has and nothing else.
 *
 * **THAT SENTENCE IS TRUE OF THIS FILE AND NOT OF THE SHELL AS A WHOLE, and the exception is named here
 * rather than left to be discovered.** `app-shell.tsx` calls `useEffectiveAccess()` unconditionally,
 * above the branch that chooses this component, so a staff session still fires ONE customer read that
 * `PlatformRealmGuard` refuses. It is pre-existing and it is harmless — the summary is only consumed by
 * product chrome that never renders for staff — but a reader who took the paragraph above as a
 * whole-console guarantee would be wrong. The narrow fix is to gate that hook on `!operatorSession`, the
 * way `globalSiteOptionsEnabled` already is; it belongs to whichever lane next touches that hook's
 * loading contract, because `access` is read by the pay-only redirect and moving it is not a one-liner.
 */

/**
 * Where staff may go. The list existed for one destination so that a second would be an entry rather
 * than a layout edit — and Staff is that second entry, added as one line.
 *
 * **THE HIGHLIGHT RULE HAD TO CHANGE WITH IT, and it is the defect a second entry was always going to
 * expose.** Customers was highlighted by `isPlatformAreaPath`, which is true of EVERY console path
 * including this new one — so on the Staff screen both tabs would have read as the current page, and
 * `aria-current="page"` would have been announced twice. `activeNavHref` picks the longest entry that
 * matches instead, so the most specific destination wins and exactly one does.
 */
const OPERATOR_NAV = [
  { href: PLATFORM_AREA_PREFIX, labelKey: 'navCustomers' },
  { href: PLATFORM_STAFF_PATH, labelKey: 'navStaff' },
] as const;

export function OperatorShell({ children }: { children: React.ReactNode }) {
  const t = useTranslations('platform.shell');
  const pathname = usePathname();
  const normalizedPathname = stripLocaleFromPathname(pathname);
  const { data: session } = useSession();

  // Matches the sidebar's own resolution so the emblem does not invert against the operator's theme.
  const [isDarkMode, setIsDarkMode] = React.useState(false);
  React.useEffect(() => {
    setIsDarkMode(window.matchMedia('(prefers-color-scheme: dark)').matches);
  }, []);
  const emblemSrc = brandAssetUrl(getBrandSurfaceAssets(isDarkMode ? 'dark' : 'light').icon);

  const signOut = async () => {
    await performLogout({
      tenant: session?.tenant ?? undefined,
      idToken: session?.idToken ?? undefined,
    });
  };

  return (
    <div className="bg-background text-foreground flex min-h-screen flex-col">
      <header className="border-border bg-background/95 sticky top-0 z-40 border-b backdrop-blur">
        <div className="flex items-center gap-4 px-4 py-2">
          {/* THE LOGO GOES HOME, AND HOME IS THE CONSOLE. The customer dashboard is not this
              audience's home and never was; sending staff there produced the refusal the owner
              reported. */}
          <Link
            href={PLATFORM_AREA_PREFIX as Route}
            aria-label={t('homeLabel')}
            className="flex flex-shrink-0 items-center gap-2"
          >
            {/* DECORATIVE, and deliberately not given an alt of its own. The link already carries
                `homeLabel` and the words beside it already say Veyviz, so a third announcement is
                noise to a screen reader — and the only honest alt text for the mark is the company
                name, which is identical in every locale and so cannot pass the copy gate that
                (correctly) refuses an Arabic string equal to its English original. */}
            <span className="relative block h-7 w-7">
              <Image src={emblemSrc} alt="" fill className="object-contain" priority />
            </span>
            <span className="text-sm font-semibold">{t('title')}</span>
          </Link>

          <nav aria-label={t('navLabel')} className="flex items-center gap-1">
            {OPERATOR_NAV.map((item) => {
              const active =
                item.href ===
                activeNavHref(
                  normalizedPathname,
                  OPERATOR_NAV.map((entry) => entry.href),
                );
              return (
                <Link
                  key={item.href}
                  href={item.href as Route}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'rounded-md px-3 py-1.5 text-sm transition-colors',
                    active
                      ? 'bg-muted text-foreground font-medium'
                      : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                  )}
                >
                  {t(item.labelKey)}
                </Link>
              );
            })}
          </nav>

          <div className="flex-1" />

          {/* Who is signed in, said plainly. A staff account on a shared machine is exactly the case
              where "which of us is this" matters, and there is no product user menu here to carry it.
              IT USED TO BE `hidden sm:inline` — invisible on a narrow window, which is the shape a
              second operator's laptop actually has, and the one case this line exists for. */}
          <span className="text-muted-foreground text-xs">
            {t('signedInAs', {
              account: session?.user?.email ?? session?.user?.name ?? t('unnamedAccount'),
            })}
          </span>
          <button
            type="button"
            onClick={() => void signOut()}
            className={cn(
              'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
              'flex items-center gap-2 rounded-md px-3 py-1.5 text-sm transition-colors',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500',
            )}
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            {t('signOut')}
          </button>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto">{children}</main>
    </div>
  );
}
