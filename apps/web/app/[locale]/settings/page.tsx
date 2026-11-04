'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import { useLocale, useTranslations } from 'next-intl';
import {
  AlertTypeDefinition,
  AlertTypeDefinitionSchema,
  DEFAULT_ALERT_TYPES,
} from '@veyviz/shared';
import { z } from 'zod';
import { saveNotificationRouting } from '@/lib/notification-routing-save';
import { NotificationSubscriptions } from '@/components/settings/notification-subscriptions';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import Link from 'next/link';
import { Database, FileText, ShieldCheck, Trash2, Users } from 'lucide-react';
import type { Route } from 'next';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useReportRecipientsOffline } from '@/hooks/use-report-recipients-offline';
import { toast } from '@/hooks/use-toast';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { PwaInstallEntry } from '@/components/pwa/pwa-install-entry';
import { useAgents, useInventoryCameras, useSites } from '@/hooks/use-mock-data';
import {
  ALERT_CATEGORIES,
  ALERT_SEVERITIES,
  alertCategoryLabelKey,
  countAlertCategories,
  mergeAlertTaxonomyWithDefaultEntries,
  normalizeNotificationSeverities,
  resolveConfiguredAlertCategory,
  type AlertCategory,
  type AlertSeverity,
} from '@/lib/alert-taxonomy';
import { AccessDeniedState } from '@/components/access-denied-state';
import { MenuRouteGate } from '@/components/layout/menu-route-gate';
import { useMenuConfig } from '@/components/providers/menu-config-provider';
import {
  ALERT_NOTIFICATION_ROUTING_ACCESS,
  IAM_NAV_ACCESS,
  REPORTS_NAV_ACCESS,
  LEGAL_ACCEPTANCE_AUDIT_ACCESS,
  SERVICE_CLIENT_MANAGE_ACCESS,
  SETTINGS_NAV_ACCESS,
  canManageRedisPublishers,
  hasAccess,
} from '@/lib/access-control';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { LNPR_SETTINGS_ACCESS } from '@/lib/access-control';
import { useLnprPurposes } from '@/hooks/use-lnpr';
import type { LnprPolicyOption } from '@/lib/lnpr';
import { AlertScopePicker, summarizeAlertScope } from '@/components/alerts/alert-scope-picker';
import {
  clearTaxonomyDraft,
  hasTaxonomyDraftConflict,
  restoreTaxonomyDraft,
  storeTaxonomyDraft,
  taxonomyDraftIdentity,
} from '@/lib/settings-taxonomy-draft';

type NotificationRecipient = {
  id: string;
  label: string;
  contact: string;
  channel: 'whatsapp' | 'email';
  locale?: 'en' | 'ar';
};

const alertTypeFormSchema = AlertTypeDefinitionSchema.extend({
  id: z.string().optional(),
  category: z.enum(ALERT_CATEGORIES),
});
const ALERT_TYPES_API = '/web-api/alert-types';
const MOCKS_ENABLED = process.env.NEXT_PUBLIC_MSW === 'on';
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
type TranslateFn = (key: string, values?: Record<string, string | number | Date>) => string;
const DEFAULT_ALERT_TYPE_KEYS = new Set(DEFAULT_ALERT_TYPES.map((type) => type.key));
const LPR_ALERT_TYPE_KEYS = [
  'lnpr_detection',
  'lpr_monitored_vehicle',
  'lpr_restricted_vehicle',
  'lpr_authority_flagged',
] as const;
const DEFAULT_LPR_PURPOSES: LnprPolicyOption[] = [
  { id: 'visitor', label: 'Visitor', enabled: true, sortOrder: 0 },
  { id: 'vendor', label: 'Vendor', enabled: true, sortOrder: 1 },
  { id: 'staff', label: 'Staff', enabled: true, sortOrder: 2 },
];

const toArray = <T,>(value: unknown): T[] => {
  if (Array.isArray(value)) return value as T[];
  if (value && typeof value === 'object') {
    const obj = value as { items?: unknown; data?: unknown; emails?: unknown };
    if (Array.isArray(obj.items)) return obj.items as T[];
    if (Array.isArray(obj.data)) return obj.data as T[];
    if (Array.isArray(obj.emails)) return obj.emails as T[];
  }
  return [];
};

const toNamedArray = <T,>(value: unknown): T[] => {
  if (Array.isArray(value)) return value as T[];
  if (!value || typeof value !== 'object') return [];
  const obj = value as {
    items?: unknown;
    data?: unknown;
    payload?: unknown;
    values?: unknown;
  };
  if (Array.isArray(obj.items)) return obj.items as T[];
  if (Array.isArray(obj.data)) return obj.data as T[];
  if (Array.isArray(obj.values)) return obj.values as T[];
  if (Array.isArray(obj.payload)) return obj.payload as T[];
  return [];
};

const toStringArray = (value: unknown): string[] =>
  toNamedArray<unknown>(value)
    .map((item) => {
      if (typeof item === 'string') return item.trim();
      if (typeof item === 'number') return String(item);
      return '';
    })
    .filter((item): item is string => Boolean(item));

const normalizeStoredRecipients = (value: unknown): NotificationRecipient[] => {
  if (!Array.isArray(value)) {
    throw new Error('Notification routing recipients are missing');
  }
  return value
    .map((entry) => {
      if (!entry || typeof entry !== 'object') throw new Error('Invalid notification recipient');
      const raw = entry as Partial<NotificationRecipient> & {
        contact?: unknown;
        label?: unknown;
        channel?: NotificationRecipient['channel'];
      };
      const channel = raw.channel;
      const contact = typeof raw.contact === 'string' ? raw.contact.trim() : '';
      if (!contact || (channel !== 'whatsapp' && channel !== 'email')) {
        throw new Error('Invalid notification recipient');
      }
      const label = typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim() : contact;
      return {
        id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `${channel}-${contact}`,
        label,
        contact,
        channel,
        ...(raw.locale === 'en' || raw.locale === 'ar' ? { locale: raw.locale } : {}),
      };
    })
    .filter((entry): entry is NotificationRecipient => Boolean(entry));
};

type AlertTypeRow = Omit<AlertTypeDefinition, 'category'> & {
  category: AlertCategory;
  id?: string;
};

const normalizeAlertTypeRow = (row: AlertTypeDefinition & { id?: string }) => {
  const resolved = resolveConfiguredAlertCategory(row.key, row.category);
  return {
    row: {
      ...row,
      category: resolved.category,
    } satisfies AlertTypeRow,
    categorySource: resolved.source,
  };
};

const buildFallbackAlertTypes = (filterKeys?: readonly string[]): AlertTypeRow[] => {
  const allowedKeys = filterKeys?.length
    ? new Set(filterKeys.map((key) => normalizeAlertTypeKey(key)))
    : null;

  return DEFAULT_ALERT_TYPES.filter((type) =>
    allowedKeys ? allowedKeys.has(normalizeAlertTypeKey(type.key)) : true,
  ).map((type) => ({
    ...type,
    category: type.category,
  }));
};

const resolveApiUrl = (path: string) => {
  if (path.startsWith('http')) return path;
  const normalized = path.startsWith('/') ? path : `/${path}`;
  if (normalized.startsWith('/web-api/')) return normalized;
  if (normalized.startsWith('/api/')) return `/web-api/${normalized.slice('/api/'.length)}`;
  return normalized;
};

const normalizeAlertTypeKey = (value: string | undefined) =>
  value
    ?.trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_') ?? '';

const localizeAlertTypeLabel = (
  row: Pick<AlertTypeDefinition, 'key' | 'label'>,
  translate: TranslateFn,
) => {
  const translateOrFallback = (key: string) => {
    try {
      return translate(key);
    } catch {
      return row.label;
    }
  };
  const normalizedKey = normalizeAlertTypeKey(row.key);
  if (normalizedKey && DEFAULT_ALERT_TYPE_KEYS.has(normalizedKey)) {
    return translateOrFallback(normalizedKey);
  }
  const normalizedLabel = normalizeAlertTypeKey(row.label);
  if (normalizedLabel && DEFAULT_ALERT_TYPE_KEYS.has(normalizedLabel)) {
    return translateOrFallback(normalizedLabel);
  }
  return row.label;
};

const isCustomAlertType = (row: Pick<AlertTypeRow, 'key' | 'isDefault'>) =>
  !row.isDefault && !DEFAULT_ALERT_TYPE_KEYS.has(normalizeAlertTypeKey(row.key));

