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
  HardDrive,
  LayoutGrid,
  LogOut,
  Map,
  PenTool,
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
  ADMIN_DRAWING_TOOL_ACCESS,
  ALERTS_NAV_ACCESS,
  ANALYTICS_NAV_ACCESS,
  DASHBOARD_NAV_ACCESS,
  DEVICES_NAV_ACCESS,
  FORENSICS_NAV_ACCESS,
  IAM_NAV_ACCESS,
  INVENTORY_NAV_ACCESS,
  LIVE_NAV_ACCESS,
  LNPR_NAV_ACCESS,
  OPERATIONS_LEDGER_MENU_ACCESS,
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
import { useGlobalSiteScope } from '@/hooks/use-global-site-scope';
import { buildGlobalSiteHref } from '@/store/filters';
import { useMenuConfig } from '@/components/providers/menu-config-provider';
import { resolveLiveTicketingScreens, TICKETING_PATH, type EnabledTicketingNavigation } from '@/lib/ticketing-navigation';

export interface NavItem {
  menuId: TopLevelMenuId;
  href: string;
  labelKey: string;
  icon: LucideIcon;
  descriptionKey: string;
  badge?: string;
  requiredAccess?: PermissionMatcher;
  section: 'main' | 'system';
  /** Renders under a shared heading with its siblings, in declaration order. */
  group?: NavGroupId;
}

/**
 * GROUPS ARE A HEADING, NOT AN ACCORDION.
 *
 * Devices and Drawings belong together — you enrol the box, then you draw on what it sees — and the
 * owner asked for them under one heading with the two entries beneath it, in that order. They are
 * rendered as a labelled block rather than a collapsible one deliberately: two children do not earn
 * a disclosure control, and a group that can be shut is a group whose contents can be lost.
 *
 * A group appears only when at least one child survives the permission filter, so a customer without
 * the Devices module sees Drawings alone under the heading, and a customer with neither sees no
 * heading at all rather than an empty one. When the rail is collapsed to icons the heading is
 * suppressed and the children render as ordinary icons, because a heading with no text is furniture.
 */
export type NavGroupId = 'devicesAndDrawings';

