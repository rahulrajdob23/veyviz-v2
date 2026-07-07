'use client';

import * as React from 'react';
import Image from 'next/image';
import type { Route } from 'next';
import { usePathname } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useTheme } from 'next-themes';
import { useLocale, useTranslations } from 'next-intl';
import {
  BarChart2,
  Bell,
  ClipboardList,
  Film,
  LayoutGrid,
  LogOut,
  Map,
  Search,
  Settings,
  ShieldCheck,
  ScanSearch,
  Users,
  type LucideIcon,
  Video,
} from 'lucide-react';
import { Link } from '@/i18n/navigation';
import {
  ALERTS_NAV_ACCESS,
  ANALYTICS_NAV_ACCESS,
  DASHBOARD_NAV_ACCESS,
  FORENSICS_NAV_ACCESS,
  IAM_NAV_ACCESS,
  INVENTORY_NAV_ACCESS,
  LIVE_NAV_ACCESS,
  LNPR_NAV_ACCESS,
  OPERATIONS_LEDGER_NAV_ACCESS,
  RECORDINGS_NAV_ACCESS,
  SETTINGS_NAV_ACCESS,
  WATCHLIST_NAV_ACCESS,
  hasAccess,
  type PermissionMatcher,
} from '@/lib/access-control';
import { isRtlLocale, stripLocaleFromPathname } from '@/lib/i18n';
import { type TopLevelMenuId } from '@/lib/menu-config';
import { performLogout } from '@/lib/logout';
import { cn } from '@/lib/utils';
import { brandAssetUrl, getBrandSurfaceAssets } from '@/lib/brand-assets';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { useMenuConfig } from '@/components/providers/menu-config-provider';

export interface NavItem {
  menuId: TopLevelMenuId;
  href: string;
  labelKey: string;
  icon: LucideIcon;
  descriptionKey: string;
  badge?: string;
  requiredAccess?: PermissionMatcher;
  section: 'main' | 'system';
}

const NAV_ITEMS: NavItem[] = [
  {
    menuId: 'dashboard',
    href: '/',
    labelKey: 'items.dashboard.label',
    icon: LayoutGrid,
    descriptionKey: 'items.dashboard.description',
    requiredAccess: DASHBOARD_NAV_ACCESS,
    section: 'main',
  },
  {
    menuId: 'alerts',
    href: '/alerts',
    labelKey: 'items.alerts.label',
    icon: Bell,
    descriptionKey: 'items.alerts.description',
    requiredAccess: ALERTS_NAV_ACCESS,
    section: 'main',
  },
  {
    menuId: 'watchlist',
    href: '/watchlist',
    labelKey: 'items.watchlist.label',
    icon: Users,
    descriptionKey: 'items.watchlist.description',
    requiredAccess: WATCHLIST_NAV_ACCESS,
    section: 'main',
  },
  {
    menuId: 'analytics',
    href: '/analytics',
    labelKey: 'items.analytics.label',
    icon: BarChart2,
    descriptionKey: 'items.analytics.description',
    requiredAccess: ANALYTICS_NAV_ACCESS,
    section: 'main',
  },
  {
    menuId: 'live',
    href: '/live',
    labelKey: 'items.live.label',
    icon: Video,
    descriptionKey: 'items.live.description',
    requiredAccess: LIVE_NAV_ACCESS,
    section: 'main',
  },
  {
    menuId: 'lnpr',
    href: '/lnpr',
    labelKey: 'items.lnpr.label',
    icon: ScanSearch,
    descriptionKey: 'items.lnpr.description',
    requiredAccess: LNPR_NAV_ACCESS,
    section: 'main',
  },
  {
    menuId: 'recordings',
    href: '/recordings',
    labelKey: 'items.recordings.label',
    icon: Film,
    descriptionKey: 'items.recordings.description',
    requiredAccess: RECORDINGS_NAV_ACCESS,
    section: 'main',
  },
  {
    menuId: 'operationsLedger',
    href: '/operations-ledger',
    labelKey: 'items.operationsLedger.label',
    icon: ClipboardList,
    descriptionKey: 'items.operationsLedger.description',
    requiredAccess: OPERATIONS_LEDGER_NAV_ACCESS,
    section: 'main',
  },
  {
    menuId: 'forensics',
    href: '/forensics',
    labelKey: 'items.forensics.label',
    icon: Search,
    descriptionKey: 'items.forensics.description',
    requiredAccess: FORENSICS_NAV_ACCESS,
    section: 'main',
  },
  {
    menuId: 'siteTopology',
    href: '/inventory',
    labelKey: 'items.inventory.label',
    icon: Map,
    descriptionKey: 'items.inventory.description',
    requiredAccess: INVENTORY_NAV_ACCESS,
    section: 'main',
  },
  {
    menuId: 'iam',
    href: '/iam',
    labelKey: 'items.iam.label',
    icon: ShieldCheck,
    descriptionKey: 'items.iam.description',
    requiredAccess: IAM_NAV_ACCESS,
    section: 'system',
  },
  {
    menuId: 'settings',
    href: '/settings',
    labelKey: 'items.settings.label',
    icon: Settings,
    descriptionKey: 'items.settings.description',
    requiredAccess: SETTINGS_NAV_ACCESS,
    section: 'system',
  },
];

