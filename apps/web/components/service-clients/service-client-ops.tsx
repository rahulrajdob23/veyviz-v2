'use client';

import * as React from 'react';
import Link from 'next/link';
import type { Route } from 'next';
import { useSession } from 'next-auth/react';
import { useTranslations } from 'next-intl';
import {
  ArrowLeft,
  ExternalLink,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Search,
  Send,
  Settings,
  ShieldCheck,
} from 'lucide-react';
import { AccessDeniedState } from '@/components/access-denied-state';
import { CopyButton } from '@/components/CopyButton';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { toast } from '@/hooks/use-toast';
import {
  SERVICE_CLIENT_MANAGE_ACCESS,
  canFetchProtectedFrontendData,
  hasAccess,
} from '@/lib/access-control';
import {
  buildBootstrapBundleFilename,
  formatAdminStatus,
  formatPermissionModelLabel,
  formatOnboardingState,
  formatPurposeLabel,
  formatPurposeCapability,
  normalizeBootstrapBundle,
  normalizeWebhookPolicy,
  normalizeServiceClientCertificates,
  normalizeServiceClientCollection,
  normalizeServiceClientDetail,
  normalizeIntegrationSync,
  normalizeWatchlistSync,
  resolveIssueBootstrapDisabledReason,
  resolveServiceClientEffectiveRuntimePermissions,
  SERVICE_CLIENT_PURPOSE_OPTIONS,
  SERVICE_CLIENT_PERMISSION_MODEL_OPTIONS,
  type BootstrapBundle,
  type ServiceClientCertificate,
  type ServiceClientDetail,
  type ServiceClientIntegrationSync,
  type ServiceClientSummary,
  type ServiceClientWatchlistSync,
  type WebhookPolicyStatus,
} from '@/lib/service-clients';
import { cn } from '@/lib/utils';

const DEFAULT_BOOTSTRAP_TTL_MINUTES = 10;
const JSON_HEADERS = { Accept: 'application/json' };
const PLATFORM_DISPATCHER_SIGNING_SECRET_REF = 'env:DISPATCHER_SIGNING_SECRET';

type ServiceClientFormState = {
  clientId: string;
  displayName: string;
  description: string;
  vendor: string;
  owner: string;
  contactEmail: string;
  environment: string;
  /**
   * The client's tailnet address. Registration is the authorization for the direct HD feed, so
   * this is the only source a camera's `aiHdAllowedPeers` may be derived from. Empty leaves the
   * client unauthorized; clearing it on an existing registration revokes that authorization.
   */
  tailnetAddress: string;
  permissionModel: string;
  requestedPurposes: string[];
  adminStatus: string;
};

type IntegrationSyncFormState = {
  enabled: boolean;
  webhookUrl: string;
  subscribedEvents: string;
  replayWindowMinutes: string;
  signingSecretRef: string;
  clearSigningSecret: boolean;
};

function emptyForm(): ServiceClientFormState {
  return {
    clientId: '',
    displayName: '',
    description: '',
    vendor: '',
    owner: '',
    contactEmail: '',
    environment: 'prod',
    tailnetAddress: '',
    permissionModel: 'scoped_runtime_bundle_v2',
    requestedPurposes: [],
    adminStatus: 'active',
  };
}

function formFromClient(
  client?: ServiceClientSummary | ServiceClientDetail | null,
): ServiceClientFormState {
  if (!client) return emptyForm();
  return {
    clientId: client.clientId,
    displayName: client.displayName,
    description: client.description ?? '',
    vendor: client.vendor ?? '',
    owner: client.owner ?? '',
    contactEmail: client.contactEmail ?? '',
    environment: client.environment ?? 'prod',
    tailnetAddress: client.tailnetAddress ?? '',
    permissionModel: client.permissionModel ?? 'scoped_runtime_bundle_v2',
    requestedPurposes: [...client.requestedPurposes],
    adminStatus: client.adminStatus ?? 'active',
  };
}

function syncFormFromConfig(
  sync?: ServiceClientWatchlistSync | ServiceClientIntegrationSync | null,
): IntegrationSyncFormState {
  return {
    enabled: Boolean(sync?.enabled),
    webhookUrl: sync?.webhookUrl ?? '',
    subscribedEvents: (sync?.subscribedEvents ?? []).join(', '),
    replayWindowMinutes:
      sync?.replayWindowMinutes === undefined ? '' : String(sync.replayWindowMinutes),
    signingSecretRef: '',
    clearSigningSecret: false,
  };
}

function normalizeErrorMessage(payload: unknown, fallback: string): string {
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    const error = (payload as { error?: unknown }).error;
    if (typeof error === 'string' && error.trim()) {
      return error.trim();
    }
  }
  if (typeof payload === 'string' && payload.trim()) {
    return payload.trim();
  }
  return fallback;
}

async function requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...init,
    cache: 'no-store',
    headers: {
      ...JSON_HEADERS,
      ...(init.headers ?? {}),
    },
  });
  const raw = await response.text();
  const payload = raw ? JSON.parse(raw) : null;
  if (!response.ok) {
    throw new Error(normalizeErrorMessage(payload, `Request failed (${response.status})`));
  }
  return payload as T;
}

function renderPills(values: string[], emptyLabel: string) {
  if (!values.length) {
    return <span className="text-muted-foreground text-xs">{emptyLabel}</span>;
  }
  return (
    <div className="flex flex-wrap gap-2">
      {values.map((value) => (
        <Badge key={value} variant="outline" className="rounded-full">
          {value}
        </Badge>
      ))}
    </div>
  );
}

function buildCapabilityLabels(client: {
  requestedPurposes: string[];
  requestedCapabilities?: string[];
}) {
  return client.requestedPurposes.map((purpose, index) => {
    const capability = client.requestedCapabilities?.[index] ?? formatPurposeCapability(purpose);
    return `${formatPurposeLabel(purpose)} (${capability})`;
  });
}

function permissionModelVariant(permissionModel?: string) {
  return permissionModel === 'legacy_full_runtime_bundle_v1' ? 'destructive' : 'outline';
}

function resolveFormEffectivePermissions(form: ServiceClientFormState) {
  return resolveServiceClientEffectiveRuntimePermissions({
    requestedPurposes: form.requestedPurposes,
    permissionModel: form.permissionModel,
  });
}

function isScopedBundle(permissionModel: string) {
  return permissionModel === 'scoped_runtime_bundle_v2';
}

