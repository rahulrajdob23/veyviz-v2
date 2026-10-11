'use client';

import * as React from 'react';
import { useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useTheme } from 'next-themes';
import { useLocale, useTranslations } from 'next-intl';
import { resolveAuthenticatedDashboardWorkspaceTitle } from '@/lib/dashboard-workspace-title';
import {
  AlertTriangle,
  Building2,
  KeyRound,
  Languages,
  LogOut,
  Menu,
  Moon,
  PanelRight,
  Sun,
} from 'lucide-react';
import { Link, usePathname, useRouter } from '@/i18n/navigation';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ContextPanelSheetContent } from '@/components/layout/context-panel';
import { PwaStatus } from '@/components/pwa/pwa-status';
import { PwaInstallEntry } from '@/components/pwa/pwa-install-entry';
import { useClock } from '@/hooks/use-clock';
import { performLogout } from '@/lib/logout';
import { LOCALES, isRtlLocale, normalizeLocale } from '@/lib/i18n';
import type { ContextPanelType } from '@/lib/shell-context';
import { cn } from '@/lib/utils';
import { buildGlobalSiteSearch, useFiltersStore } from '@/store/filters';
import { useGlobalSiteScope } from '@/hooks/use-global-site-scope';
import { useShellStore } from '@/store/shell';

const decodeJwtPayload = (token?: string): Record<string, unknown> => {
  if (!token) return {};
  const parts = token.split('.');
  if (parts.length < 2) return {};
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
    const json = atob(padded);
    return JSON.parse(json) as Record<string, unknown>;
  } catch {
    return {};
  }
};

interface TopBarProps {
  routeContext?: ContextPanelType;
  sidebarNavContent?: React.ReactNode;
}