function NavLink({
  item,
  isActive,
  expanded,
  onNavigate,
}: {
  item: NavItem;
  isActive: boolean;
  expanded: boolean;
  onNavigate?: () => void;
}) {
  const Icon = item.icon;
  const tNav = useTranslations('navigation');
  const locale = useLocale();
  const isRtl = isRtlLocale(locale);
  const label = tNav(item.labelKey);

  return (
    <Link
      href={item.href as Route}
      onClick={onNavigate}
      title={!expanded ? label : undefined}
      aria-label={label}
      aria-current={isActive ? 'page' : undefined}
      className={cn(
        'relative flex h-11 w-full items-center overflow-hidden rounded-lg transition-colors duration-150',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500',
        !expanded ? 'justify-center px-0' : 'gap-3 px-3',
        isActive
          ? 'bg-primary/10 text-primary'
          : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
      )}
    >
      {isActive ? (
        <span
          className={cn(
            'bg-primary absolute top-1/2 h-5 w-[3px] -translate-y-1/2',
            isRtl ? 'right-0 rounded-l-full' : 'left-0 rounded-r-full',
          )}
          aria-hidden
        />
      ) : null}

      <span className="flex h-5 w-5 flex-shrink-0 items-center justify-center">
        <Icon className="h-[18px] w-[18px]" aria-hidden />
      </span>

      <span
        className={cn(
          'flex min-w-0 flex-1 items-center justify-between overflow-hidden',
          'transition-[max-width,opacity] duration-200',
          expanded ? 'max-w-[200px] opacity-100 delay-75' : 'pointer-events-none max-w-0 opacity-0',
        )}
      >
        <span className="truncate text-sm font-medium">{label}</span>
        {item.badge ? (
          <span
            className={cn(
              'flex-shrink-0 rounded-full bg-blue-600 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-widest text-white',
              isRtl ? 'mr-2' : 'ml-2',
            )}
          >
            {item.badge}
          </span>
        ) : null}
      </span>
    </Link>
  );
}

function SectionLabel({ label, expanded }: { label: string; expanded: boolean }) {
  return (
    <div
      className={cn(
        'overflow-hidden transition-[height,opacity] duration-200',
        expanded ? 'h-7 opacity-100' : 'h-px opacity-20',
      )}
    >
      {expanded ? (
        <p className="text-muted-foreground/60 px-3 pt-1.5 text-[10px] font-semibold uppercase tracking-widest">
          {label}
        </p>
      ) : (
        <div className="bg-border/40 mx-3 h-px" />
      )}
    </div>
  );
}