export function ServiceClientOpsScreen({ clientId }: { clientId?: string }) {
  const t = useTranslations('settings.serviceClients');
  const { status } = useSession();
  const { access, loading: accessLoading } = useEffectiveAccess();
  const canManage = hasAccess(access, SERVICE_CLIENT_MANAGE_ACCESS);
  const canFetchServiceClients = canFetchProtectedFrontendData({
    status,
    accessLoading,
    access,
    matcher: SERVICE_CLIENT_MANAGE_ACCESS,
  });
  const isDetail = Boolean(clientId);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [serviceClients, setServiceClients] = React.useState<ServiceClientSummary[]>([]);
  const [detail, setDetail] = React.useState<ServiceClientDetail | null>(null);
  const [webhookPolicy, setWebhookPolicy] = React.useState<WebhookPolicyStatus | null>(null);
  const [editorOpen, setEditorOpen] = React.useState(false);
  const [editorMode, setEditorMode] = React.useState<'create' | 'edit'>('create');
  const [editorSaving, setEditorSaving] = React.useState(false);
  const [editorForm, setEditorForm] = React.useState<ServiceClientFormState>(emptyForm());
  const [bootstrapOpen, setBootstrapOpen] = React.useState(false);
  const [bootstrapSaving, setBootstrapSaving] = React.useState(false);
  const [bootstrapResult, setBootstrapResult] = React.useState<BootstrapBundle | null>(null);
  const [bootstrapTtlMinutes, setBootstrapTtlMinutes] = React.useState(
    DEFAULT_BOOTSTRAP_TTL_MINUTES,
  );
  const [bootstrapClientId, setBootstrapClientId] = React.useState('');
  const [watchlistSaving, setWatchlistSaving] = React.useState(false);
  const [topologySaving, setTopologySaving] = React.useState(false);
  const [forensicsSaving, setForensicsSaving] = React.useState(false);
  const [watchlistForm, setWatchlistForm] = React.useState<IntegrationSyncFormState>(
    syncFormFromConfig(null),
  );
  const [topologyForm, setTopologyForm] = React.useState<IntegrationSyncFormState>(
    syncFormFromConfig(null),
  );
  const [forensicsForm, setForensicsForm] = React.useState<IntegrationSyncFormState>(
    syncFormFromConfig(null),
  );
  const [searchTerm, setSearchTerm] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState('all');
  const [onboardingFilter, setOnboardingFilter] = React.useState('all');
  const bootstrapClient = React.useMemo(() => {
    if (detail?.clientId === bootstrapClientId) {
      return detail;
    }
    return serviceClients.find((client) => client.clientId === bootstrapClientId) ?? null;
  }, [bootstrapClientId, detail, serviceClients]);
  const visibleClients = React.useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    return serviceClients.filter((client) => {
      const matchesQuery =
        !query ||
        [client.clientId, client.displayName, client.vendor, client.owner, client.contactEmail]
          .filter(Boolean)
          .some((value) => String(value).toLowerCase().includes(query));
      const matchesStatus =
        statusFilter === 'all' || (client.adminStatus ?? '').toLowerCase() === statusFilter;
      const matchesOnboarding =
        onboardingFilter === 'all' ||
        (client.onboardingState ?? '').toLowerCase() === onboardingFilter;
      return matchesQuery && matchesStatus && matchesOnboarding;
    });
  }, [onboardingFilter, searchTerm, serviceClients, statusFilter]);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (isDetail && clientId) {
        const [
          policyPayload,
          detailPayload,
          certificatesPayload,
          watchlistPayload,
          topologyPayload,
          forensicsPayload,
        ] = await Promise.all([
          requestJson<unknown>('/web-api/integrations/webhook-policy'),
          requestJson<unknown>(`/web-api/service-clients/${clientId}`),
          requestJson<unknown>(`/web-api/service-clients/${clientId}/certificates`),
          requestJson<unknown>(`/web-api/service-clients/${clientId}/watchlist-sync`),
          requestJson<unknown>(`/web-api/service-clients/${clientId}/topology-sync`),
          requestJson<unknown>(`/web-api/service-clients/${clientId}/forensics-processor`),
        ]);
        const normalizedDetail = normalizeServiceClientDetail(detailPayload);
        if (!normalizedDetail) {
          throw new Error('Service-client detail was empty');
        }
        setWebhookPolicy(normalizeWebhookPolicy(policyPayload));
        normalizedDetail.certificates = normalizeServiceClientCertificates(certificatesPayload);
        normalizedDetail.watchlistSync = normalizeWatchlistSync(watchlistPayload);
        normalizedDetail.topologySync = normalizeIntegrationSync(topologyPayload);
        normalizedDetail.forensicsProcessor = normalizeIntegrationSync(forensicsPayload);
        setDetail(normalizedDetail);
        setWatchlistForm(syncFormFromConfig(normalizedDetail.watchlistSync));
        setTopologyForm(syncFormFromConfig(normalizedDetail.topologySync));
        setForensicsForm(syncFormFromConfig(normalizedDetail.forensicsProcessor));
      } else {
        const [policyPayload, payload] = await Promise.all([
          requestJson<unknown>('/web-api/integrations/webhook-policy'),
          requestJson<unknown>('/web-api/service-clients'),
        ]);
        setWebhookPolicy(normalizeWebhookPolicy(policyPayload));
        setServiceClients(normalizeServiceClientCollection(payload));
      }
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Failed to load service-clients');
    } finally {
      setLoading(false);
    }
  }, [clientId, isDetail]);

  React.useEffect(() => {
    if (status !== 'authenticated' || accessLoading) {
      return;
    }
    if (!canFetchServiceClients) {
      setLoading(false);
      return;
    }
    void load();
  }, [accessLoading, canFetchServiceClients, load, status]);

  if (status === 'loading' || accessLoading) {
    return (
      <div className="grid min-h-[40vh] place-items-center">
        <div className="text-muted-foreground flex items-center gap-3 text-sm">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading access...
        </div>
      </div>
    );
  }

  if (status !== 'authenticated') {
    return (
      <AccessDeniedState
        title="Sign in required"
        message="Use your Hub session to manage service-client onboarding."
        actionLabel="Go to login"
        actionHref="/login"
      />
    );
  }

  if (!canManage) {
    return (
      <AccessDeniedState
        title="Access denied"
        message="Your account does not have permission to manage service-client onboarding."
        actionLabel="Return to dashboard"
        actionHref="/"
      />
    );
  }

  if (loading) {
    return (
      <div className="grid min-h-[40vh] place-items-center">
        <div className="text-muted-foreground flex items-center gap-3 text-sm">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading service-client onboarding...
        </div>
      </div>
    );
  }

  const currentClient = detail;

  const openCreateDialog = () => {
    setEditorMode('create');
    setEditorForm(emptyForm());
    setEditorOpen(true);
  };

  const openEditDialog = (client: ServiceClientSummary | ServiceClientDetail) => {
    setEditorMode('edit');
    setEditorForm(formFromClient(client));
    setEditorOpen(true);
  };

  const openBootstrapDialog = (client: ServiceClientSummary | ServiceClientDetail) => {
    setBootstrapClientId(client.clientId);
    setBootstrapTtlMinutes(DEFAULT_BOOTSTRAP_TTL_MINUTES);
    setBootstrapResult(null);
    setBootstrapOpen(true);
  };

  const submitClient = async () => {
    setEditorSaving(true);
    try {
      const path =
        editorMode === 'edit'
          ? `/web-api/service-clients/${editorForm.clientId}`
          : '/web-api/service-clients';
      const method = editorMode === 'edit' ? 'PUT' : 'POST';
      await requestJson(path, {
        method,
        body: JSON.stringify(editorForm),
        headers: {
          'Content-Type': 'application/json',
        },
      });
      toast({
        title: editorMode === 'edit' ? 'Service-client updated' : 'Service-client registered',
      });
      setEditorOpen(false);
      await load();
    } catch (submitError) {
      toast({
        title: 'Unable to save service-client',
        description: submitError instanceof Error ? submitError.message : 'Request failed',
        variant: 'destructive',
      });
    } finally {
      setEditorSaving(false);
    }
  };

  const issueBootstrap = async () => {
    if (!bootstrapClientId) return;
    setBootstrapSaving(true);
    try {
      const payload = await requestJson<unknown>('/web-api/service-clients/bootstrap-token', {
        method: 'POST',
        body: JSON.stringify({
          clientId: bootstrapClientId,
          ttlMinutes: bootstrapTtlMinutes,
        }),
        headers: {
          'Content-Type': 'application/json',
        },
      });
      const bundle = normalizeBootstrapBundle(payload);
      if (!bundle) {
        throw new Error('Bootstrap response did not include a bundle');
      }
      setBootstrapResult(bundle);
      toast({
        title: 'Bootstrap bundle issued',
        description: 'Copy the token once and hand it to the runtime operator.',
      });
    } catch (issueError) {
      toast({
        title: 'Unable to issue bootstrap token',
        description: issueError instanceof Error ? issueError.message : 'Request failed',
        variant: 'destructive',
      });
    } finally {
      setBootstrapSaving(false);
    }
  };

  const revokeActiveCertificate = async (client: ServiceClientSummary | ServiceClientDetail) => {
    try {
      await requestJson(`/web-api/service-clients/${client.clientId}/revoke-active-certificate`, {
        method: 'POST',
      });
      toast({ title: 'Active certificate revoked' });
      await load();
    } catch (revokeError) {
      toast({
        title: 'Unable to revoke active certificate',
        description: revokeError instanceof Error ? revokeError.message : 'Request failed',
        variant: 'destructive',
      });
    }
  };

  const saveWatchlistSync = async () => {
    if (!currentClient) return;
    setWatchlistSaving(true);
    try {
      const subscribedEvents = watchlistForm.subscribedEvents
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean);
      await requestJson(`/web-api/service-clients/${currentClient.clientId}/watchlist-sync`, {
        method: 'PUT',
        body: JSON.stringify({
          enabled: watchlistForm.enabled,
          webhookUrl: watchlistForm.webhookUrl,
          subscribedEvents,
          replayWindowSeconds: watchlistForm.replayWindowMinutes
            ? Number(watchlistForm.replayWindowMinutes) * 60
            : undefined,
          signingSecretRef: PLATFORM_DISPATCHER_SIGNING_SECRET_REF,
        }),
        headers: {
          'Content-Type': 'application/json',
        },
      });
      toast({ title: 'Watchlist sync saved' });
      await load();
    } catch (saveError) {
      toast({
        title: 'Unable to save watchlist sync',
        description: saveError instanceof Error ? saveError.message : 'Request failed',
        variant: 'destructive',
      });
    } finally {
      setWatchlistSaving(false);
    }
  };

  const saveTopologySync = async () => {
    if (!currentClient) return;
    setTopologySaving(true);
    try {
      const subscribedEvents = topologyForm.subscribedEvents
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean);
      await requestJson(`/web-api/service-clients/${currentClient.clientId}/topology-sync`, {
        method: 'PUT',
        body: JSON.stringify({
          enabled: topologyForm.enabled,
          webhookUrl: topologyForm.webhookUrl,
          subscribedEvents,
          replayWindowSeconds: topologyForm.replayWindowMinutes
            ? Number(topologyForm.replayWindowMinutes) * 60
            : undefined,
          signingSecretRef: PLATFORM_DISPATCHER_SIGNING_SECRET_REF,
        }),
        headers: {
          'Content-Type': 'application/json',
        },
      });
      // i18n-check-ignore -- technical operator action label.
      toast({ title: 'Topology sync saved' });
      await load();
    } catch (saveError) {
      toast({
        // i18n-check-ignore -- technical operator action label.
        title: 'Unable to save topology sync',
        // i18n-check-ignore -- standard technical fallback used in this operator surface.
        description: saveError instanceof Error ? saveError.message : 'Request failed',
        variant: 'destructive',
      });
    } finally {
      setTopologySaving(false);
    }
  };

  const saveForensicsProcessor = async () => {
    if (!currentClient) return;
    setForensicsSaving(true);
    try {
      const subscribedEvents = forensicsForm.subscribedEvents
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean);
      await requestJson(`/web-api/service-clients/${currentClient.clientId}/forensics-processor`, {
        method: 'PUT',
        body: JSON.stringify({
          enabled: forensicsForm.enabled,
          processorEndpointUrl: forensicsForm.webhookUrl,
          subscribedEvents,
          replayWindowSeconds: forensicsForm.replayWindowMinutes
            ? Number(forensicsForm.replayWindowMinutes) * 60
            : undefined,
          signingSecretRef: forensicsForm.signingSecretRef || undefined,
          clearSigningSecret: forensicsForm.clearSigningSecret,
        }),
        headers: {
          'Content-Type': 'application/json',
        },
      });
      toast({ title: t('toasts.forensicsSaved') });
      await load();
    } catch (saveError) {
      toast({
        title: t('toasts.forensicsSaveFailed'),
        description: saveError instanceof Error ? saveError.message : t('toasts.requestFailed'),
        variant: 'destructive',
      });
    } finally {
      setForensicsSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <header className="space-y-3">
        {isDetail ? (
          <Link
            href={'/settings/service-clients' as Route}
            className="text-muted-foreground hover:text-foreground inline-flex items-center gap-2 text-sm font-medium"
          >
            <ArrowLeft className="h-4 w-4" />
            {t('detail.backToList')}
          </Link>
        ) : null}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">
              {isDetail
                ? (currentClient?.displayName ?? t('detail.fallbackTitle'))
                : t('list.title')}
            </h1>
            <p className="text-muted-foreground text-sm">
              {isDetail
                ? (currentClient?.clientId ?? t('detail.descriptionFallback'))
                : t('list.description')}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {!isDetail ? (
              <Button type="button" onClick={openCreateDialog}>
                <Plus className="mr-2 h-4 w-4" />
                {t('actions.register')}
              </Button>
            ) : null}
            {isDetail && currentClient ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => openBootstrapDialog(currentClient)}
                  disabled={Boolean(resolveIssueBootstrapDisabledReason(currentClient))}
                  title={resolveIssueBootstrapDisabledReason(currentClient) ?? undefined}
                >
                  {t('actions.issueBootstrap')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => openEditDialog(currentClient)}
                >
                  {t('actions.actions')}
                </Button>
              </>
            ) : null}
            <Button type="button" variant="outline" onClick={() => void load()}>
              <RefreshCw className="mr-2 h-4 w-4" />
              {t('actions.refresh')}
            </Button>
          </div>
        </div>
        {currentClient ? (
          <div className="flex flex-wrap gap-2">
            <Badge variant={stateBadgeVariant(currentClient.onboardingState)}>
              {formatOnboardingState(currentClient.onboardingState)}
            </Badge>
            <Badge variant="outline">{formatAdminStatus(currentClient.adminStatus)}</Badge>
            <Badge variant={permissionModelVariant(currentClient.permissionModel)}>
              {formatPermissionModelLabel(currentClient.permissionModel)}
            </Badge>
          </div>
        ) : null}
      </header>

      {error ? (
        <Card className="border-destructive/40 bg-destructive/10">
          <CardContent className="text-destructive pt-6 text-sm">{error}</CardContent>
        </Card>
      ) : null}

      {!isDetail ? <WebhookPolicyCard policy={webhookPolicy} compact /> : null}

      {!isDetail ? (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_18rem]">
          <div className="space-y-4">
            <ServiceClientFilters
              searchTerm={searchTerm}
              onboardingFilter={onboardingFilter}
              statusFilter={statusFilter}
              onSearchTermChange={setSearchTerm}
              onOnboardingFilterChange={setOnboardingFilter}
              onStatusFilterChange={setStatusFilter}
              onRefresh={() => void load()}
            />
            {serviceClients.length ? (
              <ServiceClientTable
                clients={visibleClients}
                onIssueBootstrap={openBootstrapDialog}
                onRevokeActiveCertificate={revokeActiveCertificate}
              />
            ) : (
              <Card>
                <CardContent className="pt-6">
                  <div className="space-y-2">
                    <div className="text-sm font-medium">{t('list.emptyTitle')}</div>
                    <div className="text-muted-foreground text-sm">
                      {t('list.emptyDescription')}
                    </div>
                  </div>
                </CardContent>
              </Card>
            )}
            {serviceClients.length && !visibleClients.length ? (
              <Card>
                <CardContent className="text-muted-foreground pt-6 text-sm">
                  {t('list.noFilterMatches')}
                </CardContent>
              </Card>
            ) : null}
          </div>
          <OnboardingStepsPanel />
        </div>
      ) : currentClient ? (
        <ServiceClientDetailTabs
          client={currentClient}
          watchlistForm={watchlistForm}
          topologyForm={topologyForm}
          forensicsForm={forensicsForm}
          watchlistSaving={watchlistSaving}
          topologySaving={topologySaving}
          forensicsSaving={forensicsSaving}
          webhookPolicy={webhookPolicy}
          onWatchlistFormChange={setWatchlistForm}
          onTopologyFormChange={setTopologyForm}
          onForensicsFormChange={setForensicsForm}
          onSaveWatchlist={saveWatchlistSync}
          onSaveTopology={saveTopologySync}
          onSaveForensics={saveForensicsProcessor}
          onEdit={openEditDialog}
          onIssueBootstrap={openBootstrapDialog}
          onRevokeActiveCertificate={revokeActiveCertificate}
        />
      ) : null}

      <ClientFormDialog
        open={editorOpen}
        mode={editorMode}
        form={editorForm}
        onOpenChange={setEditorOpen}
        onChange={setEditorForm}
        onSubmit={submitClient}
        saving={editorSaving}
      />

      <BootstrapDialog
        open={bootstrapOpen}
        bundle={bootstrapResult}
        client={bootstrapClient}
        ttlMinutes={bootstrapTtlMinutes}
        onTtlMinutesChange={setBootstrapTtlMinutes}
        onOpenChange={(open) => {
          setBootstrapOpen(open);
          if (!open) {
            setBootstrapResult(null);
          }
        }}
        onIssue={issueBootstrap}
        issuing={bootstrapSaving}
      />
    </div>
  );
}