export function TopBar({ routeContext = 'none', sidebarNavContent }: TopBarProps) {
  const locale = useLocale();
  const isRtl = isRtlLocale(locale);
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const tBrand = useTranslations('shell.brand');
  const tTopBar = useTranslations('shell.topBar');
  const tSite = useTranslations('inventory.site');
  const tDashboard = useTranslations('dashboard.header');
  const { data: session } = useSession();
  const sessionTenant = session?.tenant;
  const email = session?.user?.email;
  const [businessName, setBusinessName] = React.useState('');
  const workspaceLabel = businessName || tDashboard('dashboardTitle');
  React.useEffect(() => {
    const controller = new AbortController();
    setBusinessName('');
    if (email && sessionTenant) {
      void fetch('/api/auth/discovery', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
        cache: 'no-store',
        signal: controller.signal,
      })
        .then(async (response) => (response.ok ? response.json() : null))
        .then((result) => {
          if (!controller.signal.aborted)
            setBusinessName(resolveAuthenticatedDashboardWorkspaceTitle(result, sessionTenant));
        })
        .catch(() => {});
    }
    return () => controller.abort();
  }, [email, sessionTenant]);
  const { label, iso } = useClock(locale === 'ar' ? 'ar-EG' : 'en-GB');
  const { sidebarOpen, setSidebarOpen, contextPanelOpen, setContextPanelOpen } = useShellStore();
  const { siteId } = useGlobalSiteScope();
  const requestSiteChange = useFiltersStore((state) => state.requestSiteChange);
  const siteOptions = useFiltersStore((state) => state.sites);
  const missingSites = siteOptions.filter((option) => !option.registered);
  const isSiteSelectDisabled = siteOptions.length === 0;
  const tokenPayload = decodeJwtPayload(undefined);
  const tokenGivenName =
    (tokenPayload.given_name as string) ?? (tokenPayload.givenName as string) ?? '';
  const tokenUsername =
    (tokenPayload.preferred_username as string) ?? (tokenPayload.preferredUsername as string) ?? '';
  const rawName = session?.user?.name?.trim() ?? '';
  const fullName = rawName || (tokenPayload.name as string) || '';
  const effectiveFirstName = tokenGivenName || fullName.split(' ')[0] || '';
  const firstInitial = effectiveFirstName ? effectiveFirstName[0] : '';
  const usernameInitial = tokenUsername ? tokenUsername[0] : '';
  const emailInitial = (session?.user?.email || '').split('@')[0]?.[0] || '';
  const avatarInitial = (firstInitial || usernameInitial || emailInitial || 'U').toUpperCase();
  const profileLabel =
    fullName.trim() ||
    tokenUsername.trim() ||
    (typeof tokenPayload.email === 'string' ? tokenPayload.email.trim() : '') ||
    session?.user?.email?.trim() ||
    tTopBar('profileFallback');
  const displayEmail =
    session?.user?.email?.trim() ||
    (typeof tokenPayload.email === 'string' ? tokenPayload.email.trim() : '');
  const [profileOpen, setProfileOpen] = React.useState(false);
  const [themeMounted, setThemeMounted] = React.useState(false);
  const profileRef = React.useRef<HTMLDivElement | null>(null);
  const profileTriggerRef = React.useRef<HTMLButtonElement | null>(null);
  const signOutButtonRef = React.useRef<HTMLButtonElement | null>(null);
  const wasProfileOpenRef = React.useRef(false);
  const profileTriggerId = React.useId();
  const { resolvedTheme, setTheme } = useTheme();
  const isDarkTheme = (themeMounted ? resolvedTheme : 'dark') === 'dark';
  const hasPanelContent = routeContext !== 'none';
  const [isLocalePending, startLocaleTransition] = React.useTransition();
  const activeLocale = normalizeLocale(locale) ?? 'en';
  const compactLocaleLabel = activeLocale.toUpperCase();
  const localeOptions = React.useMemo(
    () =>
      LOCALES.map((value) => ({
        value,
        label: value === 'ar' ? tTopBar('localeArabic') : tTopBar('localeEnglish'),
      })),
    [tTopBar],
  );

  React.useEffect(() => {
    if (sidebarOpen) {
      document.body.classList.add('overflow-hidden');
    } else {
      document.body.classList.remove('overflow-hidden');
    }
    return () => document.body.classList.remove('overflow-hidden');
  }, [sidebarOpen]);

  React.useEffect(() => {
    setThemeMounted(true);
  }, []);

  React.useEffect(() => {
    if (profileOpen) {
      requestAnimationFrame(() => signOutButtonRef.current?.focus());
    } else if (wasProfileOpenRef.current) {
      profileTriggerRef.current?.focus();
    }
    wasProfileOpenRef.current = profileOpen;
  }, [profileOpen]);

  React.useEffect(() => {
    if (!profileOpen) return;
    const handlePointer = (event: PointerEvent) => {
      if (!profileRef.current) return;
      if (!profileRef.current.contains(event.target as Node)) {
        setProfileOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setProfileOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointer, true);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('pointerdown', handlePointer, true);
      document.removeEventListener('keydown', handleKey);
    };
  }, [profileOpen]);

  const handleLogout = async () => {
    await performLogout({
      tenant: session?.tenant ?? undefined,
      idToken: session?.idToken ?? undefined,
      skipLocalSignOutRequest: session?.authMode === 'local-e2e',
    });
  };

  const handleProfileTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown') {
      event.preventDefault();
      setProfileOpen(true);
    }
  };

  const handleProfileMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      setProfileOpen(false);
      return;
    }

    if (
      event.key === 'ArrowDown' ||
      event.key === 'ArrowUp' ||
      event.key === 'Home' ||
      event.key === 'End'
    ) {
      event.preventDefault();
      signOutButtonRef.current?.focus();
    }
  };

  const handleLocaleChange = (nextValue: string) => {
    const nextLocale = normalizeLocale(nextValue);
    if (!nextLocale || nextLocale === activeLocale) {
      return;
    }

    const query = searchParams?.toString();
    const target = query ? `${pathname}?${query}` : pathname;

    startLocaleTransition(() => {
      router.replace(target as Parameters<typeof router.replace>[0], {
        locale: nextLocale,
        scroll: false,
      });
    });
  };

  return (
    <header className="border-border glass-panel safe-pt sticky top-0 z-50 border-b">
      <div className="safe-px flex flex-wrap items-center gap-3 px-4 py-3">
        <div className="flex items-center gap-2 xl:hidden">
          <Sheet
            open={sidebarOpen}
            onOpenChange={(open) => {
              setSidebarOpen(open);
              if (open) setContextPanelOpen(false);
            }}
          >
            <SheetTrigger
              className="border-border bg-background text-foreground focus-visible:ring-ring inline-flex h-10 w-10 items-center justify-center rounded-md border shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2"
              aria-label={tTopBar('toggleNavigation')}
            >
              <Menu className="h-4 w-4" />
            </SheetTrigger>
            <SheetContent
              side={isRtl ? 'right' : 'left'}
              className={cn(
                'border-border w-[min(22rem,92vw)] p-0',
                isRtl ? 'border-l' : 'border-r',
              )}
            >
              <SheetHeader className="sr-only">
                <SheetTitle>{tTopBar('navigationTitle')}</SheetTitle>
                <SheetDescription>{tTopBar('navigationDescription')}</SheetDescription>
              </SheetHeader>
              <div className="px-5 pb-4 pt-6">
                <div className="space-y-0.5">
                  <div className="text-foreground/90 text-sm font-bold uppercase tracking-widest">
                    {tBrand('title')}
                  </div>
                  <p className="text-muted-foreground text-[10px] leading-relaxed opacity-80">
                    {tBrand('subtitle')}
                  </p>
                </div>
              </div>
              {sidebarNavContent ?? null}
            </SheetContent>
          </Sheet>
        </div>

        <div className="hidden items-center gap-2 xl:flex">
          <Building2 className="text-primary h-4 w-4 opacity-60" />
          <span className="text-muted-foreground text-sm font-medium tracking-tight">
            {workspaceLabel}
          </span>
        </div>

        <div className="order-3 flex w-full min-w-0 items-center gap-3 md:order-none md:w-auto md:flex-1">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <Select
              value={siteId}
              onValueChange={(value) => {
                if (value === siteId || !requestSiteChange(value)) return;
                const query = buildGlobalSiteSearch(searchParams?.toString() ?? '', value);
                router.replace(`${pathname}?${query}` as Parameters<typeof router.replace>[0], {
                  scroll: false,
                });
              }}
              disabled={isSiteSelectDisabled}
            >
              <SelectTrigger
                aria-label={
                  siteId === 'all'
                    ? tTopBar('allSites')
                    : (() => {
                      const selected = siteOptions.find((site) => site.id === siteId);
                      return selected ? `${selected.name}${selected.status === 'archived' ? ` (${tSite('archived')})` : ''}`
                        : tTopBar('loadingSites');
                    })()
                }
                className="w-full md:w-[220px] [&>span]:truncate"
              >
                <SelectValue placeholder={tTopBar('loadingSites')} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{tTopBar('allSites')}</SelectItem>
                {siteId !== 'all' && !siteOptions.some((site) => site.id === siteId) ? (
                  <SelectItem value={siteId}>{siteId}</SelectItem>
                ) : null}
                {siteOptions.map((site) => (
                  <SelectItem value={site.id} key={site.id}>
                    {site.name}
                    {site.status === 'archived' ? ` (${tSite('archived')})` : ''}
                    {!site.registered ? ` (${tTopBar('registerMe')})` : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {missingSites.length > 0 ? (
              <Link
                href="/settings"
                className="inline-flex items-center gap-1 text-xs text-amber-400 hover:text-amber-300"
              >
                <AlertTriangle className="h-3 w-3" />
                {tTopBar('sitesNeedRegistration', { count: missingSites.length })}
              </Link>
            ) : null}
          </div>
        </div>

        <div className="order-2 ml-auto flex items-center gap-2 sm:gap-3">
          <div className="text-muted-foreground hidden text-sm font-medium 2xl:block">
            <time dateTime={iso} suppressHydrationWarning>
              {label || '-'}
            </time>
            <div className="text-muted-foreground/80 text-xs">{tTopBar('timezoneLabel')}</div>
          </div>

          <div className="hidden lg:block">
            <PwaStatus />
          </div>

          <Select
            value={activeLocale}
            onValueChange={handleLocaleChange}
            disabled={isLocalePending}
          >
            <SelectTrigger
              className="border-border bg-card text-foreground h-10 w-[74px] rounded-full shadow-sm sm:w-[120px]"
              aria-label={tTopBar('languageLabel')}
            >
              <span className="flex items-center gap-2">
                <Languages className="h-4 w-4 opacity-70" />
                <span className="sm:hidden">{compactLocaleLabel}</span>
                <span className="hidden sm:inline">
                  <SelectValue />
                </span>
              </span>
            </SelectTrigger>
            <SelectContent align={isRtl ? 'start' : 'end'}>
              {localeOptions.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <button
            type="button"
            onClick={() => setTheme(isDarkTheme ? 'light' : 'dark')}
            className={cn(
              'border-border bg-card text-foreground inline-flex h-10 w-10 items-center justify-center rounded-full border shadow-sm transition hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2',
            )}
            aria-label={isDarkTheme ? tTopBar('toggleLightMode') : tTopBar('toggleDarkMode')}
          >
            {isDarkTheme ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          {hasPanelContent ? (
            <Sheet
              open={contextPanelOpen}
              onOpenChange={(open) => {
                setContextPanelOpen(open);
                if (open) setSidebarOpen(false);
              }}
            >
              <SheetTrigger
                className={cn(
                  'border-border bg-card text-foreground focus-visible:ring-ring inline-flex h-10 w-10 items-center justify-center rounded-full border shadow-sm transition hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 2xl:hidden',
                  contextPanelOpen && 'border-primary/30 bg-primary/10 text-primary',
                )}
                aria-label={tTopBar('toggleOptions')}
              >
                <PanelRight className="h-4 w-4" />
              </SheetTrigger>
              <SheetContent
                side={isRtl ? 'left' : 'right'}
                className={cn(
                  'border-border w-[min(22rem,92vw)] p-0',
                  isRtl ? 'border-r' : 'border-l',
                )}
              >
                <SheetHeader className="border-border border-b px-4 py-3">
                  <SheetTitle className="text-foreground text-sm font-semibold uppercase tracking-wide">
                    {tTopBar('optionsTitle')}
                  </SheetTitle>
                  <SheetDescription className="sr-only">
                    {tTopBar('optionsDescription')}
                  </SheetDescription>
                </SheetHeader>
                <div className="overflow-y-auto">
                  <ContextPanelSheetContent />
                </div>
              </SheetContent>
            </Sheet>
          ) : null}

          <div className="relative" ref={profileRef}>
            <button
              id={profileTriggerId}
              ref={profileTriggerRef}
              type="button"
              onClick={() => setProfileOpen((prev) => !prev)}
              onKeyDown={handleProfileTriggerKeyDown}
              className={cn(
                'border-border bg-card text-foreground flex h-10 w-10 items-center justify-center rounded-full border text-sm font-semibold shadow-sm transition hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2',
              )}
              aria-label={tTopBar('openProfileMenu')}
              aria-expanded={profileOpen}
              aria-haspopup="menu"
              aria-controls={profileOpen ? 'top-bar-profile-menu' : undefined}
            >
              <span className="uppercase">{avatarInitial}</span>
            </button>
            {profileOpen ? (
              <div
                id="top-bar-profile-menu"
                role="menu"
                aria-labelledby={profileTriggerId}
                className={cn(
                  'border-border bg-popover text-foreground absolute top-12 z-50 w-64 rounded-xl border p-3 shadow-lg',
                  isRtl ? 'left-0' : 'right-0',
                )}
                onKeyDown={handleProfileMenuKeyDown}
              >
                <div className="mb-3 flex items-center gap-3">
                  <div
                    className={cn(
                      'border-border bg-card text-foreground flex h-10 w-10 items-center justify-center rounded-full border text-sm font-semibold',
                    )}
                    aria-hidden
                  >
                    <span className="uppercase">{avatarInitial}</span>
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold">{profileLabel}</div>
                    {displayEmail ? (
                      <div className="text-muted-foreground truncate text-xs">{displayEmail}</div>
                    ) : null}
                  </div>
                </div>
                <PwaInstallEntry compact />
                <Link
                  href="/account/security"
                  role="menuitem"
                  className="border-border bg-card text-foreground mb-2 inline-flex w-full items-center justify-center gap-2 rounded-md border px-3 py-2 text-sm font-medium shadow-sm transition hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2"
                >
                  <KeyRound className="h-4 w-4" />
                  {tTopBar('sessionSecurity')}
                </Link>
                <button
                  ref={signOutButtonRef}
                  type="button"
                  onClick={handleLogout}
                  role="menuitem"
                  className="border-border bg-card text-foreground focus-visible:ring-ring inline-flex w-full items-center justify-center gap-2 rounded-md border px-3 py-2 text-sm font-medium shadow-sm transition hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2"
                >
                  <LogOut className="h-4 w-4" />
                  {tTopBar('signOut')}
                </button>
              </div>
            ) : null}
          </div>
        </div>

        <div className="flex w-full justify-end lg:hidden">
          <PwaStatus />
        </div>
      </div>
    </header>
  );
}