const NAV_GROUP_LABEL_KEYS: Record<NavGroupId, string> = {
  devicesAndDrawings: 'groups.devicesAndDrawings',
};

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
  // Reports is a SELLABLE module with a real page, and it had no sidebar entry and no link from
  // anywhere -- paid for, unreachable. It is NOT a sidebar item now either, and that is the owner's
  // call rather than an omission: the page runs a report and configures who receives it on a
  // schedule, which is configuration. It lives as a card on Settings, gated on the same module and
  // the same matcher, so an unticked Reports module still hides it.
  {
    menuId: 'operationsLedger',
    href: '/operations-ledger',
    labelKey: 'items.operationsLedger.label',
    icon: ClipboardList,
    descriptionKey: 'items.operationsLedger.description',
    requiredAccess: OPERATIONS_LEDGER_MENU_ACCESS,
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
  // Devices and Drawings, under one heading and in this order: you enrol the box, then you draw on
  // what it sees. Neither had a sidebar entry before. Devices existed only as a typed URL and was
  // granted by no module; the drawing tool was linked ONLY from the Operations Ledger workspace,
  // which no module grants -- so the tool every counting and alerting rule is drawn with was
  // reachable by nobody at all.
  {
    menuId: 'devices',
    href: '/devices',
    labelKey: 'items.devices.label',
    icon: HardDrive,
    descriptionKey: 'items.devices.description',
    requiredAccess: DEVICES_NAV_ACCESS,
    section: 'main',
    group: 'devicesAndDrawings',
  },
  {
    menuId: 'drawings',
    href: '/admin/tools/drawing',
    labelKey: 'items.drawings.label',
    icon: PenTool,
    descriptionKey: 'items.drawings.description',
    requiredAccess: ADMIN_DRAWING_TOOL_ACCESS,
    section: 'main',
    group: 'devicesAndDrawings',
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
  const { siteId } = useGlobalSiteScope();

  return (
    <Link
      href={buildGlobalSiteHref(item.href, siteId) as Route}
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
  ticketingNavigation?: EnabledTicketingNavigation;
}

export function Sidebar({ expanded, onNavigate, ticketingNavigation }: SidebarProps) {
  const pathname = usePathname();
  const { siteId } = useGlobalSiteScope();
  const normalizedPathname = stripLocaleFromPathname(pathname);
  const tNav = useTranslations('navigation');
  const menuConfig = useMenuConfig();
  const { resolvedTheme } = useTheme();
  const { access, loading: accessLoading } = useEffectiveAccess();
  const ticketingRtl = isRtlLocale(useLocale());
  const ticketingScreens = !accessLoading && access
    ? resolveLiveTicketingScreens(ticketingNavigation, access, menuConfig.topLevel)
    : [];
  const ticketingLabel = ticketingRtl ? 'التذاكر' : 'Ticketing';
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

  /**
   * Main navigation as a flat list of rows, where a row is either a single entry or a headed group.
   *
   * A group takes the position of its FIRST surviving child, so declaration order in `NAV_ITEMS`
   * decides where the heading lands and the children keep the order they are declared in. Built
   * from the already-permission-filtered list, so a heading can never outlive its contents.
   */
  const mainRows = React.useMemo(() => {
    const rows: Array<
      { kind: 'item'; item: NavItem } | { kind: 'group'; group: NavGroupId; items: NavItem[] }
    > = [];
    // A plain record rather than a `Map`, because `Map` is the lucide icon imported at the top of
    // this file and `new Map()` here resolves to the component. Caught by the compiler; recorded so
    // the next person does not reintroduce it.
    const groupRowById: Partial<
      Record<NavGroupId, { kind: 'group'; group: NavGroupId; items: NavItem[] }>
    > = {};
    for (const item of mainItems) {
      if (!item.group) {
        rows.push({ kind: 'item', item });
        continue;
      }
      const existing = groupRowById[item.group];
      if (existing) {
        existing.items.push(item);
        continue;
      }
      const row = { kind: 'group' as const, group: item.group, items: [item] };
      groupRowById[item.group] = row;
      rows.push(row);
    }
    return rows;
  }, [mainItems]);

  const isActive = (href: string) =>
    href === '/'
      ? normalizedPathname === '/'
      : normalizedPathname === href || (normalizedPathname?.startsWith(`${href}/`) ?? false);

  return (
    <nav className="flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden overscroll-contain pb-[env(safe-area-inset-bottom)]" aria-label={tNav('sections.main')}>
      <Link
        href={buildGlobalSiteHref('/', siteId) as Route}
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

      <ul className="flex shrink-0 flex-col gap-2 px-2 pt-1">
        {mainRows.map((row) =>
          row.kind === 'item' ? (
            <li key={row.item.href}>
              <NavLink
                item={row.item}
                isActive={isActive(row.item.href)}
                expanded={expanded}
                onNavigate={onNavigate}
              />
            </li>
          ) : (
            <li key={`group:${row.group}`}>
              {expanded ? (
                <SectionLabel label={tNav(NAV_GROUP_LABEL_KEYS[row.group])} expanded={expanded} />
              ) : null}
              <ul className="mt-1 flex flex-col gap-2">
                {row.items.map((item) => (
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
            </li>
          ),
        )}
        {ticketingScreens.length > 0 && <li>
          <details className="group" open={normalizedPathname.startsWith(`${TICKETING_PATH}/`) || undefined}>
            <summary aria-label={ticketingLabel} title={ticketingLabel}
              className={cn('text-muted-foreground hover:bg-muted/60 flex h-11 cursor-pointer list-none items-center gap-3 rounded-lg marker:content-none',
                expanded ? 'px-3' : 'justify-center')}>
              <ClipboardList className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
              {expanded && <>{ticketingLabel}<span aria-hidden="true" className="ms-auto group-open:rotate-90">›</span></>}
            </summary>
            <ul className={cn('mt-1 space-y-1 ps-3', !expanded && 'sr-only focus-within:not-sr-only')}>
              {ticketingScreens.map(screen => {
                const path = `${TICKETING_PATH}/${screen.id}`;
                const href = buildGlobalSiteHref(path, siteId) as Route;
                const current = normalizedPathname === path;
                return <li key={screen.id}>
                  <Link href={href} onClick={onNavigate} aria-current={current ? 'page' : undefined}
                    className={cn('block rounded-lg px-3 py-2 text-sm', current ? 'bg-primary/10 font-semibold text-primary' : 'hover:bg-muted/60')}>
                    {ticketingRtl ? screen.ar : screen.en}
                  </Link>
                </li>;
              })}
            </ul>
          </details>
        </li>}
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

export function SidebarNav({ onNavigate, ticketingNavigation }: Omit<SidebarProps, 'expanded'>) {
  return <Sidebar expanded={true} onNavigate={onNavigate} ticketingNavigation={ticketingNavigation} />;
}