function ServiceClientFilters({
  searchTerm,
  onboardingFilter,
  statusFilter,
  onSearchTermChange,
  onOnboardingFilterChange,
  onStatusFilterChange,
  onRefresh,
}: {
  searchTerm: string;
  onboardingFilter: string;
  statusFilter: string;
  onSearchTermChange: (value: string) => void;
  onOnboardingFilterChange: (value: string) => void;
  onStatusFilterChange: (value: string) => void;
  onRefresh: () => void;
}) {
  const t = useTranslations('settings.serviceClients');
  return (
    <Card className="border-border/70">
      <CardContent className="grid gap-3 p-4 lg:grid-cols-[minmax(0,1fr)_12rem_12rem_auto]">
        <div className="relative">
          <Search className="text-muted-foreground absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2" />
          <Input
            value={searchTerm}
            onChange={(event) => onSearchTermChange(event.target.value)}
            className="pl-9"
            placeholder={t('filters.searchPlaceholder')}
          />
        </div>
        <Select value={onboardingFilter} onValueChange={onOnboardingFilterChange}>
          <SelectTrigger>
            <SelectValue placeholder={t('filters.allOnboardings')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('filters.allOnboardings')}</SelectItem>
            <SelectItem value="not_onboarded">{t('states.notOnboarded')}</SelectItem>
            <SelectItem value="bootstrap_issued">{t('states.bootstrapIssued')}</SelectItem>
            <SelectItem value="certificate_active">{t('states.certificateActive')}</SelectItem>
          </SelectContent>
        </Select>
        <Select value={statusFilter} onValueChange={onStatusFilterChange}>
          <SelectTrigger>
            <SelectValue placeholder={t('filters.allStatuses')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('filters.allStatuses')}</SelectItem>
            <SelectItem value="active">{t('states.active')}</SelectItem>
            <SelectItem value="bootstrap_blocked">{t('states.bootstrapBlocked')}</SelectItem>
          </SelectContent>
        </Select>
        <Button type="button" variant="outline" onClick={onRefresh}>
          <RefreshCw className="mr-2 h-4 w-4" />
          {t('actions.refresh')}
        </Button>
      </CardContent>
    </Card>
  );
}