export default function SettingsPage() {
  const tPage = useTranslations('settings.page');
  const { data: session, status } = useSession();
  const { access, loading: accessLoading } = useEffectiveAccess();
  const canAccessSettings = hasAccess(access, SETTINGS_NAV_ACCESS);
  if (status === 'loading' || accessLoading) {
    return null;
  }

  if (status === 'authenticated' && !canAccessSettings) {
    return (
      <MenuRouteGate menuId="settings">
        <AccessDeniedState
          title={tPage('accessDeniedTitle')}
          message={tPage('accessDeniedMessage')}
          actionLabel={tPage('accessDeniedAction')}
          actionHref="/"
        />
      </MenuRouteGate>
    );
  }

  return (
    <MenuRouteGate menuId="settings">
      <AuthorizedSettingsPage session={session} access={access} />
    </MenuRouteGate>
  );
}
function AuthorizedSettingsPage({
  session,
  access,
}: {
  session: ReturnType<typeof useSession>['data'];
  access: ReturnType<typeof useEffectiveAccess>['access'];
}) {
  const tPage = useTranslations('settings.page');
  const menuConfig = useMenuConfig();
  const authenticatedScope = useAuthenticatedScope();
  const [loading, setLoading] = useState(true);
  const [recipients, setRecipients] = useState<NotificationRecipient[]>([]);
  // A failed routing read must never leave an editable list on screen: every save below is a
  // whole-list PUT, so editing a guessed list writes the guess over the tenant's real routing.
  const [routingLoadFailed, setRoutingLoadFailed] = useState(false);
  const [routingSaving, setRoutingSaving] = useState(false);
  const [routingReadAttempt, setRoutingReadAttempt] = useState(0);
  const routingSaveRef = useRef(false);
  const routingGenerationRef = useRef(0);
  const readNotificationRouting = async () => {
    const response = await fetch('/web-api/alerts/notification-routing', { cache: 'no-store' });
    if (!response.ok) throw new Error(`Request failed with status ${response.status}`);
    const payload = (await response.json()) as { recipients?: unknown };
    return normalizeStoredRecipients(payload.recipients);
  };
  const canManageAlertTypes = hasAccess(access, { ...ALERT_NOTIFICATION_ROUTING_ACCESS, rolesAll: ['admin'] });
  const canConfigureReportRecipients = hasAccess(access, {
    rolesAll: ['admin'],
    any: ['report.recipients.configure'],
  });
  const canManageServiceClients = hasAccess(access, SERVICE_CLIENT_MANAGE_ACCESS);
  const canManageLprTaxonomy = canManageAlertTypes;
  const canReadLprPurposes = hasAccess(access, {
    any: ['lpr.settings.configure', 'lpr.purposes.read', 'lpr.purposes.write'],
  });
  const canWriteLprPurposes = hasAccess(access, {
    any: ['lpr.settings.configure', 'lpr.purposes.write'],
  });
  const canManageLprSettings = menuConfig.topLevel.lnpr && hasAccess(access, LNPR_SETTINGS_ACCESS);
  const canManageRedisPublisherAccess = canManageRedisPublishers(access, session?.roles);
  const canViewLegalAcceptanceAudit = hasAccess(access, LEGAL_ACCEPTANCE_AUDIT_ACCESS);
  const canOpenIamWorkspace = hasAccess(access, IAM_NAV_ACCESS);
  // Both conditions, exactly as the sidebar entry used to apply them: the module must be sold to
  // this customer AND the person must hold the permission.
  const canOpenReportsWorkspace =
    menuConfig.topLevel.reports && hasAccess(access, REPORTS_NAV_ACCESS);

  useEffect(() => {
    let cancelled = false;
    routingGenerationRef.current += 1;
    setRoutingLoadFailed(true);
    setRoutingSaving(false);
    if (!canManageAlertTypes) {
      setRecipients([]);
      setLoading(false);
      return () => {
        cancelled = true;
      };
    }

    const loadNotificationRouting = async () => {
      try {
        const response = await fetch('/web-api/alerts/notification-routing', {
          cache: 'no-store',
        });
        if (!response.ok) {
          throw new Error(`Request failed with status ${response.status}`);
        }
        const payload = (await response.json()) as { recipients?: unknown };
        if (!cancelled) {
          setRoutingLoadFailed(false);
          setRecipients(normalizeStoredRecipients(payload.recipients));
        }
      } catch (error) {
        if (!cancelled) {
          console.warn('Notification routing load failed', error);
          // Do NOT substitute the watchlist WhatsApp subscribers here. They are a different list,
          // and presenting them as the saved routing invited the operator to "correct" it and PUT
          // the substitute over the real recipients.
          setRoutingLoadFailed(true);
          toast({
            title: tPage('notificationRoutingLoadFailedTitle'),
            description: tPage('notificationRoutingLoadFailedDescription'),
            variant: 'destructive',
          });
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };
    void loadNotificationRouting();
    return () => {
      cancelled = true;
      routingGenerationRef.current += 1;
    };
  }, [canManageAlertTypes, tPage, routingReadAttempt, session?.tenant, session?.user?.email]);

  const persistRecipients = async (next: NotificationRecipient[]): Promise<boolean> => {
    if (!canManageAlertTypes) {
      return false;
    }
    if (routingLoadFailed) {
      // The current recipients were never read back, so this PUT would replace the tenant's real
      // routing with whatever the empty list has been edited into.
      toast({
        title: tPage('notificationRoutingSaveFailedTitle'),
        description: tPage('notificationRoutingLoadFailedDescription'),
        variant: 'destructive',
      });
      return false;
    }
    const generation = routingGenerationRef.current;
    const current = () => generation === routingGenerationRef.current;
    const saved = await saveNotificationRouting({
      pending: routingSaveRef,
      writable: !routingLoadFailed && canManageAlertTypes,
      loading: (value) => { if (current()) setRoutingSaving(value); },
      unresolved: (value) => { if (current()) setRoutingLoadFailed(value); },
      confirm: (value) => { if (current()) setRecipients(value); },
      read: readNotificationRouting,
      parse: (payload) => normalizeStoredRecipients((payload as { recipients?: unknown })?.recipients),
      write: () => fetch('/web-api/alerts/notification-routing', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ recipients: next }),
      }),
    });
    if (!current()) return false;
    if (!saved) {
      toast({
        title: tPage('notificationRoutingSaveFailedTitle'),
        description: tPage('notificationRoutingSaveFailedDescription'),
        variant: 'destructive',
      });
    }
    return saved;
  };

  if (loading) {
    return <div className="text-muted-foreground grid place-items-center">{tPage('loading')}</div>;
  }

  return (
    <div className="flex h-full flex-col gap-6">
      <header className="border-border/70 bg-background/90 dark:bg-background/60 sticky top-0 z-10 -ml-4 -mr-4 mb-6 border-b px-4 py-4 backdrop-blur sm:-ml-6 sm:-mr-6 sm:px-6 sm:py-5">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold tracking-tight">{tPage('title')}</h1>
            <p className="text-muted-foreground text-xs font-medium">{tPage('description')}</p>
          </div>
        </div>
      </header>

      <div className="space-y-6">
        <PwaInstallEntry />
        {routingLoadFailed ? (
          <div className="border-destructive/50 text-destructive rounded-md border px-4 py-3 text-sm">
            <p className="font-semibold">{tPage('notificationRoutingLoadFailedTitle')}</p>
            <p>{tPage('notificationRoutingLoadFailedDescription')}</p>
            <Button disabled={routingSaving} onClick={() => setRoutingReadAttempt((attempt) => attempt + 1)}>
              {tPage('retryNotificationRouting')}
            </Button>
          </div>
        ) : null}
        {canManageAlertTypes ? (
          <NotificationSettings recipients={recipients} onChange={persistRecipients} disabled={routingSaving || routingLoadFailed} />
        ) : null}
        {canManageAlertTypes && authenticatedScope ? (
          <NotificationSubscriptions key={authenticatedScope} scope={authenticatedScope} recipients={recipients} disabled={loading || routingSaving || routingLoadFailed} />
        ) : null}
        <ReportEmailSettings
          scope={authenticatedScope ?? ''}
          canConfigure={canConfigureReportRecipients}
        />
        <AlertTypesManager recipients={recipients} canManageAlertTypes={canManageAlertTypes} />
        {canManageLprSettings ? (
          <LprSettingsSection
            recipients={recipients}
            canReadPurposes={canReadLprPurposes}
            canWritePurposes={canWriteLprPurposes}
            canManageTaxonomy={canManageLprTaxonomy}
          />
        ) : null}

        {canOpenIamWorkspace ? (
          <Link
            href={'/iam' as Route}
            className="border-primary/30 bg-primary/5 hover:bg-primary/10 group flex items-center gap-4 rounded-xl border p-5 shadow-sm transition-colors"
          >
            <span className="bg-primary/15 flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg">
              <ShieldCheck className="text-primary h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="group-hover:text-primary text-sm font-semibold transition-colors">
                {tPage('iamCardTitle')}
              </div>
              <div className="text-muted-foreground mt-0.5 text-xs">
                {tPage('iamCardDescription')}
              </div>
            </div>
            <ShieldCheck className="text-muted-foreground group-hover:text-primary h-4 w-4 transition-colors" />
          </Link>
        ) : null}

        {/* REPORTS LIVES HERE, NOT IN THE SIDEBAR. The owner's call: the page runs a report and
            chooses who receives it on a schedule, which is configuration rather than a workspace.
            Gated on BOTH the Reports module's menu visibility and its permission matcher, so a
            customer who has not bought Reports does not see this card -- the same two conditions
            that used to hide the sidebar entry, kept intact by moving them here with it. */}
        {canOpenReportsWorkspace ? (
          <Link
            href={'/reports' as Route}
            className="border-border/70 bg-card hover:bg-muted/40 group flex items-center gap-4 rounded-xl border p-5 shadow-sm transition-colors"
          >
            <span className="bg-muted/60 flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg">
              <FileText className="text-muted-foreground h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="group-hover:text-primary text-sm font-semibold transition-colors">
                {tPage('reportsCardTitle')}
              </div>
              <div className="text-muted-foreground mt-0.5 text-xs">
                {tPage('reportsCardDescription')}
              </div>
            </div>
            <FileText className="text-muted-foreground group-hover:text-primary h-4 w-4 transition-colors" />
          </Link>
        ) : null}

        {canViewLegalAcceptanceAudit ? (
          <Link
            href={'/legal/admin' as Route}
            className="border-border/70 bg-card hover:bg-muted/40 group flex items-center gap-4 rounded-xl border p-5 shadow-sm transition-colors"
          >
            <span className="bg-primary/15 flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg">
              <FileText className="text-primary h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="group-hover:text-primary text-sm font-semibold transition-colors">
                {tPage('legalAcceptanceCardTitle')}
              </div>
              <div className="text-muted-foreground mt-0.5 text-xs">
                {tPage('legalAcceptanceCardDescription')}
              </div>
            </div>
            <FileText className="text-muted-foreground group-hover:text-primary h-4 w-4 transition-colors" />
          </Link>
        ) : null}

        {canManageServiceClients ? (
          <Link
            href={'/settings/service-clients' as Route}
            className="border-border/70 bg-card hover:bg-muted/40 group flex items-center gap-4 rounded-xl border p-5 shadow-sm transition-colors"
          >
            <span className="bg-primary/15 flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg">
              <Users className="text-primary h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="group-hover:text-primary text-sm font-semibold transition-colors">
                {tPage('serviceClientCardTitle')}
              </div>
              <div className="text-muted-foreground mt-0.5 text-xs">
                {tPage('serviceClientCardDescription')}
              </div>
            </div>
            <Users className="text-muted-foreground group-hover:text-primary h-4 w-4 transition-colors" />
          </Link>
        ) : null}

        {canManageRedisPublisherAccess ? (
          <Link
            href={'/settings/redis-publishers' as Route}
            className="border-border/70 bg-card hover:bg-muted/40 group flex items-center gap-4 rounded-xl border p-5 shadow-sm transition-colors"
          >
            <span className="bg-primary/15 flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg">
              <Database className="text-primary h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="group-hover:text-primary text-sm font-semibold transition-colors">
                {tPage('redisPublisherCardTitle')}
              </div>
              <div className="text-muted-foreground mt-0.5 text-xs">
                {tPage('redisPublisherCardDescription')}
              </div>
            </div>
            <Database className="text-muted-foreground group-hover:text-primary h-4 w-4 transition-colors" />
          </Link>
        ) : null}
      </div>
    </div>
  );
}
function LprSettingsSection({
  recipients,
  canReadPurposes,
  canWritePurposes,
  canManageTaxonomy,
}: {
  recipients: NotificationRecipient[];
  canReadPurposes: boolean;
  canWritePurposes: boolean;
  canManageTaxonomy: boolean;
}) {
  const locale = useLocale();
  const t = useTranslations('settings.lpr');
  const purposes = useLnprPurposes({ enabled: canReadPurposes });
  const [draftItems, setDraftItems] = useState<LnprPolicyOption[]>([]);

  useEffect(() => {
    if (!canReadPurposes) {
      setDraftItems([]);
      return;
    }
    if (!purposes.loading) {
      const nextPurposes = purposes.purposes.length ? purposes.purposes : DEFAULT_LPR_PURPOSES;
      setDraftItems(
        nextPurposes.map((item, index) => ({
          ...item,
          sortOrder: item.sortOrder ?? index,
        })),
      );
    }
  }, [canReadPurposes, purposes.loading, purposes.purposes]);

  const updateItem = (index: number, patch: Partial<LnprPolicyOption>) => {
    setDraftItems((current) =>
      current.map((item, currentIndex) => (currentIndex === index ? { ...item, ...patch } : item)),
    );
  };

  const addItem = () => {
    setDraftItems((current) => [
      ...current,
      {
        id: `new-${Date.now()}`,
        label: '',
        enabled: true,
        sortOrder: current.length,
      },
    ]);
  };

  const removeItem = (index: number) => {
    setDraftItems((current) =>
      current
        .filter((_, currentIndex) => currentIndex !== index)
        .map((item, currentIndex) => ({ ...item, sortOrder: currentIndex })),
    );
  };

  const savePurposes = async () => {
    if (!canWritePurposes) {
      return;
    }
    try {
      const response = await fetch('/web-api/lpr/purposes', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({
          items: draftItems
            .map((item, index) => ({
              label: item.label.trim(),
              enabled: item.enabled,
              sortOrder: index,
            }))
            .filter((item) => item.label),
        }),
      });
      if (!response.ok) {
        throw new Error(`Request failed with status ${response.status}`);
      }
      toast({ title: t('savedTitle'), description: t('savedDescription') });
      purposes.refetch();
    } catch (error) {
      toast({
        title: t('saveFailedTitle'),
        description: t('saveFailedDescription'),
        variant: 'destructive',
      });
    }
  };

  const statusLabel = purposes.loading
    ? t('loading')
    : canWritePurposes
      ? t('ready')
      : t('readOnly');
  const purposeNotice = !canReadPurposes
    ? t('purposeAccessDenied')
    : !canWritePurposes
      ? t('purposeReadOnly')
      : null;

  return (
    <div className="space-y-6">
      <section className="border-border/70 bg-card dark:bg-card/60 rounded-xl border p-6 shadow-sm">
        <header className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1">
            <h2 className="text-base font-bold uppercase tracking-wide">{t('title')}</h2>
            <p className="text-muted-foreground text-xs font-medium">{t('description')}</p>
          </div>
          <Badge variant={canWritePurposes ? 'secondary' : 'outline'}>{statusLabel}</Badge>
        </header>

        {purposeNotice ? (
          <div className="border-border/60 bg-muted/20 text-muted-foreground mb-4 rounded-md border px-4 py-2 text-sm">
            {purposeNotice}
          </div>
        ) : null}
        {purposes.error && canReadPurposes ? (
          <div className="border-destructive/40 bg-destructive/10 text-destructive mb-4 rounded-md border px-4 py-2 text-sm">
            {locale.startsWith('ar') ? 'تعذر تحميل أغراض الزيارة. حدّث الصفحة للمحاولة مجدداً.' : 'Visit purposes could not be loaded. Refresh the page to try again.'}
          </div>
        ) : null}

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
          <div className="space-y-4">
            <div className="space-y-3">
              {draftItems.map((item, index) => (
                <div
                  key={item.id || `${item.label}-${index}`}
                  className="border-border/60 bg-muted/10 grid gap-3 rounded-xl border p-4 md:grid-cols-[minmax(0,1fr)_120px_88px]"
                >
                  <div className="space-y-2">
                    <Label>{t('purposeLabel')}</Label>
                    <Input
                      value={item.label}
                      onChange={(event) => updateItem(index, { label: event.target.value })}
                      placeholder={t('purposePlaceholder')}
                      disabled={!canWritePurposes}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>{t('statusLabel')}</Label>
                    <Select
                      value={item.enabled ? 'enabled' : 'disabled'}
                      onValueChange={(value) => updateItem(index, { enabled: value === 'enabled' })}
                      disabled={!canWritePurposes}
                    >
                      <SelectTrigger aria-label={`${t('statusLabel')} ${index + 1}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="enabled">{t('statusEnabled')}</SelectItem>
                        <SelectItem value="disabled">{t('statusDisabled')}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex items-end">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => removeItem(index)}
                      className="w-full"
                      disabled={!canWritePurposes}
                    >
                      {t('remove')}
                    </Button>
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={addItem}
                disabled={!canWritePurposes}
              >
                {t('addPurpose')}
              </Button>
              <Button
                type="button"
                onClick={() => void savePurposes()}
                disabled={!canReadPurposes || !canWritePurposes || purposes.loading}
              >
                {t('save')}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => purposes.refetch()}
                disabled={!canReadPurposes || purposes.loading}
              >
                {t('refresh')}
              </Button>
            </div>
          </div>

          <div className="border-border/60 bg-muted/20 rounded-lg border p-4">
            <div className="text-muted-foreground text-[10px] font-semibold uppercase tracking-[0.2em]">
              {t('previewTitle')}
            </div>
            <div className="mt-3 space-y-2">
              {draftItems.length ? (
                draftItems.map((item, index) => (
                  <div
                    key={`${item.id}-${index}`}
                    className="border-border/50 bg-background/70 flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm"
                  >
                    <div className="min-w-0">
                      <div className="text-foreground truncate font-medium">
                        {item.label || t('untitledPurpose')}
                      </div>
                      <div className="text-muted-foreground text-xs">
                        {t('sortOrder', { index: index + 1 })}
                      </div>
                    </div>
                    <Badge variant={item.enabled ? 'secondary' : 'outline'}>
                      {item.enabled ? t('statusEnabled') : t('statusDisabled')}
                    </Badge>
                  </div>
                ))
              ) : (
                <div className="text-muted-foreground text-sm">{t('empty')}</div>
              )}
            </div>
          </div>
        </div>
      </section>

      <AlertTypesManager
        recipients={recipients}
        canManageAlertTypes={canManageTaxonomy}
        title={t('taxonomyTitle')}
        description={t('taxonomyDescription')}
        filterKeys={LPR_ALERT_TYPE_KEYS}
        allowCreate={false}
      />
    </div>
  );
}

function NotificationSettings({
  recipients,
  onChange,
  disabled,
}: {
  recipients: NotificationRecipient[];
  onChange: (next: NotificationRecipient[]) => Promise<boolean>;
  disabled: boolean;
}) {
  const locale = useLocale();
  const t = useTranslations('settings.notifications');
  const [newWa, setNewWa] = useState({ label: '', contact: '' });
  const [newEmail, setNewEmail] = useState({ label: '', contact: '' });

  const addRecipient = async (channel: NotificationRecipient['channel']) => {
    if (disabled) return;
    const payload = channel === 'whatsapp' ? newWa : newEmail;
    if (!payload.contact.trim()) {
      toast({
        title: t('validationContactRequiredTitle'),
        description: t('validationContactRequiredDescription'),
      });
      return;
    }
    if (channel === 'email' && !EMAIL_PATTERN.test(payload.contact.trim())) {
      toast({
        title: t('validationInvalidEmailTitle'),
        description: t('validationInvalidEmailDescription'),
      });
      return;
    }
    const entry: NotificationRecipient = {
      id: `${channel}-${Date.now()}`,
      label: payload.label || payload.contact,
      contact: payload.contact,
      channel,
    };
    if (!await onChange([...recipients, entry])) return;
    if (channel === 'whatsapp') setNewWa({ label: '', contact: '' });
    else setNewEmail({ label: '', contact: '' });
  };

  const remove = (id: string) => void onChange(recipients.filter((r) => r.id !== id));
  const languageLabel = locale.startsWith('ar') ? 'لغة الإشعارات' : 'Notification language';
  const recipientLanguage = (recipient: NotificationRecipient) => (
    <label className="mt-2 grid gap-1 text-xs">
      <span>{languageLabel}</span>
      <select
        disabled={disabled}
        className="border-input bg-background rounded-md border p-1"
        aria-label={`${languageLabel}: ${recipient.label}`}
        value={recipient.locale ?? 'inherit'}
        onChange={(event) => {
          const nextLocale = event.target.value;
          void onChange(recipients.map((item) => item.id === recipient.id
            ? { ...item, locale: nextLocale === 'en' || nextLocale === 'ar' ? nextLocale : undefined }
            : item));
        }}
      >
        <option value="inherit">{locale.startsWith('ar') ? 'استخدام لغة المؤسسة' : 'Use organization language'}</option>
        <option value="en">English</option>
        <option value="ar">العربية</option>
      </select>
    </label>
  );

  return (
    <section
      data-testid="report-email-settings"
      className="border-border/70 bg-card dark:bg-card/60 rounded-xl border p-6 shadow-sm"
    >
      <header className="mb-4">
        <h2 className="text-base font-bold uppercase tracking-wide">{t('title')}</h2>
        <p className="text-muted-foreground mt-1 text-xs font-medium">{t('description')}</p>
      </header>
      <fieldset disabled={disabled} className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <Label>{t('whatsappLabel')}</Label>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              placeholder={t('labelPlaceholder')}
              value={newWa.label}
              onChange={(e) => setNewWa((prev) => ({ ...prev, label: e.target.value }))}
            />
            <Input
              placeholder={t('whatsappContactPlaceholder')}
              value={newWa.contact}
              onChange={(e) => setNewWa((prev) => ({ ...prev, contact: e.target.value }))}
            />
            <Button type="button" onClick={() => addRecipient('whatsapp')} className="sm:self-auto">
              {t('add')}
            </Button>
          </div>
          <div className="space-y-2">
            {recipients.filter((r) => r.channel === 'whatsapp').length === 0 && (
              <p className="text-muted-foreground text-xs">{t('emptyWhatsapp')}</p>
            )}
            {recipients
              .filter((r) => r.channel === 'whatsapp')
              .map((r) => (
                <div
                  key={r.id}
                  className="border-border/40 bg-muted/30 hover:bg-muted/60 flex items-center justify-between rounded-lg border px-3 py-2 text-sm transition-colors"
                >
                  <div>
                    <div className="font-semibold">{r.label}</div>
                    <div className="text-muted-foreground text-xs">{r.contact}</div>
                    {recipientLanguage(r)}
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => remove(r.id)}>
                    {t('remove')}
                  </Button>
                </div>
              ))}
          </div>
        </div>
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <Label>{t('emailLabel')}</Label>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              placeholder={t('labelPlaceholder')}
              value={newEmail.label}
              onChange={(e) => setNewEmail((prev) => ({ ...prev, label: e.target.value }))}
            />
            <Input
              placeholder={t('emailContactPlaceholder')}
              value={newEmail.contact}
              onChange={(e) => setNewEmail((prev) => ({ ...prev, contact: e.target.value }))}
            />
            <Button type="button" onClick={() => addRecipient('email')} className="sm:self-auto">
              {t('add')}
            </Button>
          </div>
          <div className="space-y-2">
            {recipients.filter((r) => r.channel === 'email').length === 0 && (
              <p className="text-muted-foreground text-xs">{t('emptyEmail')}</p>
            )}
            {recipients
              .filter((r) => r.channel === 'email')
              .map((r) => (
                <div
                  key={r.id}
                  className="border-border/40 bg-muted/30 hover:bg-muted/60 flex items-center justify-between rounded-lg border px-3 py-2 text-sm transition-colors"
                >
                  <div>
                    <div className="font-semibold">{r.label}</div>
                    <div className="text-muted-foreground text-xs">{r.contact}</div>
                    {recipientLanguage(r)}
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => remove(r.id)}>
                    {t('remove')}
                  </Button>
                </div>
              ))}
          </div>
        </div>
      </fieldset>
    </section>
  );
}

function ReportEmailSettings({ scope, canConfigure }: { scope: string; canConfigure: boolean }) {
  const locale = useLocale();
  const t = useTranslations('settings.reports');
  const [newEmail, setNewEmail] = useState('');
  const [emailInvalid, setEmailInvalid] = useState(false);
  const {
    apiError,
    emails,
    recipientSites,
    lastUpdatedAt,
    loadRecipients,
    loading,
    pendingSync,
    queueCount,
    saveRecipients,
    saving,
  } = useReportRecipientsOffline(scope);
  const { sites, loading: sitesLoading } = useSites();

  const updateSites = async (email: string, siteId: string, checked: boolean) => {
    if (!canConfigure) return;
    const current = recipientSites.find((row) => row.email === email)?.siteIds ?? [];
    const siteIds = checked
      ? [...new Set([...current, siteId])]
      : current.filter((id) => id !== siteId);
    const assignments = [
      ...recipientSites.filter((row) => row.email !== email),
      { email, siteIds },
    ];
    try {
      const result = await saveRecipients(emails, assignments);
      if (result === 'cancelled') return;
      toast({ title: result === 'queued' ? t('changeQueuedTitle') : t('updatedTitle') });
    } catch {
      toast({
        title: t('saveFailedTitle'),
        description: t('saveFailedDescription'),
        variant: 'destructive',
      });
    }
  };

  const addEmail = async () => {
    if (!canConfigure) return;
    const trimmed = newEmail.trim();
    if (!trimmed) return;
    if (!EMAIL_PATTERN.test(trimmed)) {
      setEmailInvalid(true);
      return;
    }
    setEmailInvalid(false);
    const next = Array.from(new Set([...emails, trimmed]));
    setNewEmail('');
    try {
      const result = await saveRecipients(next);
      if (result === 'cancelled') return;
      toast({
        title: result === 'queued' ? t('changeQueuedTitle') : t('updatedTitle'),
        description: result === 'queued' ? t('changeQueuedDescription') : undefined,
      });
    } catch (error) {
      console.warn('Report recipients save failed', error);
      toast({
        title: t('saveFailedTitle'),
        description: t('saveFailedDescription'),
        variant: 'destructive',
      });
    }
  };

  const removeEmail = async (email: string) => {
    if (!canConfigure) return;
    const next = emails.filter((entry) => entry !== email);
    try {
      const result = await saveRecipients(next);
      if (result === 'cancelled') return;
      toast({
        title: result === 'queued' ? t('removalQueuedTitle') : t('updatedTitle'),
        description: result === 'queued' ? t('removalQueuedDescription') : undefined,
      });
    } catch (error) {
      console.warn('Report recipients save failed', error);
      toast({
        title: t('saveFailedTitle'),
        description: t('saveFailedDescription'),
        variant: 'destructive',
      });
    }
  };

  return (
    <section className="border-border/70 bg-card dark:bg-card/60 rounded-xl border p-6 shadow-sm">
      <header className="mb-4">
        <h2 className="text-base font-bold uppercase tracking-wide">{t('title')}</h2>
        <p className="text-muted-foreground mt-1 text-xs font-medium">{t('description')}</p>
      </header>
      <div className="mb-4 flex flex-wrap items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.16em]">
        {pendingSync ? (
          <span
            data-testid="report-email-queue-state"
            className="rounded-full border border-slate-400/40 bg-slate-500/10 px-2.5 py-1 text-slate-700 dark:text-slate-200"
          >
            {t('queuedForReplay', { count: queueCount })}
          </span>
        ) : (
          <span
            data-testid="report-email-queue-state"
            className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-emerald-700 dark:text-emerald-300"
          >
            {t('synced')}
          </span>
        )}
        {lastUpdatedAt ? (
          <span className="text-muted-foreground">
            {t('lastUpdatedPrefix')} {new Date(lastUpdatedAt).toLocaleString()}
          </span>
        ) : null}
      </div>
      {loading ? (
        <p className="text-muted-foreground text-sm">{t('loading')}</p>
      ) : (
        <div className="space-y-3">
          {apiError ? (
            <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-sm text-amber-800 dark:text-amber-300">
              {locale.startsWith('ar') ? 'تعذر تحميل أو حفظ إعدادات تقارير البريد الإلكتروني. أعد المحاولة، وتحقق من الإعدادات المحفوظة قبل المتابعة.' : 'Email report settings could not be loaded or saved. Try again and check the saved settings before continuing.'}
            </div>
          ) : null}
          <div className="flex flex-col gap-2 sm:flex-row">
            <Label htmlFor="report-email-input" className="sr-only">{t('emailPlaceholder')}</Label>
            <Input
              id="report-email-input"
              data-testid="report-email-input"
              disabled={!canConfigure}
              aria-invalid={emailInvalid || undefined}
              aria-describedby={emailInvalid ? 'report-email-error' : undefined}
              placeholder={t('emailPlaceholder')}
              value={newEmail}
              onChange={(e) => {
                setNewEmail(e.target.value);
                if (!e.target.value.trim() || EMAIL_PATTERN.test(e.target.value.trim())) setEmailInvalid(false);
              }}
            />
            <Button
              data-testid="report-email-add-button"
              type="button"
              onClick={addEmail}
              disabled={!canConfigure || saving || apiError?.kind === 'access'}
            >
              {t('add')}
            </Button>
          </div>
          {emailInvalid ? (
            <p id="report-email-error" role="alert" className="text-destructive text-sm">
              {t('validationInvalidEmailDescription')}
            </p>
          ) : null}
          <div className="space-y-2">
            {emails.length === 0 ? (
              <p className="text-muted-foreground text-xs">{t('empty')}</p>
            ) : (
              emails.map((email) => (
                <div
                  key={email}
                  className="border-border/40 bg-muted/30 hover:bg-muted/60 flex items-center justify-between rounded-lg border px-3 py-2 text-sm transition-colors"
                >
                  <div className="space-y-2">
                    <span>{email}</span>
                    <fieldset className="space-y-1 text-xs">
                      <legend className="font-semibold">{t('assignedSites')}</legend>
                      <p className="text-muted-foreground">{t('assignedSitesHelp')}</p>
                      {sitesLoading ? (
                        <p>{t('sitesLoading')}</p>
                      ) : sites.length === 0 ? (
                        <p>{t('sitesUnavailable')}</p>
                      ) : null}
                      {[
                        ...sites.map((site) => ({ id: site.id, name: site.name })),
                        ...(recipientSites.find((row) => row.email === email)?.siteIds ?? [])
                          .filter((id) => !sites.some((site) => site.id === id))
                          .map((id) => ({ id, name: id })),
                      ].map((site) => (
                        <label key={site.id} className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            className="h-6 w-6 shrink-0"
                            data-testid="report-recipient-site"
                            aria-label={`${email}: ${site.name}`}
                            checked={recipientSites.some(
                              (row) => row.email === email && row.siteIds.includes(site.id),
                            )}
                            disabled={!canConfigure || saving || sitesLoading || apiError?.kind === 'access'}
                            onChange={(event) =>
                              void updateSites(email, site.id, event.target.checked)
                            }
                          />
                          <span>{site.name}</span>
                        </label>
                      ))}
                      {!recipientSites.some(
                        (row) => row.email === email && row.siteIds.length > 0,
                      ) ? (
                        <p>{t('noAssignedSites')}</p>
                      ) : null}
                    </fieldset>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => removeEmail(email)}
                    disabled={!canConfigure || saving || apiError?.kind === 'access'}
                  >
                    {t('remove')}
                  </Button>
                </div>
              ))
            )}
          </div>
          <div>
            <Button
              type="button"
              variant="outline"
              onClick={() => void loadRecipients()}
              disabled={loading || saving}
            >
              {t('refresh')}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

function AlertTypesManager({
  recipients,
  canManageAlertTypes,
  title,
  description,
  filterKeys,
  allowCreate = true,
}: {
  recipients: NotificationRecipient[];
  canManageAlertTypes: boolean;
  title?: string;
  description?: string;
  filterKeys?: readonly string[];
  allowCreate?: boolean;
}) {
  const locale = useLocale();
  const t = useTranslations('settings.alertTypes');
  const tAlertType = useTranslations('dashboard.alertTypes');
  const tDashboard = useTranslations('dashboard');
  const { sites } = useSites();
  const { agents } = useAgents();
  const { cameras } = useInventoryCameras();
  const [rows, setRows] = useState<AlertTypeRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState<string | null>(null);
  const [categoryWarningKeys, setCategoryWarningKeys] = useState<string[]>([]);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [activeCategory, setActiveCategory] = useState<AlertCategory>('operational');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [deleteCandidate, setDeleteCandidate] = useState<AlertTypeRow | null>(null);
  const { data: draftSession, status: draftSessionStatus } = useSession();
  const { access: draftAccess, loading: draftAccessLoading, error: draftAccessError } = useEffectiveAccess();
  const draftBase = useRef<AlertTypeRow | null>(null);
  const manualSavePending = useRef(false);
  const [draftNotice, setDraftNotice] = useState<'restored' | 'conflict' | 'unavailable' | null>(null);
  const [loadedDraftIdentity, setLoadedDraftIdentity] = useState<ReturnType<typeof taxonomyDraftIdentity>>(null);
  const draftCopy = {
    restored: t('manager.draftRestored'), conflict: t('manager.draftConflict'),
    unavailable: t('manager.draftUnavailable'), discard: t('manager.discardDraft'),
    cancel: t('manager.deleteCancel'),
  };

  const rowKey = (row: AlertTypeRow) => row.id ?? row.key;
  const normalizedFilterKeys = useMemo(
    () => (filterKeys ?? []).map((key) => normalizeAlertTypeKey(key)),
    [filterKeys],
  );
  const scopeKey = normalizedFilterKeys.join('|');
  const draftPrincipalMatches = draftAccess?.principalType === 'user' && Boolean(
    draftSession?.subject && draftAccess.principalIds.includes(draftSession.subject),
  );
  const draftAllowed = canManageAlertTypes && draftPrincipalMatches && !draftAccessLoading && !draftAccessError && !draftSession?.error;
  const draftIdentity = useMemo(() => taxonomyDraftIdentity({
    status: draftSessionStatus, tenant: draftSession?.tenant,
    principal: draftSession?.subject, catalog: scopeKey || 'general', canManage: draftAllowed,
  }), [draftSessionStatus, draftSession?.tenant, draftSession?.subject, scopeKey, draftAllowed]);
  const draftIdentityRef = useRef(draftIdentity);
  draftIdentityRef.current = draftIdentity;
  const loadRequest = useRef(0);
  const matchesScope = useCallback(
    (row: Pick<AlertTypeDefinition, 'key'>) =>
      !normalizedFilterKeys.length || normalizedFilterKeys.includes(normalizeAlertTypeKey(row.key)),
    [normalizedFilterKeys],
  );
  const fallbackRows = useMemo(() => buildFallbackAlertTypes(filterKeys), [filterKeys]);
  const visibleRows = useMemo(() => rows.filter((row) => matchesScope(row)), [matchesScope, rows]);
  const visibleRowKeys = visibleRows.map((row) => rowKey(row)).join('|');
  const availableCategories = useMemo(
    () =>
      ALERT_CATEGORIES.filter(
        (category) =>
          visibleRows.some((row) => row.category === category) ||
          fallbackRows.some((row) => row.category === category),
      ),
    [fallbackRows, visibleRows],
  );
  const availableCategoryKey = availableCategories.join('|');
  const rowCounts = countAlertCategories(visibleRows);
  const activeCategoryName = tDashboard(alertCategoryLabelKey(activeCategory));

  useEffect(() => {
    if (!availableCategories.length) {
      return;
    }
    if (!availableCategories.includes(activeCategory)) {
      setActiveCategory(availableCategories[0]);
    }
  }, [activeCategory, availableCategoryKey, availableCategories]);

  useEffect(() => {
    if (!selectedId) {
      return;
    }
    if (!visibleRows.some((row) => rowKey(row) === selectedId)) {
      setSelectedId(visibleRows[0] ? rowKey(visibleRows[0]) : null);
    }
  }, [selectedId, visibleRowKeys, visibleRows]);

  const load = useCallback(async () => {
    const request = ++loadRequest.current;
    setLoading(true);
    setApiError(null);
    setCategoryWarningKeys([]);
    if (!canManageAlertTypes) {
      setLoadedDraftIdentity(draftIdentity);
      setRows(fallbackRows);
      setApiError(t('manager.accessDeniedFallback'));
      setLoading(false);
      return;
    }
    try {
      const resp = await fetch(resolveApiUrl(ALERT_TYPES_API), {
        cache: 'no-store',
      });
      if (!resp.ok) {
        const error = new Error(`Status ${resp.status}`) as Error & {
          status?: number;
        };
        error.status = resp.status;
        throw error;
      }
      const payload = await resp.json();
      if (request !== loadRequest.current || draftIdentityRef.current !== draftIdentity) return;
      const mergedRows = mergeAlertTaxonomyWithDefaultEntries(
        toArray<AlertTypeRow>(payload),
        filterKeys,
      );
      const normalized = mergedRows.map((row) =>
        normalizeAlertTypeRow(row),
      );
      const scopedRows = normalized.filter((entry) => matchesScope(entry.row));
      const currentRows = scopedRows.map((entry) => entry.row);
      const recovery = restoreTaxonomyDraft(draftIdentity, currentRows);
      setLoadedDraftIdentity(draftIdentity);
      if (recovery?.kind === 'restored') {
        const recoveredKey = rowKey(recovery.row);
        const existing = currentRows.some((row) => rowKey(row) === recoveredKey);
        setRows(existing ? currentRows.map((row) => rowKey(row) === recoveredKey ? recovery.row : row) : [...currentRows, recovery.row]);
        draftBase.current = recovery.base;
        setSelectedId(recoveredKey);
        setActiveCategory(recovery.row.category);
        setDialogOpen(true);
        setDraftNotice('restored');
      } else {
        setRows(currentRows);
        if (recovery?.kind === 'conflict') {
          setDialogOpen(false);
          setDraftNotice('conflict');
        }
      }
      setCategoryWarningKeys(
        scopedRows
          .filter((entry) => entry.categorySource !== 'persisted')
          .map((entry) => rowKey(entry.row)),
      );
    } catch (err) {
      if (request !== loadRequest.current || draftIdentityRef.current !== draftIdentity) return;
      setLoadedDraftIdentity(draftIdentity);
      console.warn('Alert types fetch failed', err);
      setRows(normalizedFilterKeys.length ? fallbackRows : []);
      setCategoryWarningKeys([]);
      const status =
        err && typeof err === 'object' && typeof (err as { status?: unknown }).status === 'number'
          ? ((err as { status: number }).status as number)
          : undefined;
      setApiError(status === 403 ? t('manager.accessDeniedFallback') : t('manager.fetchFallback'));
    } finally {
      if (request === loadRequest.current) setLoading(false);
    }
  }, [canManageAlertTypes, draftIdentity, fallbackRows, filterKeys, matchesScope, normalizedFilterKeys.length, t]);

  const loadDefaults = useCallback(async () => {
    if (!canManageAlertTypes) {
      setApiError(t('manager.accessDeniedFallback'));
      return;
    }
    if (MOCKS_ENABLED) {
      setRows((prev) => {
        const defaults = fallbackRows.filter((row) => row.category === activeCategory);
        const existingKeys = new Set(prev.map((row) => normalizeAlertTypeKey(row.key)));
        const missingDefaults = defaults.filter(
          (row) => !existingKeys.has(normalizeAlertTypeKey(row.key)),
        );
        return [...prev, ...missingDefaults];
      });
      toast({
        title: t('manager.savedTitle'),
        description: activeCategoryName,
      });
      return;
    }
    try {
      const resp = await fetch(resolveApiUrl(`${ALERT_TYPES_API}/load-defaults`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: activeCategory }),
      });
      if (!resp.ok) {
        throw new Error(`Status ${resp.status}`);
      }
      await load();
      toast({
        title: t('manager.savedTitle'),
        description: activeCategoryName,
      });
    } catch (err) {
      console.warn('Load defaults failed', err);
      toast({
        title: t('manager.saveFailedTitle'),
        description: t('manager.saveFailedDescription'),
        variant: 'destructive',
      });
    }
  }, [activeCategory, activeCategoryName, canManageAlertTypes, fallbackRows, load, t]);

  useEffect(() => {
    load();
    return () => { loadRequest.current += 1; };
  }, [load, scopeKey]);

  const sanitizeNotifications = (row: AlertTypeRow): AlertTypeRow => {
    const byChannel = (channel: NotificationRecipient['channel']) =>
      new Map(
        recipients
          .filter((r) => r.channel === channel)
          .map((r) => [r.contact.trim(), true] as const),
      );
    const waAllowed = byChannel('whatsapp');
    const emailAllowed = byChannel('email');
    const nextWa = toStringArray(row.notifications?.whatsapp)
      .map((v) => v.trim())
      .filter((v) => v && waAllowed.has(v));
    const nextEmail = toStringArray(row.notifications?.email)
      .map((v) => v.trim())
      .filter((v) => v && emailAllowed.has(v));
    return {
      ...row,
      notifications: {
        whatsapp: Array.from(new Set(nextWa)),
        email: Array.from(new Set(nextEmail)),
        notifyOnSeverities: normalizeNotificationSeverities(row.notifications?.notifyOnSeverities),
      },
    };
  };

  const validateRow = (row: AlertTypeRow) => {
    const sanitized = sanitizeNotifications(row);
    const parsed = alertTypeFormSchema.safeParse(sanitized);
    if (!parsed.success) {
      toast({
        title: t('manager.validationFailedTitle'),
        description: locale.startsWith('ar') ? 'راجع اسم نوع التنبيه والتصنيف والخطورة وجهات الاتصال، ثم احفظ مجدداً.' : 'Review the alert type name, category, severity and recipient contacts, then save again.',
        variant: 'destructive',
      });
      return null;
    }
    return parsed.data;
  };

  const persistRow = async (row: AlertTypeRow) => {
    if (draftNotice === 'conflict' || manualSavePending.current) return;
    if (!canManageAlertTypes || !draftIdentity || draftIdentityRef.current !== draftIdentity) {
      setApiError(t('manager.accessDeniedFallback'));
      return;
    }
    const validated = validateRow(row);
    if (!validated || MOCKS_ENABLED) {
      setRows((prev) => prev.map((r) => (rowKey(r) === rowKey(row) ? (validated ?? r) : r)));
      return;
    }
    manualSavePending.current = true;
    setSavingId(rowKey(row));
    try {
      if (draftBase.current || row.id?.startsWith('local-')) {
        const latest = await fetch(resolveApiUrl(ALERT_TYPES_API), { cache: 'no-store' });
        if (!latest.ok) throw new Error(`Status ${latest.status}`);
        const latestRows = mergeAlertTaxonomyWithDefaultEntries(toArray<AlertTypeRow>(await latest.json()), filterKeys)
          .map((entry) => normalizeAlertTypeRow(entry).row);
        if (draftIdentityRef.current !== draftIdentity) return;
        // shortcut: PATCH has no owner revision precondition; simultaneous writes need an owner CAS.
        if (hasTaxonomyDraftConflict(draftBase.current, row, latestRows)) {
          setRows(latestRows.filter(matchesScope));
          draftBase.current = null;
          setDraftNotice('conflict');
          setDialogOpen(false);
          return;
        }
      }
      // IDs starting with 'local-' are newly created on the client and don't exist on the server
      const isLocal = !row.id || row.id.startsWith('local-');
      const method = isLocal ? 'POST' : 'PATCH';
      const url = resolveApiUrl(`${ALERT_TYPES_API}${isLocal ? '' : `/${row.id}`}`);
      // Strip local ID from payload so the server generates a real one
      const payload = isLocal ? { ...validated, id: undefined } : validated;
      if (draftIdentityRef.current !== draftIdentity) return;
      const resp = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!resp.ok) throw new Error(`Status ${resp.status}`);
      const saved = (await resp.json()) as AlertTypeRow;
      clearTaxonomyDraft(draftIdentity);
      if (draftIdentityRef.current !== draftIdentity) return;
      setRows((prev) => {
        const list = [...prev];
        const idx = list.findIndex((r) => rowKey(r) === rowKey(row));
        if (idx >= 0) list[idx] = saved;
        else list.push(saved);
        return list;
      });
      setCategoryWarningKeys((prev) =>
        prev.filter((key) => key !== rowKey(row) && key !== (saved.id ?? saved.key ?? rowKey(row))),
      );
      setSelectedId(saved.id ?? saved.key ?? rowKey(row));
      draftBase.current = saved;
      setDraftNotice(null);
      toast({ title: t('manager.savedTitle'), description: validated.label });
    } catch (err) {
      console.warn('Save failed', err);
      toast({
        title: t('manager.saveFailedTitle'),
        description: t('manager.saveFailedDescription'),
        variant: 'destructive',
      });
    } finally {
      manualSavePending.current = false;
      setSavingId(null);
    }
  };

  const deleteRow = async (row: AlertTypeRow): Promise<boolean> => {
    if (!canManageAlertTypes) {
      setApiError(t('manager.accessDeniedFallback'));
      return false;
    }
    if (!isCustomAlertType(row)) {
      return false;
    }
    if (MOCKS_ENABLED) {
      setRows((prev) => prev.filter((r) => rowKey(r) !== rowKey(row)));
      setCategoryWarningKeys((prev) => prev.filter((key) => key !== rowKey(row)));
      return true;
    }
    setSavingId(rowKey(row));
    try {
      const targets = Array.from(
        new Set(
          [row.id && !row.id.startsWith('local-') ? row.id : undefined, row.key]
            .map((target) => target?.trim())
            .filter((target): target is string => Boolean(target)),
        ),
      );
      if (!targets.length) {
        throw new Error('Missing alert type id or key');
      }

      let finalStatus = 0;
      for (const target of targets) {
        const resp = await fetch(
          resolveApiUrl(`${ALERT_TYPES_API}/${encodeURIComponent(target)}`),
          {
            method: 'DELETE',
          },
        );
        finalStatus = resp.status;
        if (resp.ok) {
          setRows((prev) => prev.filter((r) => rowKey(r) !== rowKey(row)));
          setCategoryWarningKeys((prev) => prev.filter((key) => key !== rowKey(row)));
          toast({ title: t('manager.deletedTitle'), description: row.label });
          return true;
        }
        if (resp.status !== 404) {
          break;
        }
      }

      if (finalStatus === 404) {
        setRows((prev) => prev.filter((r) => rowKey(r) !== rowKey(row)));
        setCategoryWarningKeys((prev) => prev.filter((key) => key !== rowKey(row)));
        toast({ title: t('manager.deletedTitle'), description: row.label });
        return true;
      }

      throw new Error(`Status ${finalStatus}`);
    } catch (err) {
      console.warn('Delete failed', err);
      toast({
        title: t('manager.deleteFailedTitle'),
        description: t('manager.deleteFailedDescription'),
        variant: 'destructive',
      });
      return false;
    } finally {
      setSavingId(null);
    }
  };

  const addRow = () => {
    if (draftNotice === 'conflict') return;
    if (!allowCreate) {
      return;
    }
    if (!canManageAlertTypes) {
      setApiError(t('manager.accessDeniedFallback'));
      return;
    }
    const tempId = `local-${Date.now()}`;
    const next: AlertTypeRow = {
      id: tempId,
      key: `custom_${rows.length + 1}`,
      label: t('manager.customAlertLabel'),
      category: activeCategory,
      defaultSeverity: 'medium',
      thresholds: { low: 0, medium: 50, high: 80 },
      enabled: true,
      isDefault: false,
      notifications: { whatsapp: [], email: [] },
    };
    setRows((prev) => [...prev, next]);
    draftBase.current = null;
    setDraftNotice(null);
    setSelectedId(tempId);
    setDialogOpen(true);
  };

  const requestDeleteRow = (row: AlertTypeRow) => {
    if (!isCustomAlertType(row)) {
      return;
    }
    setDeleteCandidate(row);
  };

  const confirmDeleteRow = async () => {
    if (!deleteCandidate) {
      return;
    }
    const candidateKey = rowKey(deleteCandidate);
    const deleted = await deleteRow(deleteCandidate);
    if (!deleted) {
      return;
    }
    setDeleteCandidate(null);
    clearTaxonomyDraft(draftIdentity);
    setDraftNotice(null);
    setDialogOpen(false);
    if (selectedId === candidateKey) {
      const next = visibleRows.find((row) => rowKey(row) !== candidateKey);
      setSelectedId(next ? rowKey(next) : null);
    }
  };

  const selected =
    visibleRows.find((r) => rowKey(r) === selectedId) ??
    visibleRows.find((r) => r.category === activeCategory) ??
    null;

  const discardDraft = () => {
    if (selected && dialogOpen) {
      const base = draftBase.current;
      setRows((prev) => base ? prev.map((row) => rowKey(row) === rowKey(selected) ? base : row) : prev.filter((row) => rowKey(row) !== rowKey(selected)));
    }
    clearTaxonomyDraft(draftIdentity);
    setDialogOpen(false);
    setDraftNotice(null);
  };

  if (loadedDraftIdentity !== draftIdentity) {
    return <div className="text-muted-foreground text-sm">{t('manager.loading')}</div>;
  }

  return (
    <section className="border-border/70 bg-card dark:bg-card/60 rounded-xl border p-6 shadow-sm">
      {draftNotice && !dialogOpen ? (
        <div role={draftNotice === 'restored' ? 'status' : 'alert'} className="mb-4 space-y-2 text-sm">
          <p>{draftCopy[draftNotice]}</p>
          {draftNotice === 'conflict' ? <Button variant="outline" onClick={discardDraft}>{draftCopy.discard}</Button> : null}
        </div>
      ) : null}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold uppercase tracking-wide">
            {title ?? t('manager.title')}
          </h2>
          <p className="text-muted-foreground mt-1 text-xs font-medium">
            {description ?? t('manager.description')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" onClick={load}>
            {t('manager.refresh')}
          </Button>
          <Button variant="secondary" size="sm" onClick={() => void loadDefaults()}>
            {t('manager.loadDefaults')}
          </Button>
          {allowCreate ? (
            <Button size="sm" onClick={addRow} disabled={!canManageAlertTypes}>
              {t('manager.addType')}
            </Button>
          ) : null}
        </div>
      </div>
      {availableCategories.length > 1 ? (
        <div className="border-border/60 bg-muted/30 mb-5 flex flex-wrap items-center gap-2 rounded-xl border p-2">
          <span className="text-muted-foreground px-2 text-xs font-semibold uppercase tracking-wide">
            {t('manager.categorySwitcher')}
          </span>
          {availableCategories.map((category) => {
            const isActive = activeCategory === category;
            const count = rowCounts[category];
            return (
              <Button
                key={category}
                type="button"
                variant={isActive ? 'default' : 'secondary'}
                size="sm"
                className="h-8 gap-2"
                onClick={() => setActiveCategory(category)}
              >
                {tDashboard(alertCategoryLabelKey(category))}
                <Badge
                  variant="outline"
                  className={`text-[10px] uppercase ${isActive ? 'border-current text-inherit' : ''}`}
                >
                  {count}
                </Badge>
              </Button>
            );
          })}
        </div>
      ) : null}
      {apiError && (
        <div className="border-destructive/40 bg-destructive/10 text-destructive mb-4 rounded-md border px-4 py-2 text-sm">
          {apiError}
        </div>
      )}
      {!apiError && categoryWarningKeys.length > 0 && (
        <div className="mb-4 rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm text-amber-700 dark:text-amber-300">
          {t('manager.categoryFallbackWarning', { count: categoryWarningKeys.length })}
        </div>
      )}
      {loading ? (
        <div className="text-muted-foreground grid h-32 place-items-center text-sm">
          {t('manager.loading')}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {visibleRows
              .filter((r) => r.category === activeCategory)
              .map((row) => {
                const key = rowKey(row);
                const isSelected = key === selectedId;
                const thresholds = row.thresholds;
                const localizedLabel = localizeAlertTypeLabel(row, tAlertType);
                const canDeleteRow = isCustomAlertType(row);
                return (
                  <div
                    key={key}
                    className={`group relative rounded-xl border p-4 text-left transition-all duration-200 hover:shadow-md ${
                      isSelected
                        ? 'border-primary/50 bg-primary/5 shadow-sm'
                        : 'border-border/40 from-card to-muted/20 hover:border-border/80 bg-gradient-to-br'
                    }`}
                  >
                    <button
                      type="button"
                      aria-label={localizedLabel}
                      className="focus:ring-primary/50 absolute inset-0 rounded-xl focus:outline-none focus:ring-2"
                      onClick={() => {
                        if (draftNotice === 'conflict') return;
                        draftBase.current = row;
                        setSelectedId(key);
                        setDialogOpen(true);
                      }}
                    />
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-sm font-semibold">{localizedLabel}</div>
                      <div className="flex items-center gap-2">
                        <Badge variant="outline" className="uppercase">
                          {t(`severity.${row.defaultSeverity ?? 'medium'}`)}
                        </Badge>
                        {canDeleteRow ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="text-muted-foreground hover:text-destructive relative z-10 h-8 w-8 shrink-0"
                            title={t('manager.deleteCardAction')}
                            aria-label={t('manager.deleteCardAction')}
                            disabled={savingId === key}
                            onClick={(event) => {
                              event.stopPropagation();
                              requestDeleteRow(row);
                            }}
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </Button>
                        ) : null}
                      </div>
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-xs">
                      <Badge variant="secondary" className="uppercase">
                        {tDashboard(alertCategoryLabelKey(row.category))}
                      </Badge>
                    </div>
                    <div className="text-muted-foreground mt-2 text-xs">
                      {t('manager.thresholdsLabel')}{' '}
                      {thresholds
                        ? `${thresholds.low}/${thresholds.medium}/${thresholds.high}`
                        : t('manager.thresholdsNotConfigured')}
                    </div>
                    <div className="text-muted-foreground mt-1 text-xs">
                      {t('manager.scopeLabel')} {summarizeAlertScope(row.scope, t)}
                    </div>
                  </div>
                );
              })}
          </div>
          <Dialog open={dialogOpen} onOpenChange={(open) => open ? setDialogOpen(true) : discardDraft()}>
            <DialogContent className="sm:max-w-4xl" showCloseButton>
              <DialogHeader>
                <DialogTitle>{t('manager.dialogTitle')}</DialogTitle>
                {draftNotice ? <p role={draftNotice === 'restored' ? 'status' : 'alert'} className="text-sm">{draftCopy[draftNotice]}</p> : null}
              </DialogHeader>
              {selected ? (
                <AlertTypeEditor
                  row={selected}
                  readOnly={!canManageAlertTypes}
                  onChange={(patch) => {
                    if (!canManageAlertTypes) return;
                    const next = { ...selected, ...patch };
                    if (draftBase.current === null && !selected.id?.startsWith('local-')) draftBase.current = selected;
                    if (!storeTaxonomyDraft(draftIdentity, draftBase.current, next)) setDraftNotice('unavailable');
                    setRows((prev) =>
                      prev.map((r) => (rowKey(r) === rowKey(selected) ? { ...r, ...patch } : r)),
                    );
                    if (patch.category) {
                      setActiveCategory(patch.category);
                    }
                  }}
                  onSave={persistRow}
                  onDelete={requestDeleteRow}
                  savingId={savingId}
                  translatedLabel={localizeAlertTypeLabel(selected, tAlertType)}
                  sites={sites}
                  agents={agents}
                  cameras={cameras}
                  recipients={recipients}
                />
              ) : (
                <p className="text-muted-foreground text-sm">{t('manager.emptyState')}</p>
              )}
              <DialogFooter><Button variant="outline" onClick={discardDraft}>{draftCopy.cancel}</Button></DialogFooter>
            </DialogContent>
          </Dialog>
          <Dialog
            open={Boolean(deleteCandidate)}
            onOpenChange={(open) => {
              if (!open) {
                setDeleteCandidate(null);
              }
            }}
          >
            <DialogContent className="sm:max-w-md" showCloseButton>
              <DialogHeader>
                <DialogTitle>{t('manager.deleteConfirmTitle')}</DialogTitle>
                <DialogDescription>
                  {t('manager.deleteConfirmDescription', {
                    label: deleteCandidate?.label ?? t('manager.customAlertLabel'),
                  })}
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setDeleteCandidate(null)}
                  disabled={deleteCandidate ? savingId === rowKey(deleteCandidate) : false}
                >
                  {t('manager.deleteCancel')}
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  onClick={() => void confirmDeleteRow()}
                  disabled={deleteCandidate ? savingId === rowKey(deleteCandidate) : false}
                >
                  {deleteCandidate && savingId === rowKey(deleteCandidate)
                    ? t('manager.deleting')
                    : t('manager.deleteConfirmAction')}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      )}
    </section>
  );
}

function AlertTypeEditor({
  row,
  readOnly,
  onChange,
  onSave,
  onDelete,
  savingId,
  translatedLabel,
  sites,
  agents,
  cameras,
  recipients,
}: {
  row: AlertTypeRow;
  readOnly: boolean;
  onChange: (patch: Partial<AlertTypeRow>) => void;
  onSave: (row: AlertTypeRow) => void;
  onDelete: (row: AlertTypeRow) => void;
  savingId: string | null;
  translatedLabel: string;
  sites: { id: string; name: string }[];
  agents: { id: string; name: string; siteId: string }[];
  cameras: { id: string; name: string; agentId: string; zoneId?: string; site: string }[];
  recipients: NotificationRecipient[];
}) {
  const t = useTranslations('settings.alertTypes.editor');
  const tSeverity = useTranslations('settings.alertTypes.severity');
  const tDashboard = useTranslations('dashboard');
  const thresholds = row.thresholds;
  const notificationSelection = row.notifications ?? {
    whatsapp: [],
    email: [],
    notifyOnSeverities: [],
  };
  const normalizedNotificationSelection = {
    whatsapp: toStringArray(notificationSelection.whatsapp),
    email: toStringArray(notificationSelection.email),
    notifyOnSeverities: normalizeNotificationSeverities(notificationSelection.notifyOnSeverities),
  };

  const toggleRecipient = (id: string, channel: 'whatsapp' | 'email') => {
    const target = recipients.find((r) => r.id === id);
    if (!target) return;
    const value = target.contact.trim();
    const current = normalizedNotificationSelection[channel];
    const next = current.includes(value) ? current.filter((x) => x !== value) : [...current, value];
    onChange({
      notifications: {
        ...normalizedNotificationSelection,
        [channel]: next,
      },
    });
  };

  const toggleNotificationSeverity = (severity: AlertSeverity) => {
    const current = normalizedNotificationSelection.notifyOnSeverities;
    const notifyOnSeverities = current.includes(severity)
      ? current.filter((value) => value !== severity)
      : [...current, severity];
    onChange({
      notifications: {
        ...normalizedNotificationSelection,
        notifyOnSeverities,
      },
    });
  };

  return (
    <fieldset disabled={readOnly} aria-label={translatedLabel} className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-lg font-semibold">{translatedLabel}</h3>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-2">
          <Label htmlFor="alert-type-label">{t('label')}</Label>
          <Input id="alert-type-label" value={row.label} onChange={(e) => onChange({ label: e.target.value })} />
        </div>
        <div className="space-y-2">
          <Label>{t('defaultSeverity')}</Label>
          <Select
            value={row.defaultSeverity ?? 'medium'}
            onValueChange={(v) =>
              onChange({ defaultSeverity: v as AlertTypeRow['defaultSeverity'] })
            }
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {['low', 'medium', 'high', 'critical'].map((opt) => (
                <SelectItem key={opt} value={opt}>
                  {tSeverity(opt)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="alert-type-description">{t('description')}</Label>
          <Textarea
            id="alert-type-description"
            rows={2}
            value={row.description ?? ''}
            onChange={(e) => onChange({ description: e.target.value })}
            placeholder={t('descriptionPlaceholder')}
          />
        </div>
        <div className="space-y-2">
          <Label>{t('category')}</Label>
          <Select
            value={row.category}
            onValueChange={(value) => onChange({ category: value as AlertCategory })}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ALERT_CATEGORIES.map((category) => (
                <SelectItem key={category} value={category}>
                  {tDashboard(alertCategoryLabelKey(category))}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <AlertScopePicker
        scope={row.scope}
        onChange={(scope) => onChange({ scope })}
        sites={sites}
        agents={agents}
        cameras={cameras}
      />

      <div className="space-y-2">
        <Label>{t('thresholdsTitle')}</Label>
        {thresholds ? (
          <>
            <div className="grid grid-cols-3 gap-2">
              <Input
                type="number"
                min={0}
                max={100}
                value={thresholds.low}
                onChange={(e) =>
                  onChange({ thresholds: { ...thresholds, low: Number(e.target.value) } })
                }
              />
              <Input
                type="number"
                min={0}
                max={100}
                value={thresholds.medium}
                onChange={(e) =>
                  onChange({ thresholds: { ...thresholds, medium: Number(e.target.value) } })
                }
              />
              <Input
                type="number"
                min={0}
                max={100}
                value={thresholds.high}
                onChange={(e) =>
                  onChange({ thresholds: { ...thresholds, high: Number(e.target.value) } })
                }
              />
            </div>
            <p className="text-muted-foreground text-xs">{t('thresholdsHelp')}</p>
          </>
        ) : (
          <p className="text-muted-foreground text-sm" role="status">
            {t('thresholdsNotConfigured')}
          </p>
        )}
        <p className="text-muted-foreground text-xs">{t('faceThresholdSeparate')}</p>
        <p className="text-muted-foreground text-xs">{t('criticalSemantics')}</p>
      </div>

      <div className="space-y-2">
        <Label>{t('notificationRouting')}</Label>
        <div className="space-y-1">
          <p className="text-muted-foreground text-xs">{t('notificationSeverities')}</p>
          <div className="flex flex-wrap gap-3">
            {ALERT_SEVERITIES.map((severity) => (
              <label key={severity} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={normalizedNotificationSelection.notifyOnSeverities.includes(severity)}
                  onChange={() => toggleNotificationSeverity(severity)}
                />
                <span>{tSeverity(severity)}</span>
              </label>
            ))}
          </div>
          <p className="text-muted-foreground text-xs">{t('notificationSeveritiesHelp')}</p>
          {normalizedNotificationSelection.notifyOnSeverities.length === 0 ? (
            <p className="text-xs text-amber-700">{t('noNotificationSeverities')}</p>
          ) : null}
        </div>
        <div className="space-y-1">
          <p className="text-muted-foreground text-xs">{t('whatsapp')}</p>
          <div className="flex flex-wrap gap-2">
            {recipients
              .filter((r) => r.channel === 'whatsapp')
              .map((r) => (
                <label key={r.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={normalizedNotificationSelection.whatsapp.includes(r.contact.trim())}
                    onChange={() => toggleRecipient(r.id, 'whatsapp')}
                  />
                  {r.label}
                </label>
              ))}
            {recipients.filter((r) => r.channel === 'whatsapp').length === 0 && (
              <p className="text-muted-foreground text-xs">{t('noWhatsappRecipients')}</p>
            )}
          </div>
        </div>
        <div className="space-y-1">
          <p className="text-muted-foreground text-xs">{t('email')}</p>
          <div className="flex flex-wrap gap-2">
            {recipients
              .filter((r) => r.channel === 'email')
              .map((r) => (
                <label key={r.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={normalizedNotificationSelection.email.includes(r.contact.trim())}
                    onChange={() => toggleRecipient(r.id, 'email')}
                  />
                  {r.label}
                </label>
              ))}
            {recipients.filter((r) => r.channel === 'email').length === 0 && (
              <p className="text-muted-foreground text-xs">{t('noEmailRecipients')}</p>
            )}
          </div>
        </div>
      </div>

      <div className="border-border/40 flex items-center justify-end gap-2 border-t pt-4">
        {isCustomAlertType(row) && (
          <Button
            size="sm"
            variant="ghost"
            className="text-destructive hover:text-destructive"
            onClick={() => !readOnly && onDelete(row)}
            disabled={readOnly || savingId === (row.id ?? row.key)}
          >
            {t('delete')}
          </Button>
        )}
        <Button size="sm" onClick={() => !readOnly && onSave(row)} disabled={readOnly || savingId === (row.id ?? row.key)}>
          {savingId === (row.id ?? row.key) ? t('saving') : t('saveChanges')}
        </Button>
      </div>
    </fieldset>
  );
}