function SignOutButton({ expanded }: { expanded: boolean }) {
  const { data: session } = useSession();
  const tNav = useTranslations('navigation');
  const label = tNav('signOut');

  const handleSignOut = async () => {
    await performLogout({
      tenant: session?.tenant ?? undefined,
      idToken: session?.idToken ?? undefined,
    });
  };

  return (
    <button
      type="button"
      onClick={handleSignOut}
      title={!expanded ? label : undefined}
      aria-label={label}
      className={cn(
        'flex h-10 w-full items-center overflow-hidden rounded-lg',
        'text-muted-foreground hover:bg-muted/60 hover:text-foreground transition-colors',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500',
        !expanded ? 'justify-center px-0' : 'gap-3 px-3',
      )}
    >
      <span className="flex h-5 w-5 flex-shrink-0 items-center justify-center">
        <LogOut className="h-[18px] w-[18px]" aria-hidden />
      </span>
      <span
        className={cn(
          'overflow-hidden whitespace-nowrap text-sm font-medium',
          'transition-[max-width,opacity] duration-200',
          expanded ? 'max-w-[160px] opacity-100 delay-75' : 'pointer-events-none max-w-0 opacity-0',
        )}
      >
        {label}
      </span>
    </button>
  );
}

interface SidebarProps {
  expanded: boolean;
  onNavigate?: () => void;
}

export function Sidebar({ expanded, onNavigate }: SidebarProps) {
  const pathname = usePathname();
  const normalizedPathname = stripLocaleFromPathname(pathname);
  const tNav = useTranslations('navigation');
  const menuConfig = useMenuConfig();
  const { resolvedTheme } = useTheme();
  const { access, loading: accessLoading } = useEffectiveAccess();
  const isDark = resolvedTheme === 'dark';

  const isDarkMode =
    isDark ||
    (!resolvedTheme &&
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);
  const brandAssets = getBrandSurfaceAssets(isDarkMode ? 'dark' : 'light');
  const fullLogoSrc = brandAssetUrl(brandAssets.horizontalLogo);
  const emblemSrc = brandAssetUrl(brandAssets.icon);

  const visibleItems = NAV_ITEMS.filter((item) => {
    if (accessLoading) return false;
    if (!menuConfig.topLevel[item.menuId]) return false;
    if (!item.requiredAccess) return true;
    return hasAccess(access, item.requiredAccess);
  });
  const mainItems = visibleItems.filter((item) => item.section === 'main');
  const systemItems = visibleItems.filter((item) => item.section === 'system');

  const isActive = (href: string) =>
    href === '/'
      ? normalizedPathname === '/'
      : normalizedPathname === href || (normalizedPathname?.startsWith(`${href}/`) ?? false);

  return (
    <nav className="flex h-full flex-col overflow-hidden" aria-label={tNav('sections.main')}>
      <Link
        href={'/' as Route}
        aria-label={tNav('items.dashboard.label')}
        className={cn(
          'flex flex-shrink-0 items-center overflow-hidden py-3',
          !expanded ? 'justify-center px-1' : 'gap-3 px-3',
        )}
      >
        <div
          className={cn(
            'relative flex-shrink-0 transition-all duration-200',
            expanded ? 'h-8 w-32' : 'h-8 w-8',
          )}
        >
          <Image
            src={fullLogoSrc}
            alt={tNav('brandAlt')}
            fill
            className={cn(
              'object-contain object-left transition-opacity duration-150',
              expanded ? 'opacity-100' : 'pointer-events-none opacity-0',
            )}
            priority
          />
          <Image
            src={emblemSrc}
            alt={tNav('brandAlt')}
            fill
            className={cn(
              'object-contain transition-opacity duration-150',
              !expanded ? 'opacity-100' : 'pointer-events-none opacity-0',
            )}
            priority
          />
        </div>
      </Link>

      <ul className="flex flex-col gap-2 px-2 pt-1">
        {mainItems.map((item) => (
          <li key={item.href}>
            <NavLink
              item={item}
              isActive={isActive(item.href)}
              expanded={expanded}
              onNavigate={onNavigate}
            />
          </li>
        ))}
      </ul>

      <div className="flex-1" />

      <div className="flex-shrink-0 px-2 pb-4">
        <SectionLabel label={tNav('sections.system')} expanded={expanded} />
        <ul className="mt-1 flex flex-col gap-2">
          {systemItems.map((item) => (
            <li key={item.href}>
              <NavLink
                item={item}
                isActive={isActive(item.href)}
                expanded={expanded}
                onNavigate={onNavigate}
              />
            </li>
          ))}
          <li>
            <SignOutButton expanded={expanded} />
          </li>
        </ul>
      </div>
    </nav>
  );
}

export function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  return <Sidebar expanded={true} onNavigate={onNavigate} />;
}