function ServiceClientTable({
  clients,
  onIssueBootstrap,
  onRevokeActiveCertificate,
}: {
  clients: ServiceClientSummary[];
  onIssueBootstrap: (client: ServiceClientSummary) => void;
  onRevokeActiveCertificate: (client: ServiceClientSummary) => void;
}) {
  const t = useTranslations('settings.serviceClients');
  return (
    <Card className="border-border/70 overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[880px] text-sm">
          <thead className="bg-muted/40 text-muted-foreground">
            <tr className="border-b">
              <th className="px-4 py-3 text-left font-medium">{t('table.client')}</th>
              <th className="px-4 py-3 text-left font-medium">{t('table.capabilities')}</th>
              <th className="px-4 py-3 text-left font-medium">{t('table.certificate')}</th>
              <th className="px-4 py-3 text-left font-medium">{t('table.webhooks')}</th>
              <th className="px-4 py-3 text-left font-medium">{t('table.lastDelivery')}</th>
              <th className="px-4 py-3 text-right font-medium">{t('table.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {clients.map((client) => {
              const configuredWebhooks = [
                client.watchlistSyncEnabled ? 'watchlist' : '',
                client.requestedPurposes.includes('topology_sync') ? 'topology' : '',
                client.requestedPurposes.includes('forensics_callbacks') ? 'forensics' : '',
              ].filter(Boolean);
              return (
                <tr key={client.clientId} className="border-b last:border-b-0">
                  <td className="px-4 py-4 align-top">
                    <Link
                      href={`/settings/service-clients/${client.clientId}` as Route}
                      className="font-medium hover:underline"
                    >
                      {client.displayName}
                    </Link>
                    <div className="text-muted-foreground break-all text-xs">{client.clientId}</div>
                    <div className="mt-2 flex flex-wrap gap-1">
                      <Badge variant={stateBadgeVariant(client.onboardingState)}>
                        {formatOnboardingState(client.onboardingState)}
                      </Badge>
                      <Badge variant="outline">{formatAdminStatus(client.adminStatus)}</Badge>
                    </div>
                  </td>
                  <td className="px-4 py-4 align-top">
                    {renderPills(buildCapabilityLabels(client).slice(0, 3), t('common.none'))}
                    {client.requestedPurposes.length > 3 ? (
                      <div className="text-muted-foreground mt-1 text-xs">
                        {t('table.moreCount', { count: client.requestedPurposes.length - 3 })}
                      </div>
                    ) : null}
                  </td>
                  <td className="px-4 py-4 align-top">
                    <div
                      className={cn('font-medium', toneClass(client.certificateSummary?.status))}
                    >
                      {client.certificateSummary?.status
                        ? formatOnboardingState(client.certificateSummary.status)
                        : t('common.unavailable')}
                    </div>
                    <div className="text-muted-foreground text-xs">
                      {client.certificateSummary?.validUntil
                        ? t('table.expires', { date: client.certificateSummary.validUntil })
                        : t('table.noExpiry')}
                    </div>
                  </td>
                  <td className="px-4 py-4 align-top">
                    {configuredWebhooks.length ? (
                      <div className="text-emerald-500">{t('states.configured')}</div>
                    ) : (
                      <div className="text-muted-foreground">{t('states.notConfigured')}</div>
                    )}
                    <div className="text-muted-foreground text-xs">
                      {t('table.endpointCount', { count: configuredWebhooks.length })}
                    </div>
                  </td>
                  <td className="px-4 py-4 align-top">
                    <div>{client.updatedAt ?? t('common.unavailable')}</div>
                    <div className="text-muted-foreground text-xs">{t('table.registryUpdate')}</div>
                  </td>
                  <td className="px-4 py-4 text-right align-top">
                    <div className="flex justify-end gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => onIssueBootstrap(client)}
                        disabled={Boolean(resolveIssueBootstrapDisabledReason(client))}
                        title={resolveIssueBootstrapDisabledReason(client) ?? undefined}
                      >
                        {t('actions.bootstrap')}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => onRevokeActiveCertificate(client)}
                      >
                        {t('actions.revoke')}
                      </Button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <CardContent className="text-muted-foreground border-t py-4 text-sm">
        {t('table.showingCount', { count: clients.length })}
      </CardContent>
    </Card>
  );
}

function OnboardingStepsPanel() {
  const t = useTranslations('settings.serviceClients');
  const steps = [
    [t('onboarding.identityTitle'), t('onboarding.identityDescription')],
    [t('onboarding.capabilitiesTitle'), t('onboarding.capabilitiesDescription')],
    [t('onboarding.webhooksTitle'), t('onboarding.webhooksDescription')],
    [t('onboarding.bootstrapTitle'), t('onboarding.bootstrapDescription')],
  ] as const;
  return (
    <aside className="border-border/70 bg-card/40 rounded-lg border p-5">
      <div className="text-lg font-semibold">{t('onboarding.title')}</div>
      <p className="text-muted-foreground mt-2 text-sm">{t('onboarding.description')}</p>
      <div className="mt-6 space-y-5">
        {steps.map(([title, description], index) => (
          <div key={title} className="flex gap-3">
            <div className="bg-primary text-primary-foreground grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-semibold">
              {index + 1}
            </div>
            <div>
              <div className="font-medium">{title}</div>
              <div className="text-muted-foreground text-sm">{description}</div>
            </div>
          </div>
        ))}
      </div>
      <div className="border-border/70 mt-10 rounded-lg border p-4 text-sm">
        <div className="font-medium">{t('onboarding.helpTitle')}</div>
        <div className="text-muted-foreground mt-1">{t('onboarding.helpDescription')}</div>
        <Link
          href={'/docs/vendor/veyviz-service-client-vendor-integration-bible-v1.md' as Route}
          className="text-primary mt-3 inline-flex items-center gap-2 font-medium"
        >
          {t('onboarding.openGuide')}
          <ExternalLink className="h-4 w-4" />
        </Link>
      </div>
    </aside>
  );
}

function ServiceClientDetailTabs({
  client,
  watchlistForm,
  topologyForm,
  forensicsForm,
  watchlistSaving,
  topologySaving,
  forensicsSaving,
  webhookPolicy,
  onWatchlistFormChange,
  onTopologyFormChange,
  onForensicsFormChange,
  onSaveWatchlist,
  onSaveTopology,
  onSaveForensics,
  onEdit,
  onIssueBootstrap,
  onRevokeActiveCertificate,
}: {
  client: ServiceClientDetail;
  watchlistForm: IntegrationSyncFormState;
  topologyForm: IntegrationSyncFormState;
  forensicsForm: IntegrationSyncFormState;
  watchlistSaving: boolean;
  topologySaving: boolean;
  forensicsSaving: boolean;
  webhookPolicy: WebhookPolicyStatus | null;
  onWatchlistFormChange: (next: IntegrationSyncFormState) => void;
  onTopologyFormChange: (next: IntegrationSyncFormState) => void;
  onForensicsFormChange: (next: IntegrationSyncFormState) => void;
  onSaveWatchlist: () => Promise<void>;
  onSaveTopology: () => Promise<void>;
  onSaveForensics: () => Promise<void>;
  onEdit: (client: ServiceClientDetail) => void;
  onIssueBootstrap: (client: ServiceClientDetail) => void;
  onRevokeActiveCertificate: (client: ServiceClientDetail) => void;
}) {
  const t = useTranslations('settings.serviceClients');
  return (
    <Tabs defaultValue="overview" className="space-y-4">
      <TabsList className="bg-card/60 h-auto w-full justify-start gap-2 overflow-x-auto p-1">
        <TabsTrigger value="overview">{t('tabs.overview')}</TabsTrigger>
        <TabsTrigger value="credentials">{t('tabs.credentials')}</TabsTrigger>
        <TabsTrigger value="webhooks">{t('tabs.webhooks')}</TabsTrigger>
        <TabsTrigger value="delivery">{t('tabs.delivery')}</TabsTrigger>
        <TabsTrigger value="audit">{t('tabs.audit')}</TabsTrigger>
      </TabsList>
      <TabsContent value="overview" className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle>{client.displayName}</CardTitle>
            <CardDescription className="break-all">{client.clientId}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <InfoField
                label={t('fields.description')}
                value={client.description ?? t('common.notProvided')}
              />
              <InfoField
                label={t('fields.vendor')}
                value={client.vendor ?? t('common.notProvided')}
              />
              <InfoField
                label={t('fields.owner')}
                value={client.owner ?? t('common.notProvided')}
              />
              <InfoField
                label={t('fields.contactEmail')}
                value={client.contactEmail ?? t('common.notProvided')}
              />
              <InfoField
                label={t('fields.environment')}
                value={client.environment ?? t('common.notProvided')}
              />
              <InfoField
                label={t('fields.tailnetAddress')}
                value={client.tailnetAddress ?? t('common.notProvided')}
              />
              <InfoField
                label={t('fields.adminStatus')}
                value={formatAdminStatus(client.adminStatus)}
              />
            </div>
            <div className="space-y-2">
              <div className="text-muted-foreground text-xs">
                {t('detail.requestedCapabilities')}
              </div>
              {renderPills(buildCapabilityLabels(client), t('detail.noRequestedCapabilities'))}
            </div>
            <div className="space-y-2">
              <div className="text-muted-foreground text-xs">
                {t('detail.effectiveRuntimePermissions')}
              </div>
              {renderPills(client.effectiveRuntimePermissions, t('detail.noEffectivePermissions'))}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={() => onEdit(client)}>
                {t('actions.editMetadata')}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => onIssueBootstrap(client)}
                disabled={Boolean(resolveIssueBootstrapDisabledReason(client))}
                title={resolveIssueBootstrapDisabledReason(client) ?? undefined}
              >
                {t('actions.issueBootstrapToken')}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => onRevokeActiveCertificate(client)}
              >
                {t('actions.revokeActiveCertificate')}
              </Button>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>{t('detail.lifecycleSummary')}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 text-sm md:grid-cols-3">
            <InfoField
              label={t('fields.onboardingState')}
              value={formatOnboardingState(client.onboardingState)}
            />
            <InfoField
              label={t('fields.lastBootstrapIssued')}
              value={client.lastBootstrapIssuedAt ?? t('states.notIssuedYet')}
            />
            <InfoField
              label={t('fields.permissionModel')}
              value={formatPermissionModelLabel(client.permissionModel)}
            />
          </CardContent>
        </Card>
      </TabsContent>
      <TabsContent value="credentials" className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle>{t('detail.certificateInventory')}</CardTitle>
            <CardDescription>{t('detail.certificateInventoryDescription')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {client.certificates.length ? (
              client.certificates.map((certificate, index) => (
                <CertificateRow
                  key={`${certificate.serial ?? certificate.serialNumber ?? index}`}
                  certificate={certificate}
                />
              ))
            ) : (
              <div className="border-border/60 bg-muted/10 text-muted-foreground rounded-xl border p-4 text-sm">
                {t('detail.noCertificates')}
              </div>
            )}
          </CardContent>
        </Card>
      </TabsContent>
      <TabsContent value="webhooks" className="space-y-3">
        <div className="text-muted-foreground text-sm">{t('webhooks.description')}</div>
        <IntegrationSyncSection
          client={client}
          domain="topology"
          title={t('webhooks.topologyTitle')}
          description={t('webhooks.topologyDescription')}
          form={topologyForm}
          currentSecretRef={client.topologySync?.signingSecretRef}
          allowedBaseUrls={webhookPolicy?.topologyAllowedWebhookBaseUrls}
          onChange={onTopologyFormChange}
          onSave={onSaveTopology}
          saving={topologySaving}
        />
        <IntegrationSyncSection
          client={client}
          domain="watchlist"
          title={t('webhooks.watchlistTitle')}
          description={t('webhooks.watchlistDescription')}
          form={watchlistForm}
          currentSecretRef={client.watchlistSync?.signingSecretRef}
          allowedBaseUrls={webhookPolicy?.watchlistAllowedWebhookBaseUrls}
          onChange={onWatchlistFormChange}
          onSave={onSaveWatchlist}
          saving={watchlistSaving}
        />
        <IntegrationSyncSection
          client={client}
          domain="forensics"
          title={t('webhooks.forensicsTitle')}
          description={t('webhooks.forensicsDescription')}
          form={forensicsForm}
          currentSecretRef={client.forensicsProcessor?.signingSecretRef}
          allowedBaseUrls={webhookPolicy?.forensicsAllowedProcessorBaseUrls}
          callbackEndpoint={
            webhookPolicy?.forensicsProcessorCallbackBaseUrl &&
            webhookPolicy?.forensicsCallbackRouteRef
              ? `${webhookPolicy.forensicsProcessorCallbackBaseUrl}${webhookPolicy.forensicsCallbackRouteRef}`
              : undefined
          }
          onChange={onForensicsFormChange}
          onSave={onSaveForensics}
          saving={forensicsSaving}
        />
        <div className="text-muted-foreground text-xs">{t('webhooks.signedPayloads')}</div>
      </TabsContent>
      <TabsContent value="delivery" className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle>{t('tabs.delivery')}</CardTitle>
            <CardDescription>{t('delivery.description')}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 md:grid-cols-3">
            <DeliveryStatus title={t('domains.topology')} sync={client.topologySync} />
            <DeliveryStatus title={t('domains.watchlist')} sync={client.watchlistSync} />
            <DeliveryStatus title={t('domains.forensics')} sync={client.forensicsProcessor} />
          </CardContent>
        </Card>
      </TabsContent>
      <TabsContent value="audit" className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle>{t('tabs.audit')}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 text-sm md:grid-cols-2">
            <InfoField
              label={t('fields.createdAt')}
              value={client.createdAt ?? t('common.unavailable')}
            />
            <InfoField
              label={t('fields.createdBy')}
              value={client.createdBy ?? t('common.unavailable')}
            />
            <InfoField
              label={t('fields.updatedAt')}
              value={client.updatedAt ?? t('common.unavailable')}
            />
            <InfoField
              label={t('fields.updatedBy')}
              value={client.updatedBy ?? t('common.unavailable')}
            />
          </CardContent>
        </Card>
      </TabsContent>
    </Tabs>
  );
}

function InfoField({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-muted-foreground text-xs">{label}</div>
      <div className="break-all text-sm">{value}</div>
    </div>
  );
}

function DeliveryStatus({
  title,
  sync,
}: {
  title: string;
  sync?: ServiceClientIntegrationSync | ServiceClientWatchlistSync | null;
}) {
  const t = useTranslations('settings.serviceClients');
  return (
    <div className="border-border/70 bg-muted/10 rounded-lg border p-4 text-sm">
      <div className="font-medium">{title}</div>
      <div className={cn('mt-2', sync?.enabled ? 'text-emerald-500' : 'text-muted-foreground')}>
        {sync?.enabled ? t('states.enabled') : t('states.disabled')}
      </div>
      <div className="text-muted-foreground mt-2 break-all text-xs">
        {t('delivery.lastDelivery', {
          value: sync?.lastDeliveredAt ?? t('delivery.noDeliveryRecorded'),
        })}
      </div>
      {sync?.lastError ? (
        <div className="text-destructive mt-2 text-xs">{sync.lastError}</div>
      ) : null}
    </div>
  );
}

function WebhookPolicyCard({
  policy,
  compact = false,
}: {
  policy: WebhookPolicyStatus | null;
  compact?: boolean;
}) {
  const t = useTranslations('settings.serviceClients');
  const renderStatus = (ready?: boolean) => (
    <Badge variant={ready ? 'outline' : 'destructive'}>
      {ready ? t('states.ready') : t('states.notConfigured')}
    </Badge>
  );

  const renderUrls = (urls: string[] | undefined) =>
    urls?.length ? (
      <div className="flex flex-wrap gap-2">
        {urls.map((url) => (
          <Badge key={url} variant="secondary" className="break-all rounded-full">
            {url}
          </Badge>
        ))}
      </div>
    ) : (
      // i18n-check-ignore -- technical operator status fallback.
      <span className="text-muted-foreground text-xs">{t('policy.noAllowedBase')}</span>
    );

  if (compact) {
    const allowedBases = Array.from(
      new Set([
        ...(policy?.integrationAllowedWebhookBaseUrls ?? []),
        ...(policy?.watchlistAllowedWebhookBaseUrls ?? []),
        ...(policy?.topologyAllowedWebhookBaseUrls ?? []),
        ...(policy?.forensicsAllowedProcessorBaseUrls ?? []),
      ]),
    );
    const healthy =
      Boolean(policy?.dispatcherAllowlistConfigured) &&
      Boolean(policy?.forensicsProcessorAllowlistConfigured);
    return (
      <Card className="border-border/70 bg-card/60">
        <CardContent className="grid gap-4 p-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,1fr)_auto]">
          <div className="flex items-center gap-3">
            <div className="border-border/70 bg-background/60 grid h-10 w-10 place-items-center rounded-lg border">
              <ShieldCheck
                className={cn('h-5 w-5', healthy ? 'text-emerald-500' : 'text-amber-500')}
              />
            </div>
            <div>
              <div className="text-sm font-semibold">{t('policy.title')}</div>
              <div className={cn('text-sm', healthy ? 'text-emerald-500' : 'text-amber-500')}>
                {healthy ? t('states.healthy') : t('states.needsConfiguration')}
              </div>
            </div>
          </div>
          <div className="space-y-1">
            <div className="text-muted-foreground text-xs">{t('policy.allowedBases')}</div>
            {renderUrls(allowedBases)}
          </div>
          <div className="space-y-1">
            <div className="text-muted-foreground text-xs">{t('policy.forensicsProcessor')}</div>
            <div
              className={cn(
                'text-sm',
                policy?.forensicsProcessorAllowlistConfigured
                  ? 'text-emerald-500'
                  : 'text-amber-500',
              )}
            >
              {policy?.forensicsProcessorAllowlistConfigured
                ? t('policy.allowlistConfigured')
                : t('states.notConfigured')}
            </div>
          </div>
          <Button type="button" variant="outline">
            <Settings className="mr-2 h-4 w-4" />
            {t('policy.managePolicy')}
          </Button>
        </CardContent>
      </Card>
    );
  }

  const renderTechnicalValue = (value: string | undefined) =>
    value ? (
      <Badge variant="secondary" className="break-all">
        {value}
      </Badge>
    ) : (
      // i18n-check-ignore -- technical operator status fallback.
      <span className="text-muted-foreground text-xs">Not rendered</span>
    );

  return (
    <Card className="border-border/70">
      <CardHeader>
        {/* i18n-check-ignore -- technical integration policy heading. */}
        <CardTitle>Webhook policy</CardTitle>
        <CardDescription>
          {/* i18n-check-ignore -- technical Settings copy for Helm-owned policy. */}
          Helm controls the safety allowlist. Service-client detail pages configure the exact
          watchlist or topology webhook URL inside that allowlist.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 lg:grid-cols-4">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            {/* i18n-check-ignore -- technical allowlist label. */}
            <div className="text-sm font-medium">Dispatcher allowlist</div>
            {renderStatus(policy?.dispatcherAllowlistConfigured)}
          </div>
          {renderUrls(policy?.integrationAllowedWebhookBaseUrls)}
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            {/* i18n-check-ignore -- technical allowlist label. */}
            <div className="text-sm font-medium">Watchlist allowlist</div>
            {renderStatus(policy?.watchlistAllowlistConfigured)}
          </div>
          {renderUrls(policy?.watchlistAllowedWebhookBaseUrls)}
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            {/* i18n-check-ignore -- technical allowlist label. */}
            <div className="text-sm font-medium">Topology allowlist</div>
            {renderStatus(policy?.topologyAllowlistConfigured)}
          </div>
          {renderUrls(policy?.topologyAllowedWebhookBaseUrls)}
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            {/* i18n-check-ignore -- technical forensics processor label. */}
            <div className="text-sm font-medium">Forensics processor</div>
            {renderStatus(policy?.forensicsProcessorConfigured)}
          </div>
          <div className="space-y-1">
            {/* i18n-check-ignore -- technical forensics processor status copy. */}
            <div className="text-muted-foreground text-xs">Processor allowlist</div>
            {renderUrls(policy?.forensicsAllowedProcessorBaseUrls)}
          </div>
          <div className="space-y-1">
            {/* i18n-check-ignore -- technical forensics processor status copy. */}
            <div className="text-muted-foreground text-xs">Processor endpoint</div>
            {renderTechnicalValue(policy?.forensicsProcessorBaseUrl)}
          </div>
          <div className="space-y-1">
            {/* i18n-check-ignore -- technical forensics callback status copy. */}
            <div className="text-muted-foreground text-xs">Callback endpoint</div>
            {renderTechnicalValue(
              policy?.forensicsProcessorCallbackBaseUrl && policy?.forensicsCallbackRouteRef
                ? `${policy.forensicsProcessorCallbackBaseUrl}${policy.forensicsCallbackRouteRef}`
                : undefined,
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function stateBadgeVariant(state: string | undefined) {
  switch (state) {
    case 'certificate_active':
      return 'default';
    case 'bootstrap_issued':
      return 'secondary';
    default:
      return 'outline';
  }
}

function toneClass(status?: string) {
  const normalized = (status ?? '').toLowerCase();
  if (normalized === 'active' || normalized === 'certificate_active') {
    return 'text-emerald-700 dark:text-emerald-300';
  }
  if (
    normalized.includes('block') ||
    normalized.includes('revoke') ||
    normalized.includes('expired')
  ) {
    return 'text-amber-700 dark:text-amber-300';
  }
  return 'text-muted-foreground';
}

function CertificateRow({ certificate }: { certificate: ServiceClientCertificate }) {
  return (
    <div className="border-border/60 bg-muted/10 rounded-xl border p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-sm font-semibold">
            {certificate.serialNumber ?? certificate.serial ?? 'Certificate'}
          </div>
          <div className="text-muted-foreground break-all text-xs">
            {certificate.fingerprint ?? 'No fingerprint returned'}
          </div>
        </div>
        <Badge variant={certificate.status === 'active' ? 'default' : 'outline'}>
          {formatOnboardingState(certificate.status)}
        </Badge>
      </div>
      <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
        <div>
          <span className="text-muted-foreground text-xs">Valid from</span>
          <div>{certificate.validFrom ?? 'Unavailable'}</div>
        </div>
        <div>
          <span className="text-muted-foreground text-xs">Valid until</span>
          <div>{certificate.validUntil ?? 'Unavailable'}</div>
        </div>
        <div>
          <span className="text-muted-foreground text-xs">Issuer</span>
          <div>{certificate.issuer ?? 'Unavailable'}</div>
        </div>
        <div>
          <span className="text-muted-foreground text-xs">Revoked at</span>
          <div>{certificate.revokedAt ?? 'Not revoked'}</div>
        </div>
      </div>
    </div>
  );
}

function ClientFormDialog({
  open,
  mode,
  form,
  onOpenChange,
  onChange,
  onSubmit,
  saving,
}: {
  open: boolean;
  mode: 'create' | 'edit';
  form: ServiceClientFormState;
  onOpenChange: (open: boolean) => void;
  onChange: (next: ServiceClientFormState) => void;
  onSubmit: () => Promise<void>;
  saving: boolean;
}) {
  const t = useTranslations('settings.serviceClients');
  const isEdit = mode === 'edit';
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="!flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden !duration-0 data-[state=closed]:!animate-none data-[state=open]:!animate-none sm:max-w-4xl">
        <DialogHeader className="shrink-0 pr-8">
          <DialogTitle>{isEdit ? 'Edit service-client' : 'Register service-client'}</DialogTitle>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
          <div className="grid gap-4 pb-1 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="clientId">Client ID</Label>
              <Input
                id="clientId"
                value={form.clientId}
                onChange={(event) => onChange({ ...form, clientId: event.target.value })}
                disabled={isEdit}
                placeholder="vendor-face-ai-prod"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="displayName">Display name</Label>
              <Input
                id="displayName"
                value={form.displayName}
                onChange={(event) => onChange({ ...form, displayName: event.target.value })}
                placeholder="Vendor Face AI Prod"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="vendor">Vendor</Label>
              <Input
                id="vendor"
                value={form.vendor}
                onChange={(event) => onChange({ ...form, vendor: event.target.value })}
                placeholder="Vendor name"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="owner">Owner</Label>
              <Input
                id="owner"
                value={form.owner}
                onChange={(event) => onChange({ ...form, owner: event.target.value })}
                placeholder="Security operations"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="contactEmail">Contact email</Label>
              <Input
                id="contactEmail"
                type="email"
                value={form.contactEmail}
                onChange={(event) => onChange({ ...form, contactEmail: event.target.value })}
                placeholder="ops@example.com"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="environment">Environment</Label>
              <Select
                value={form.environment}
                onValueChange={(value) => onChange({ ...form, environment: value })}
              >
                <SelectTrigger id="environment">
                  <SelectValue placeholder="Select environment" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="dev">dev</SelectItem>
                  <SelectItem value="staging">staging</SelectItem>
                  <SelectItem value="prod">prod</SelectItem>
                  <SelectItem value="other">other</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="tailnetAddress">{t('fields.tailnetAddress')}</Label>
              <Input
                id="tailnetAddress"
                value={form.tailnetAddress}
                onChange={(event) => onChange({ ...form, tailnetAddress: event.target.value })}
                placeholder="100.101.1.7"
              />
              <p className="text-muted-foreground text-xs">{t('fields.tailnetAddressHint')}</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="permissionModel">Runtime bundle</Label>
              <Select
                value={form.permissionModel}
                onValueChange={(value) => onChange({ ...form, permissionModel: value })}
              >
                <SelectTrigger id="permissionModel">
                  <SelectValue placeholder="Select runtime bundle" />
                </SelectTrigger>
                <SelectContent>
                  {SERVICE_CLIENT_PERMISSION_MODEL_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-muted-foreground text-xs">
                New clients default to scoped_runtime_bundle_v2. Legacy clients stay explicit until
                you migrate them.
              </p>
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="description">Purpose / description</Label>
              <Textarea
                id="description"
                value={form.description}
                onChange={(event) => onChange({ ...form, description: event.target.value })}
                placeholder="Watchlist sync, alerts ingest, forensics callbacks, or LNPR runtime."
                rows={3}
              />
            </div>
            <div className="space-y-3 sm:col-span-2">
              <div>
                <Label>Requested capabilities</Label>
                <p className="text-muted-foreground mt-1 text-xs">
                  Each checkbox grants a runtime capability. self_cert_rotation stays off unless you
                  explicitly opt in.
                </p>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {SERVICE_CLIENT_PURPOSE_OPTIONS.map((option) => (
                  <label
                    key={option.value}
                    className="border-border/60 bg-muted/10 flex items-start gap-3 rounded-xl border p-3 text-sm"
                  >
                    <input
                      type="checkbox"
                      className="mt-1 h-4 w-4"
                      checked={form.requestedPurposes.includes(option.value)}
                      onChange={(event) => {
                        const next = new Set(form.requestedPurposes);
                        if (event.target.checked) {
                          next.add(option.value);
                        } else {
                          next.delete(option.value);
                        }
                        onChange({ ...form, requestedPurposes: Array.from(next) });
                      }}
                    />
                    <span>
                      <span className="font-medium">{option.label}</span>
                      <span className="text-muted-foreground block text-xs">
                        {option.capability}
                      </span>
                      <span className="text-muted-foreground block text-xs">
                        {option.description}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="adminStatus">Admin status</Label>
              <Select
                value={form.adminStatus}
                onValueChange={(value) => onChange({ ...form, adminStatus: value })}
              >
                <SelectTrigger id="adminStatus">
                  <SelectValue placeholder="Select status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="active">Active</SelectItem>
                  <SelectItem value="bootstrap_blocked">Bootstrap blocked</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-3 sm:col-span-2">
              <div className="border-border/60 bg-muted/10 rounded-xl border p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="text-sm font-medium">Effective permission preview</div>
                    <div className="text-muted-foreground text-xs">
                      Scoped bundle shows the selected capabilities. Legacy bundle shows the broad
                      back-compat model.
                    </div>
                  </div>
                  <Badge variant={permissionModelVariant(form.permissionModel)}>
                    {formatPermissionModelLabel(form.permissionModel)}
                  </Badge>
                </div>
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <div>
                    <div className="text-muted-foreground text-xs">Capabilities enforced</div>
                    <div className="text-sm">
                      {isScopedBundle(form.permissionModel) ? 'Yes' : 'No, legacy bundle'}
                    </div>
                  </div>
                  <div>
                    <div className="text-muted-foreground text-xs">
                      Effective runtime permissions
                    </div>
                    {renderPills(
                      resolveFormEffectivePermissions(form),
                      'No permissions selected yet',
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
        <DialogFooter className="border-border/60 shrink-0 border-t pt-4">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" onClick={onSubmit} disabled={saving}>
            {saving ? 'Saving...' : isEdit ? 'Save changes' : 'Register client'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function BootstrapDialog({
  open,
  bundle,
  client,
  ttlMinutes,
  onTtlMinutesChange,
  onOpenChange,
  onIssue,
  issuing,
}: {
  open: boolean;
  bundle: BootstrapBundle | null;
  client: ServiceClientSummary | ServiceClientDetail | null;
  ttlMinutes: number;
  onTtlMinutesChange: (value: number) => void;
  onOpenChange: (open: boolean) => void;
  onIssue: () => Promise<void>;
  issuing: boolean;
}) {
  const downloadBundle = () => {
    if (!bundle || typeof window === 'undefined') return;
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = window.URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = buildBootstrapBundleFilename(bundle.clientId);
    anchor.click();
    window.URL.revokeObjectURL(url);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{bundle ? 'Bootstrap bundle' : 'Issue bootstrap token'}</DialogTitle>
        </DialogHeader>
        {!bundle ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-800 dark:text-amber-200">
              Share only with the external operator performing enrollment. The bundle contains a
              one-time bootstrap token.
            </div>
            <div className="border-border/60 bg-muted/10 rounded-xl border p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-sm font-medium">Effective permission preview</div>
                  <div className="text-muted-foreground text-xs">
                    This is the runtime surface that the bootstrap token will support.
                  </div>
                </div>
                {client ? (
                  <Badge variant={permissionModelVariant(client.permissionModel)}>
                    {formatPermissionModelLabel(client.permissionModel)}
                  </Badge>
                ) : null}
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div>
                  <div className="text-muted-foreground text-xs">Capabilities enforced</div>
                  <div className="text-sm">
                    {client
                      ? client.permissionModel === 'scoped_runtime_bundle_v2'
                        ? 'Yes'
                        : 'No, legacy bundle'
                      : 'No client selected'}
                  </div>
                </div>
                <div>
                  <div className="text-muted-foreground text-xs">Effective runtime permissions</div>
                  {renderPills(
                    client ? resolveServiceClientEffectiveRuntimePermissions(client) : [],
                    'No permissions returned',
                  )}
                </div>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="ttlMinutes">TTL minutes</Label>
              <Input
                id="ttlMinutes"
                type="number"
                min={1}
                max={120}
                value={ttlMinutes}
                onChange={(event) =>
                  onTtlMinutesChange(Number(event.target.value) || DEFAULT_BOOTSTRAP_TTL_MINUTES)
                }
              />
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-800 dark:text-emerald-200">
              Copy the token once and send it to the runtime operator. The bundle will not be shown
              again after this dialog closes.
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <Label>Bootstrap token</Label>
                <CopyButton text={bundle.bootstrapToken} label="Copy token" />
              </div>
              <pre className="border-border/60 bg-muted/20 max-h-28 overflow-auto whitespace-pre-wrap break-all rounded-lg border p-3 text-xs">
                {bundle.bootstrapToken}
              </pre>
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <Label>CA bundle</Label>
                <CopyButton text={bundle.caCertificatePem} label="Copy CA bundle" />
              </div>
              <pre className="border-border/60 bg-muted/20 max-h-28 overflow-auto whitespace-pre-wrap break-all rounded-lg border p-3 text-xs">
                {bundle.caCertificatePem}
              </pre>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="border-border/60 bg-muted/10 rounded-xl border p-3">
                <div className="text-muted-foreground text-xs">Bootstrap endpoint</div>
                <div className="break-all text-sm">{bundle.bootstrapEndpoint}</div>
              </div>
              <div className="border-border/60 bg-muted/10 rounded-xl border p-3">
                <div className="text-muted-foreground text-xs">Rotate endpoint</div>
                <div className="break-all text-sm">{bundle.rotateEndpoint}</div>
              </div>
              <div className="border-border/60 bg-muted/10 rounded-xl border p-3">
                <div className="text-muted-foreground text-xs">Fingerprint</div>
                <div className="break-all text-sm">{bundle.caCertificateFingerprint}</div>
              </div>
              <div className="border-border/60 bg-muted/10 rounded-xl border p-3">
                <div className="text-muted-foreground text-xs">Expires at</div>
                <div className="break-all text-sm">{bundle.expiresAt}</div>
              </div>
            </div>
          </div>
        )}
        <DialogFooter className="gap-2 sm:gap-2">
          {bundle ? (
            <>
              <Button type="button" variant="outline" onClick={downloadBundle}>
                Download bundle
              </Button>
              <Button type="button" onClick={() => onOpenChange(false)}>
                Close
              </Button>
            </>
          ) : (
            <>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="button" onClick={onIssue} disabled={issuing}>
                {issuing ? 'Issuing...' : 'Issue token'}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function IntegrationSyncSection({
  client,
  domain,
  title,
  description,
  form,
  currentSecretRef,
  allowedBaseUrls = [],
  callbackEndpoint,
  onChange,
  onSave,
  saving,
}: {
  client: ServiceClientDetail;
  domain: 'watchlist' | 'topology' | 'forensics';
  title: string;
  description: string;
  form: IntegrationSyncFormState;
  currentSecretRef?: string | null;
  allowedBaseUrls?: string[];
  callbackEndpoint?: string;
  onChange: (next: IntegrationSyncFormState) => void;
  onSave: () => Promise<void>;
  saving: boolean;
}) {
  const t = useTranslations('settings.serviceClients');
  const shouldShow =
    domain === 'watchlist'
      ? client.requestedPurposes.includes('watchlist_sync') || Boolean(client.watchlistSync)
      : domain === 'topology'
        ? client.requestedPurposes.includes('topology_sync') || Boolean(client.topologySync)
        : client.requestedPurposes.includes('forensics_callbacks') ||
          Boolean(client.forensicsProcessor);
  if (!shouldShow) return null;

  const fieldPrefix = `${domain}Sync`;
  const endpointLabel =
    domain === 'forensics' ? t('webhooks.processorEndpointUrl') : t('webhooks.exactWebhookUrl');
  const selectedBase = resolveAllowedBase(form.webhookUrl, allowedBaseUrls);
  const platformManagedSigning = domain === 'watchlist' || domain === 'topology';
  const subscribedEvents = form.subscribedEvents
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  const replayWindow = Number(form.replayWindowMinutes);
  const isSaveDisabled =
    form.enabled &&
    (!form.webhookUrl.trim() ||
      !subscribedEvents.length ||
      !Number.isFinite(replayWindow) ||
      replayWindow <= 0 ||
      (!platformManagedSigning &&
        !form.signingSecretRef.trim() &&
        (!currentSecretRef || form.clearSigningSecret)));

  const testDelivery = () => {
    toast({
      title: t('toasts.testDeliveryUnavailable'),
      description: t('toasts.testDeliveryUnavailableDescription'),
    });
  };

  return (
    <Card className="border-border/70">
      <CardContent className="grid gap-4 p-4 lg:grid-cols-[11rem_minmax(0,1fr)]">
        <div className="border-border/70 border-b pb-4 lg:border-b-0 lg:border-r lg:pb-0 lg:pr-4">
          <div className="text-primary text-sm font-semibold">{title}</div>
          <p className="text-muted-foreground mt-2 text-sm">{description}</p>
          <Badge
            variant={form.enabled && selectedBase ? 'outline' : 'secondary'}
            className={cn('mt-4', form.enabled && selectedBase ? 'text-emerald-500' : '')}
          >
            {form.enabled
              ? selectedBase
                ? t('states.configured')
                : t('states.invalidBase')
              : t('states.disabled')}
          </Badge>
        </div>
        <div className="grid gap-4 xl:grid-cols-[5rem_minmax(0,1.5fr)_10rem_minmax(0,1.15fr)]">
          <div className="space-y-2">
            <Label>{t('fields.enabled')}</Label>
            <Switch
              checked={form.enabled}
              onCheckedChange={(checked) => onChange({ ...form, enabled: checked })}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${fieldPrefix}WebhookUrl`}>{endpointLabel} *</Label>
            <Input
              id={`${fieldPrefix}WebhookUrl`}
              value={form.webhookUrl}
              onChange={(event) => onChange({ ...form, webhookUrl: event.target.value })}
              placeholder={
                domain === 'forensics'
                  ? 'https://your-platform.com/api/forensics/process'
                  : `https://your-platform.com/webhooks/${domain}`
              }
            />
            <p className="text-muted-foreground text-xs">{t('webhooks.allowedBaseHint')}</p>
          </div>
          <div className="space-y-2">
            <Label>{t('webhooks.allowedBase')}</Label>
            <Badge
              variant={selectedBase ? 'outline' : 'secondary'}
              className="max-w-full break-all"
            >
              {selectedBase ?? t('states.notSelected')}
            </Badge>
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${fieldPrefix}SubscribedEvents`}>
              {t('webhooks.subscribedEvents')} *
            </Label>
            <Input
              id={`${fieldPrefix}SubscribedEvents`}
              value={form.subscribedEvents}
              onChange={(event) => onChange({ ...form, subscribedEvents: event.target.value })}
              placeholder={defaultEventsForDomain(domain)}
            />
          </div>
          {platformManagedSigning ? (
            <div className="space-y-2 xl:col-start-2">
              <Label>{t('webhooks.currentSecret')}</Label>
              <div className="border-border/60 bg-muted/10 rounded-lg border p-2 text-sm">
                {t('webhooks.platformManagedSigning')}
              </div>
              <p className="text-muted-foreground text-xs">
                {currentSecretRef ? t('states.configured') : t('states.notReturned')}
              </p>
            </div>
          ) : (
            <div className="space-y-2 xl:col-start-2">
              <Label htmlFor={`${fieldPrefix}SigningSecretRef`}>
                {t('webhooks.signingSecretReference')} *
              </Label>
              <Input
                id={`${fieldPrefix}SigningSecretRef`}
                value={form.signingSecretRef}
                onChange={(event) => onChange({ ...form, signingSecretRef: event.target.value })}
                placeholder={t('webhooks.forensicsSigningSecretPlaceholder')}
              />
              <p className="text-muted-foreground text-xs">{t('webhooks.signingSecretHint')}</p>
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor={`${fieldPrefix}ReplayWindowMinutes`}>
              {t('webhooks.replayWindowMinutes')} *
            </Label>
            <Input
              id={`${fieldPrefix}ReplayWindowMinutes`}
              type="number"
              min={1}
              value={form.replayWindowMinutes}
              onChange={(event) => onChange({ ...form, replayWindowMinutes: event.target.value })}
            />
            <p className="text-muted-foreground text-xs">{t('webhooks.replayWindowHint')}</p>
          </div>
          {platformManagedSigning ? null : (
            <div className="space-y-2">
              <Label>{t('webhooks.currentSecret')}</Label>
              <div className="border-border/60 bg-muted/10 rounded-lg border p-2 text-sm">
                {currentSecretRef ?? t('states.notReturned')}
              </div>
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  className="h-4 w-4"
                  checked={form.clearSigningSecret}
                  onChange={(event) =>
                    onChange({ ...form, clearSigningSecret: event.target.checked })
                  }
                />
                {t('webhooks.clearExistingSecret')}
              </label>
            </div>
          )}
          {domain === 'forensics' ? (
            <div className="space-y-2 xl:col-span-2 xl:col-start-2">
              <Label>{t('webhooks.veyvizCallbackEndpoint')}</Label>
              <Input readOnly value={callbackEndpoint ?? t('states.notConfigured')} />
              <p className="text-muted-foreground text-xs">{t('webhooks.veyvizCallbackHint')}</p>
            </div>
          ) : null}
          <div className="flex items-end justify-end gap-2 xl:col-start-4">
            <Button type="button" variant="outline" onClick={testDelivery}>
              <Send className="mr-2 h-4 w-4" />
              {t('actions.testDelivery')}
            </Button>
            <Button type="button" onClick={onSave} disabled={saving || isSaveDisabled}>
              <Save className="mr-2 h-4 w-4" />
              {saving ? t('actions.saving') : t('actions.save')}
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function resolveAllowedBase(targetUrl: string, allowedBaseUrls: string[]) {
  const target = normalizeWebhookBaseCandidate(targetUrl);
  if (!target) return undefined;
  return allowedBaseUrls.find((base) => {
    const normalizedBase = normalizeWebhookBaseCandidate(base);
    return normalizedBase && (target === normalizedBase || target.startsWith(`${normalizedBase}/`));
  });
}

function normalizeWebhookBaseCandidate(value: string) {
  return value.trim().replace(/\/+$/, '');
}

function defaultEventsForDomain(domain: 'watchlist' | 'topology' | 'forensics') {
  if (domain === 'watchlist') return 'watchlist.person.upsert, watchlist.person.delete';
  if (domain === 'topology') {
    return 'topology.site.upsert, topology.zone.upsert, topology.camera.upsert';
  }
  return 'forensics.search.requested, forensics.job.cancelled';
}
