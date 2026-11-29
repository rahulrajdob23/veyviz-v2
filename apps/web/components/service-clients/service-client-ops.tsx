'use client';

import * as React from 'react';
import Link from 'next/link';
import type { Route } from 'next';
import { useSession } from 'next-auth/react';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import {
  ArrowLeft,
  ExternalLink,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Search,
  Settings,
  ShieldCheck,
} from 'lucide-react';
import { AccessDeniedState } from '@/components/access-denied-state';
import { CopyButton } from '@/components/CopyButton';
import { ServiceClientCsrExchange } from './service-client-csr-exchange';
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
import { downloadTextFile } from '@/lib/download-file';
import {
  AI_DELIVERY_FAMILIES,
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
  normalizeForensicsAiExecutionConfig,
  normalizeWatchlistSync,
  resolveIssueBootstrapDisabledReason,
  resolveServiceClientEffectiveRuntimePermissions,
  SERVICE_CLIENT_PURPOSE_OPTIONS,
  SERVICE_CLIENT_PERMISSION_MODEL_OPTIONS,
  type AiDeliveryFamily,
  type AiDeliverySettings,
  type AiDeliveryStatus,
  type BootstrapBundle,
  type ServiceClientCertificate,
  type ServiceClientDetail,
  type ServiceClientIntegrationSync,
  type ServiceClientSummary,
  type ServiceClientWatchlistSync,
  type ServiceClientForensicsAiExecutionConfig,
  type WebhookPolicyStatus,
} from '@/lib/service-clients';
import { OpsConsoleRequestError, requestJson } from '@/lib/ops-console-request';
import { cn } from '@/lib/utils';
import {
  canSaveTopologyScope,
  readTopologyScope,
  topologyTransportUpdate,
  type ScopeConnector,
  type ScopeCameraMapping,
  type TopologyScopeSelection,
  type TopologyScopeSnapshot,
  type TopologySyncTransport,
} from './topology-scope';

const DEFAULT_BOOTSTRAP_TTL_MINUTES = 10;
const PLATFORM_DISPATCHER_SIGNING_SECRET_REF = 'env:DISPATCHER_SIGNING_SECRET';

type ServiceClientFormState = {
  clientId: string;
  displayName: string;
  description: string;
  vendor: string;
  owner: string;
  contactEmail: string;
  environment: string;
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

type SaveWebhook = (enabled?: boolean) => Promise<void>;

type ForensicsAiExecutionConfigFormState = {
  state: 'active' | 'disabled';
  mode: '' | 'live' | 'mock';
  recipeRef: string;
  providerRef: string;
  modelRef: string;
};

function emptyForensicsAiExecutionConfigForm(): ForensicsAiExecutionConfigFormState {
  return { state: 'active', mode: '', recipeRef: '', providerRef: '', modelRef: '' };
}

function forensicsAiExecutionConfigFormFrom(
  config: ServiceClientForensicsAiExecutionConfig | null,
): ForensicsAiExecutionConfigFormState {
  if (!config) return emptyForensicsAiExecutionConfigForm();
  return {
    state: config.state === 'revoked' ? 'disabled' : config.state,
    mode: config.mode,
    recipeRef: config.recipeRef,
    providerRef: config.providerRef,
    modelRef: config.modelRef,
  };
}

function emptyForm(): ServiceClientFormState {
  return {
    clientId: '',
    displayName: '',
    description: '',
    vendor: '',
    owner: '',
    contactEmail: '',
    environment: 'prod',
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

function buildCapabilityLabels(
  client: {
    requestedPurposes: string[];
    requestedCapabilities?: string[];
  },
  translate: (key: string) => string,
) {
  return client.requestedPurposes.map((purpose, index) => {
    const capability = client.requestedCapabilities?.[index] ?? formatPurposeCapability(purpose);
    return `${formatPurposeLabel(purpose, translate)} (${capability})`;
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

/**
 * The shared ops fetch helper falls back to `Request failed (503)` when a service answers with no
 * wording of its own. A bare status code tells an operator nothing, so those two shapes are said in
 * plain words instead; anything else is the upstream's own sentence, which is worth keeping
 * verbatim on this integrator surface because it names the actual refusal.
 */
function describeRequestFailure(cause: unknown, copy: { generic: string; signedOut: string }) {
  const raw = cause instanceof Error ? cause.message.trim() : '';
  const bareStatus = /^Request failed \((\d{3})\)$/.exec(raw);
  if (bareStatus) {
    return bareStatus[1] === '401' || bareStatus[1] === '403' ? copy.signedOut : copy.generic;
  }
  return raw || copy.generic;
}

function forensicsAiFailureKey(cause: unknown) {
  const error = cause as { code?: unknown; status?: unknown; message?: unknown } | null;
  const code = typeof error?.code === 'string' ? error.code.toUpperCase() : '';
  const message = typeof error?.message === 'string' ? error.message.toLowerCase() : '';
  if (
    code === 'FORBIDDEN' ||
    code === 'INSUFFICIENT_PERMISSION' ||
    code === 'IAM_PERMISSION_DENIED' ||
    error?.status === 401 ||
    error?.status === 403 ||
    /insufficient permission|forbidden resource/.test(message)
  )
    return 'permissionDenied';
  if (
    code === 'FORENSICS_AI_CONFIG_INVALID' ||
    error?.status === 400 ||
    /synthetic references are allowed only in mock mode|invalid forensics ai configuration/.test(
      message,
    )
  )
    return 'invalidConfiguration';
  if (
    code === 'FORENSICS_AI_CONFIG_NOT_FOUND' ||
    error?.status === 404 ||
    /forensics ai configuration not found|service client not found/.test(message)
  )
    return 'configurationNotFound';
  if (
    code === 'FORENSICS_AI_CONFIG_CONFLICT' ||
    code === 'FORENSICS_TENANT_FENCED' ||
    error?.status === 409 ||
    /permanently fenced|revision limit reached|pinned forensics ai configuration/.test(message)
  )
    return 'configurationConflict';
  if (
    error?.status === 503 ||
    /active forensics ai execution configuration is required/.test(message)
  ) {
    return 'serviceUnavailable';
  }
  if (cause instanceof OpsConsoleRequestError && (cause.status === 401 || cause.status === 403)) {
    return 'permissionDenied';
  }
  return 'generic';
}

/** Renders a stored instant as a readable date and time, never as the raw stored value. */
function formatMoment(
  format: ReturnType<typeof useFormatter>,
  value: string | null | undefined,
  fallback: string,
) {
  if (!value) return fallback;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return format.dateTime(parsed, { dateStyle: 'medium', timeStyle: 'short' });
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
  const [topologyTransport, setTopologyTransport] = React.useState<TopologySyncTransport | null>(null);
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
  const [forensicsAiSaving, setForensicsAiSaving] = React.useState(false);
  const [forensicsAiRevoking, setForensicsAiRevoking] = React.useState(false);
  const [forensicsAiRevokeOpen, setForensicsAiRevokeOpen] = React.useState(false);
  const [forensicsAiFormError, setForensicsAiFormError] = React.useState<string | null>(null);
  const [watchlistForm, setWatchlistForm] = React.useState<IntegrationSyncFormState>(
    syncFormFromConfig(null),
  );
  const [topologyForm, setTopologyForm] = React.useState<IntegrationSyncFormState>(
    syncFormFromConfig(null),
  );
  const [forensicsForm, setForensicsForm] = React.useState<IntegrationSyncFormState>(
    syncFormFromConfig(null),
  );
  const [forensicsAiConfig, setForensicsAiConfig] =
    React.useState<ServiceClientForensicsAiExecutionConfig | null>(null);
  const [forensicsAiForm, setForensicsAiForm] = React.useState<ForensicsAiExecutionConfigFormState>(
    emptyForensicsAiExecutionConfigForm(),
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

  const load = React.useCallback(
    async (options: { quiet?: boolean; savedWebhook?: AiDeliveryFamily } = {}) => {
      const showLoadingState = !options.quiet;
      if (showLoadingState) setLoading(true);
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
            forensicsAiPayload,
          ] = await Promise.all([
            requestJson<unknown>('/web-api/integrations/webhook-policy'),
            requestJson<unknown>(`/web-api/service-clients/${clientId}`),
            requestJson<unknown>(`/web-api/service-clients/${clientId}/certificates`),
            requestJson<unknown>(`/web-api/service-clients/${clientId}/watchlist-sync`),
            requestJson<unknown>(`/web-api/service-clients/${clientId}/topology-sync`),
            requestJson<unknown>(`/web-api/service-clients/${clientId}/forensics-processor`),
            requestJson<unknown>(`/web-api/service-clients/${clientId}/forensics-ai-config`),
          ]);
          const normalizedDetail = normalizeServiceClientDetail(detailPayload);
          if (!normalizedDetail) {
            throw new Error(t('errors.detailEmpty'));
          }
          setTopologyTransport(normalizedDetail.requestedPurposes.includes('topology_sync')
            ? readTopologyScope(detailPayload).transport : null);
          setWebhookPolicy(normalizeWebhookPolicy(policyPayload));
          normalizedDetail.certificates = normalizeServiceClientCertificates(certificatesPayload);
          normalizedDetail.watchlistSync = normalizeWatchlistSync(watchlistPayload);
          normalizedDetail.topologySync = normalizeIntegrationSync(topologyPayload);
          normalizedDetail.forensicsProcessor = normalizeIntegrationSync(forensicsPayload);
          const executionConfig = normalizeForensicsAiExecutionConfig(forensicsAiPayload);
          setDetail(normalizedDetail);
          if (!options.savedWebhook || options.savedWebhook === 'watchlist')
            setWatchlistForm(syncFormFromConfig(normalizedDetail.watchlistSync));
          if (!options.savedWebhook || options.savedWebhook === 'topology')
            setTopologyForm(syncFormFromConfig(normalizedDetail.topologySync));
          if (!options.savedWebhook || options.savedWebhook === 'forensics')
            setForensicsForm(syncFormFromConfig(normalizedDetail.forensicsProcessor));
          setForensicsAiConfig(executionConfig);
          setForensicsAiForm(forensicsAiExecutionConfigFormFrom(executionConfig));
        } else {
          const [policyPayload, payload] = await Promise.all([
            requestJson<unknown>('/web-api/integrations/webhook-policy'),
            requestJson<unknown>('/web-api/service-clients'),
          ]);
          setWebhookPolicy(normalizeWebhookPolicy(policyPayload));
          setServiceClients(normalizeServiceClientCollection(payload));
        }
      } catch (loadError) {
        setError(
          describeRequestFailure(loadError, {
            generic: t('errors.loadFailed'),
            signedOut: t('errors.signedOut'),
          }),
        );
      } finally {
        if (showLoadingState) setLoading(false);
      }
    },
    [clientId, isDetail, t],
  );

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
          {t('access.checking')}
        </div>
      </div>
    );
  }

  if (status !== 'authenticated') {
    return (
      <AccessDeniedState
        title={t('access.signInTitle')}
        message={t('access.signInMessage')}
        actionLabel={t('access.signInAction')}
        actionHref="/login"
      />
    );
  }

  if (!canManage) {
    return (
      <AccessDeniedState
        title={t('access.deniedTitle')}
        message={t('access.deniedMessage')}
        actionLabel={t('access.deniedAction')}
        actionHref="/"
      />
    );
  }

  if (loading) {
    return (
      <div className="grid min-h-[40vh] place-items-center">
        <div className="text-muted-foreground flex items-center gap-3 text-sm">
          <Loader2 className="h-4 w-4 animate-spin" />
          {t('access.loading')}
        </div>
      </div>
    );
  }

  const currentClient = detail;
  const failureCopy = { generic: t('errors.generic'), signedOut: t('errors.signedOut') };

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
        title: editorMode === 'edit' ? t('toasts.updated') : t('toasts.registered'),
      });
      setEditorOpen(false);
      await load();
    } catch (submitError) {
      toast({
        title: t('toasts.saveFailed'),
        description: describeRequestFailure(submitError, failureCopy),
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
        throw new Error(t('errors.bundleMissing'));
      }
      setBootstrapResult(bundle);
      toast({
        title: t('toasts.bootstrapIssued'),
        description: t('toasts.bootstrapIssuedDescription'),
      });
    } catch (issueError) {
      toast({
        title: t('toasts.bootstrapFailed'),
        description: describeRequestFailure(issueError, failureCopy),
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
      toast({ title: t('toasts.certificateRevoked') });
      await load();
    } catch (revokeError) {
      toast({
        title: t('toasts.certificateRevokeFailed'),
        description: describeRequestFailure(revokeError, failureCopy),
        variant: 'destructive',
      });
    }
  };

  const saveWatchlistSync: SaveWebhook = async (enabled = watchlistForm.enabled) => {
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
          enabled,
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
      toast({ title: t('toasts.watchlistSaved') });
      await load({ quiet: true, savedWebhook: 'watchlist' });
    } catch (saveError) {
      toast({
        title: t('toasts.watchlistSaveFailed'),
        description: describeRequestFailure(saveError, failureCopy),
        variant: 'destructive',
      });
    } finally {
      setWatchlistSaving(false);
    }
  };

  const saveTopologySync: SaveWebhook = async (enabled = topologyTransport === 'webhook' && topologyForm.enabled) => {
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
          enabled,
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
      toast({ title: t('toasts.topologySaved') });
      await load({ quiet: true, savedWebhook: 'topology' });
    } catch (saveError) {
      toast({
        title: t('toasts.topologySaveFailed'),
        description: describeRequestFailure(saveError, failureCopy),
        variant: 'destructive',
      });
    } finally {
      setTopologySaving(false);
    }
  };

  const saveForensicsProcessor: SaveWebhook = async (enabled = forensicsForm.enabled) => {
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
          enabled,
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
      await load({ quiet: true, savedWebhook: 'forensics' });
    } catch (saveError) {
      toast({
        title: t('toasts.forensicsSaveFailed'),
        description: describeRequestFailure(saveError, failureCopy),
        variant: 'destructive',
      });
    } finally {
      setForensicsSaving(false);
    }
  };

  const saveAiDelivery = async (settings: AiDeliverySettings, expectedVersion: number) => {
    if (!currentClient || currentClient.aiDeliveryVersion !== expectedVersion) return false;
    try {
      const payload = await requestJson<unknown>(`/web-api/service-clients/${encodeURIComponent(currentClient.clientId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ aiDelivery: { ...settings, expectedVersion } }),
      });
      const saved = normalizeServiceClientDetail(payload);
      if (saved?.clientId !== currentClient.clientId || !saved.aiDelivery ||
          saved.aiDeliveryVersion === null || saved.aiDeliveryVersion <= expectedVersion ||
          saved.aiDelivery.mode !== settings.mode ||
          AI_DELIVERY_FAMILIES.some((family) => saved.aiDelivery?.enabled[family] !== settings.enabled[family])) {
        throw new Error(t('deliverySettings.saveUnconfirmed'));
      }
      setDetail((current) => current?.clientId === saved.clientId ? {
        ...current,
        aiDelivery: saved.aiDelivery,
        aiDeliveryVersion: saved.aiDeliveryVersion,
        aiDeliveryStatus: saved.aiDeliveryStatus,
        updatedAt: saved.updatedAt,
      } : current);
      await load({ quiet: true });
      toast({ title: t('deliverySettings.saved') });
      return true;
    } catch (error) {
      const stale = error instanceof OpsConsoleRequestError && error.status === 409;
      if (stale) await load({ quiet: true });
      toast({
        title: t('deliverySettings.saveFailed'),
        description: stale ? t('deliverySettings.conflict') : describeRequestFailure(error, failureCopy),
        variant: 'destructive',
      });
      return false;
    }
  };

  const saveForensicsAiConfig = async () => {
    if (!currentClient) return;
    const body = {
      state: forensicsAiForm.state,
      mode: forensicsAiForm.mode,
      recipeRef: forensicsAiForm.recipeRef.trim(),
      providerRef: forensicsAiForm.providerRef.trim(),
      modelRef: forensicsAiForm.modelRef.trim(),
    };
    if (!body.mode || !body.recipeRef || !body.providerRef || !body.modelRef) {
      setForensicsAiFormError(t('forensicsAi.validationRequired'));
      return;
    }
    setForensicsAiFormError(null);
    setForensicsAiSaving(true);
    try {
      await requestJson(`/web-api/service-clients/${currentClient.clientId}/forensics-ai-config`, {
        method: 'PUT',
        body: JSON.stringify(body),
        headers: { 'Content-Type': 'application/json' },
      });
      toast({ title: t('toasts.forensicsAiSaved') });
      await load({ quiet: true });
    } catch (saveError) {
      toast({
        title: t('toasts.forensicsAiSaveFailed'),
        description: t(`forensicsAi.errors.${forensicsAiFailureKey(saveError)}`),
        variant: 'destructive',
      });
    } finally {
      setForensicsAiSaving(false);
    }
  };

  const revokeForensicsAiConfig = async () => {
    if (!currentClient) return;
    setForensicsAiRevoking(true);
    try {
      await requestJson(
        `/web-api/service-clients/${currentClient.clientId}/forensics-ai-config/revoke`,
        { method: 'POST' },
      );
      setForensicsAiRevokeOpen(false);
      toast({ title: t('toasts.forensicsAiRevoked') });
      await load({ quiet: true });
    } catch (revokeError) {
      toast({
        title: t('toasts.forensicsAiRevokeFailed'),
        description: t(`forensicsAi.errors.${forensicsAiFailureKey(revokeError)}`),
        variant: 'destructive',
      });
    } finally {
      setForensicsAiRevoking(false);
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
              {formatOnboardingState(currentClient.onboardingState, (key) => t(key as never))}
            </Badge>
            <Badge variant="outline">
              {formatAdminStatus(currentClient.adminStatus, (key) => t(key as never))}
            </Badge>
            <Badge variant={permissionModelVariant(currentClient.permissionModel)}>
              {formatPermissionModelLabel(currentClient.permissionModel, (key) => t(key as never))}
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
        <>
          {currentClient.requestedPurposes.includes('topology_sync') ? (
            <TopologyScopePanel client={currentClient} onTransportLoaded={setTopologyTransport}
              onSaved={() => { void load({ quiet: true }); }} />
          ) : null}
          <ServiceClientDetailTabs
            key={currentClient.clientId}
            client={currentClient}
            watchlistForm={watchlistForm}
            topologyForm={topologyForm}
            topologyTransport={topologyTransport}
            forensicsForm={forensicsForm}
            watchlistSaving={watchlistSaving}
            topologySaving={topologySaving}
            forensicsSaving={forensicsSaving}
            forensicsAiConfig={forensicsAiConfig}
            forensicsAiForm={forensicsAiForm}
            forensicsAiSaving={forensicsAiSaving}
            forensicsAiRevoking={forensicsAiRevoking}
            forensicsAiRevokeOpen={forensicsAiRevokeOpen}
            forensicsAiFormError={forensicsAiFormError}
            webhookPolicy={webhookPolicy}
            onWatchlistFormChange={setWatchlistForm}
            onTopologyFormChange={setTopologyForm}
            onForensicsFormChange={setForensicsForm}
            onSaveWatchlist={saveWatchlistSync}
            onSaveTopology={saveTopologySync}
            onSaveForensics={saveForensicsProcessor}
            onSaveAiDelivery={saveAiDelivery}
            onForensicsAiFormChange={(next) => {
              setForensicsAiForm(next);
              setForensicsAiFormError(null);
            }}
            onSaveForensicsAi={saveForensicsAiConfig}
            onForensicsAiRevokeOpenChange={setForensicsAiRevokeOpen}
            onRevokeForensicsAi={revokeForensicsAiConfig}
            onEdit={openEditDialog}
            onIssueBootstrap={openBootstrapDialog}
            onRevokeActiveCertificate={revokeActiveCertificate}
          />
        </>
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
  const format = useFormatter();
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
                        {formatOnboardingState(client.onboardingState, (key) => t(key as never))}
                      </Badge>
                      <Badge variant="outline">
                        {formatAdminStatus(client.adminStatus, (key) => t(key as never))}
                      </Badge>
                    </div>
                  </td>
                  <td className="px-4 py-4 align-top">
                    {renderPills(
                      buildCapabilityLabels(client, (key) => t(key as never)).slice(0, 3),
                      t('common.none'),
                    )}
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
                        ? formatOnboardingState(client.certificateSummary.status, (key) =>
                            t(key as never),
                          )
                        : t('table.noCertificate')}
                    </div>
                    <div className="text-muted-foreground text-xs">
                      {client.certificateSummary?.validUntil
                        ? t('table.expires', {
                            date: formatMoment(
                              format,
                              client.certificateSummary.validUntil,
                              t('common.unavailable'),
                            ),
                          })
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
                    <div>{formatMoment(format, client.updatedAt, t('common.unavailable'))}</div>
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
  topologyTransport,
  forensicsForm,
  watchlistSaving,
  topologySaving,
  forensicsSaving,
  forensicsAiConfig,
  forensicsAiForm,
  forensicsAiSaving,
  forensicsAiRevoking,
  forensicsAiRevokeOpen,
  forensicsAiFormError,
  webhookPolicy,
  onWatchlistFormChange,
  onTopologyFormChange,
  onForensicsFormChange,
  onSaveWatchlist,
  onSaveTopology,
  onSaveForensics,
  onSaveAiDelivery,
  onForensicsAiFormChange,
  onSaveForensicsAi,
  onForensicsAiRevokeOpenChange,
  onRevokeForensicsAi,
  onEdit,
  onIssueBootstrap,
  onRevokeActiveCertificate,
}: {
  client: ServiceClientDetail;
  watchlistForm: IntegrationSyncFormState;
  topologyForm: IntegrationSyncFormState;
  topologyTransport: TopologySyncTransport | null;
  forensicsForm: IntegrationSyncFormState;
  watchlistSaving: boolean;
  topologySaving: boolean;
  forensicsSaving: boolean;
  forensicsAiConfig: ServiceClientForensicsAiExecutionConfig | null;
  forensicsAiForm: ForensicsAiExecutionConfigFormState;
  forensicsAiSaving: boolean;
  forensicsAiRevoking: boolean;
  forensicsAiRevokeOpen: boolean;
  forensicsAiFormError: string | null;
  webhookPolicy: WebhookPolicyStatus | null;
  onWatchlistFormChange: (next: IntegrationSyncFormState) => void;
  onTopologyFormChange: (next: IntegrationSyncFormState) => void;
  onForensicsFormChange: (next: IntegrationSyncFormState) => void;
  onSaveWatchlist: SaveWebhook;
  onSaveTopology: SaveWebhook;
  onSaveForensics: SaveWebhook;
  onSaveAiDelivery: (settings: AiDeliverySettings, expectedVersion: number) => Promise<boolean>;
  onForensicsAiFormChange: (next: ForensicsAiExecutionConfigFormState) => void;
  onSaveForensicsAi: () => Promise<void>;
  onForensicsAiRevokeOpenChange: (open: boolean) => void;
  onRevokeForensicsAi: () => Promise<void>;
  onEdit: (client: ServiceClientDetail) => void;
  onIssueBootstrap: (client: ServiceClientDetail) => void;
  onRevokeActiveCertificate: (client: ServiceClientDetail) => void;
}) {
  const t = useTranslations('settings.serviceClients');
  const format = useFormatter();
  const locale = useLocale();
  const selectDirection = locale === 'ar' ? 'rtl' : 'ltr';
  const [deliveryDraft, setDeliveryDraft] = React.useState<{
    settings: AiDeliverySettings;
    expectedVersion: number | null;
  } | null>(null);
  const [deliverySaving, setDeliverySaving] = React.useState(false);
  const delivery = deliveryDraft?.settings ?? client.aiDelivery;
  const webhookForms = {
    topology: { saved: client.topologySync, form: topologyForm, onChange: onTopologyFormChange,
      onSave: onSaveTopology, saving: topologySaving, allowedBaseUrls: webhookPolicy?.topologyAllowedWebhookBaseUrls },
    watchlist: { saved: client.watchlistSync, form: watchlistForm, onChange: onWatchlistFormChange,
      onSave: onSaveWatchlist, saving: watchlistSaving, allowedBaseUrls: webhookPolicy?.watchlistAllowedWebhookBaseUrls },
    forensics: { saved: client.forensicsProcessor, form: forensicsForm, onChange: onForensicsFormChange,
      onSave: onSaveForensics, saving: forensicsSaving, allowedBaseUrls: webhookPolicy?.forensicsAllowedProcessorBaseUrls },
  };
  const webhookEnabled = (family: AiDeliveryFamily) => client.aiDelivery
    ? client.aiDelivery.mode === 'webhook' && client.aiDelivery.enabled[family]
    : webhookForms[family].saved?.enabled === true && (family !== 'topology' || topologyTransport === 'webhook');
  const updateDelivery = (settings: AiDeliverySettings) => setDeliveryDraft({
    settings,
    expectedVersion: deliveryDraft ? deliveryDraft.expectedVersion : client.aiDeliveryVersion,
  });
  const missingDestinations = delivery?.mode === 'webhook'
    ? AI_DELIVERY_FAMILIES.filter((family) => {
      if (!delivery.enabled[family]) return false;
      const { saved, form } = webhookForms[family];
      const savedForm = syncFormFromConfig(saved);
      return !saved?.webhookUrl || !saved.signingSecretRef ||
        form.webhookUrl.trim() !== savedForm.webhookUrl || form.signingSecretRef.trim() !== '' ||
        form.clearSigningSecret || form.subscribedEvents !== savedForm.subscribedEvents ||
        form.replayWindowMinutes !== savedForm.replayWindowMinutes;
    })
    : [];
  const staleDelivery = deliveryDraft !== null && deliveryDraft.expectedVersion !== client.aiDeliveryVersion;
  const webhookSaving = topologySaving || watchlistSaving || forensicsSaving;
  const saveDelivery = async () => {
    if (!deliveryDraft || deliveryDraft.expectedVersion === null || staleDelivery || missingDestinations.length) return;
    setDeliverySaving(true);
    try {
      if (await onSaveAiDelivery(deliveryDraft.settings, deliveryDraft.expectedVersion)) setDeliveryDraft(null);
    } finally {
      setDeliverySaving(false);
    }
  };
  return (
    <Tabs defaultValue="overview" className="space-y-4">
      <TabsList className="bg-card/60 h-auto w-full justify-start gap-2 overflow-x-auto p-1">
        <TabsTrigger value="overview">{t('tabs.overview')}</TabsTrigger>
        <TabsTrigger value="credentials">{t('tabs.credentials')}</TabsTrigger>
        <TabsTrigger value="webhooks">{t(client.aiDelivery ? 'deliverySettings.title' : 'tabs.webhooks')}</TabsTrigger>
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
                label={t('fields.adminStatus')}
                value={formatAdminStatus(client.adminStatus, (key) => t(key as never))}
              />
            </div>
            <div className="space-y-2">
              <div className="text-muted-foreground text-xs">
                {t('detail.requestedCapabilities')}
              </div>
              {renderPills(
                buildCapabilityLabels(client, (key) => t(key as never)),
                t('detail.noRequestedCapabilities'),
              )}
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
              value={formatOnboardingState(client.onboardingState, (key) => t(key as never))}
            />
            <InfoField
              label={t('fields.lastBootstrapIssued')}
              value={formatMoment(format, client.lastBootstrapIssuedAt, t('states.notIssuedYet'))}
            />
            <InfoField
              label={t('fields.permissionModel')}
              value={formatPermissionModelLabel(client.permissionModel, (key) => t(key as never))}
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
        <Card>
          <CardHeader>
            <CardTitle>{t('deliverySettings.title')}</CardTitle>
            <CardDescription>{t('deliverySettings.activeMode', {
              mode: t(`deliverySettings.mode.${client.aiDelivery?.mode ?? 'legacy'}`),
            })}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="max-w-xs space-y-2">
              <Label htmlFor="aiDeliveryMode">{t('deliverySettings.modeLabel')}</Label>
              <Select value={delivery?.mode ?? 'legacy'} disabled={deliverySaving || webhookSaving || client.aiDeliveryVersion === null}
                onValueChange={(mode) => {
                  if (mode === 'legacy') setDeliveryDraft(null);
                  if (mode === 'mqtt' || mode === 'webhook') updateDelivery({
                    mode,
                    enabled: delivery?.enabled ?? { topology: false, watchlist: false, forensics: false },
                  });
                }}>
                <SelectTrigger id="aiDeliveryMode"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {!client.aiDelivery ? <SelectItem value="legacy">{t('deliverySettings.mode.legacy')}</SelectItem> : null}
                  <SelectItem value="mqtt">{t('deliverySettings.mode.mqtt')}</SelectItem>
                  <SelectItem value="webhook">{t('deliverySettings.mode.webhook')}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {client.aiDeliveryVersion === null ? (
              <p role="status" className="text-muted-foreground text-sm">{t('deliverySettings.versionUnavailable')}</p>
            ) : null}
            {delivery ? (
              <div className="grid gap-3 sm:grid-cols-3">
                {AI_DELIVERY_FAMILIES.map((family) => (
                  <div key={family} className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Switch id={`aiDelivery-${family}`} checked={delivery.enabled[family]} disabled={deliverySaving || webhookSaving}
                        onCheckedChange={(checked) => updateDelivery({ ...delivery, enabled: { ...delivery.enabled, [family]: checked } })} />
                      <Label htmlFor={`aiDelivery-${family}`}>{t(`domains.${family}`)}</Label>
                    </div>
                    {missingDestinations.includes(family) ? <p className="text-muted-foreground text-xs">{t('deliverySettings.destinationRequired')}</p> : null}
                    {delivery.enabled[family] && client.aiDelivery?.mode === delivery.mode && client.aiDeliveryStatus[family]?.state === 'blocked' ? (
                      <p className="text-muted-foreground text-xs">{client.aiDeliveryStatus[family]?.reason || t('delivery.stages.blocked')}</p>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}
            {staleDelivery ? <p role="alert" className="text-destructive text-sm">{t('deliverySettings.conflict')}</p> : null}
            {deliveryDraft ? (
              <div className="flex flex-wrap gap-2">
                <Button type="button" onClick={() => void saveDelivery()}
                  disabled={deliverySaving || webhookSaving || staleDelivery || deliveryDraft.expectedVersion === null || missingDestinations.length > 0}>
                  {t(deliverySaving ? 'actions.saving' : 'deliverySettings.save')}
                </Button>
                <Button type="button" variant="outline" disabled={deliverySaving} onClick={() => setDeliveryDraft(null)}>{t('actions.cancel')}</Button>
              </div>
            ) : null}
          </CardContent>
        </Card>
        {delivery?.mode !== 'mqtt' ? (
          <>
            <div className="text-muted-foreground text-sm">{t('webhooks.description')}</div>
            {AI_DELIVERY_FAMILIES.map((family) => {
              const { saved, form, onChange, onSave, saving, allowedBaseUrls } = webhookForms[family];
              const enabled = delivery ? webhookEnabled(family) : undefined;
              const draft = Boolean(delivery && !enabled);
              return (
                <IntegrationSyncSection
                  key={family}
                  client={client}
                  domain={family}
                  topologyTransport={topologyTransport}
                  title={t(`webhooks.${family}Title`)}
                  description={t(`webhooks.${family}Description`)}
                  form={form}
                  currentSecretRef={saved?.signingSecretRef}
                  allowedBaseUrls={allowedBaseUrls}
                  callbackEndpoint={family === 'forensics' && webhookPolicy?.forensicsProcessorCallbackBaseUrl && webhookPolicy.forensicsCallbackRouteRef
                    ? `${webhookPolicy.forensicsProcessorCallbackBaseUrl}${webhookPolicy.forensicsCallbackRouteRef}` : undefined}
                  onChange={onChange}
                  onSave={() => onSave(enabled)}
                  saving={saving || deliverySaving}
                  managed={Boolean(delivery)}
                  managedEnabled={enabled}
                  draft={draft}
                />
              );
            })}
          </>
        ) : null}
        <Card>
          <CardHeader>
            <CardTitle>{t('forensicsAi.title')}</CardTitle>
            <CardDescription>{t('forensicsAi.description')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div
              className="border-border/60 bg-muted/10 rounded-lg border p-3 text-sm"
              role="status"
              aria-live="polite"
              data-testid="forensics-ai-config-status"
            >
              {forensicsAiConfig ? (
                <>
                  <span className="font-medium">
                    {forensicsAiConfig.state === 'active'
                      ? t('forensicsAi.states.active')
                      : forensicsAiConfig.state === 'disabled'
                        ? t('forensicsAi.states.disabled')
                        : t('forensicsAi.states.revoked')}
                  </span>
                  <span className="text-muted-foreground">
                    {' '}
                    · {t('forensicsAi.revision', { revision: forensicsAiConfig.revision })}
                  </span>
                  <div className="text-muted-foreground mt-1">
                    {forensicsAiConfig.liveReady
                      ? t('forensicsAi.liveReady')
                      : forensicsAiConfig.mode === 'mock'
                        ? t('forensicsAi.mockOnly')
                        : t('forensicsAi.liveUnavailable')}
                  </div>
                </>
              ) : (
                <span className="text-muted-foreground">{t('forensicsAi.notConfigured')}</span>
              )}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="forensics-ai-state">{t('forensicsAi.configurationState')}</Label>
                <Select
                  dir={selectDirection}
                  value={forensicsAiForm.state}
                  onValueChange={(value) =>
                    onForensicsAiFormChange({
                      ...forensicsAiForm,
                      state: value as ForensicsAiExecutionConfigFormState['state'],
                    })
                  }
                >
                  <SelectTrigger
                    dir={selectDirection}
                    id="forensics-ai-state"
                    aria-label={t('forensicsAi.configurationState')}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent dir={selectDirection}>
                    <SelectItem value="active">{t('forensicsAi.states.active')}</SelectItem>
                    <SelectItem value="disabled">{t('forensicsAi.states.disabled')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="forensics-ai-mode">{t('forensicsAi.executionMode')}</Label>
                <Select
                  dir={selectDirection}
                  value={forensicsAiForm.mode}
                  onValueChange={(value) =>
                    onForensicsAiFormChange({
                      ...forensicsAiForm,
                      mode: value as ForensicsAiExecutionConfigFormState['mode'],
                    })
                  }
                >
                  <SelectTrigger
                    dir={selectDirection}
                    id="forensics-ai-mode"
                    aria-label={t('forensicsAi.executionMode')}
                  >
                    <SelectValue placeholder={t('forensicsAi.modePlaceholder')} />
                  </SelectTrigger>
                  <SelectContent dir={selectDirection}>
                    <SelectItem value="live">{t('forensicsAi.modes.live')}</SelectItem>
                    <SelectItem value="mock">{t('forensicsAi.modes.mock')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {(
                [
                  {
                    field: 'recipeRef',
                    label: t('forensicsAi.recipeRef'),
                    value: forensicsAiForm.recipeRef,
                  },
                  {
                    field: 'providerRef',
                    label: t('forensicsAi.providerRef'),
                    value: forensicsAiForm.providerRef,
                  },
                  {
                    field: 'modelRef',
                    label: t('forensicsAi.modelRef'),
                    value: forensicsAiForm.modelRef,
                  },
                ] as const
              ).map(({ field, label, value }) => (
                <div className="space-y-2" key={field}>
                  <Label htmlFor={`forensics-ai-${field}`}>{label}</Label>
                  <Input
                    id={`forensics-ai-${field}`}
                    aria-label={label}
                    autoComplete="off"
                    value={value}
                    onChange={(event) =>
                      onForensicsAiFormChange({ ...forensicsAiForm, [field]: event.target.value })
                    }
                  />
                </div>
              ))}
            </div>
            {forensicsAiFormError ? (
              <p className="text-destructive text-sm" role="alert">
                {forensicsAiFormError}
              </p>
            ) : null}
            <p className="text-muted-foreground text-xs">{t('forensicsAi.referenceHint')}</p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="destructive"
                onClick={() => onForensicsAiRevokeOpenChange(true)}
                disabled={
                  !forensicsAiConfig || forensicsAiConfig.state === 'revoked' || forensicsAiRevoking
                }
              >
                {forensicsAiRevoking ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                {t('forensicsAi.revoke')}
              </Button>
              <Button
                type="button"
                onClick={() => void onSaveForensicsAi()}
                disabled={forensicsAiSaving}
              >
                {forensicsAiSaving ? (
                  <Loader2 className="me-2 h-4 w-4 animate-spin" />
                ) : (
                  <Save className="me-2 h-4 w-4" />
                )}
                {forensicsAiSaving ? t('forensicsAi.saving') : t('forensicsAi.save')}
              </Button>
            </div>
            <Dialog open={forensicsAiRevokeOpen} onOpenChange={onForensicsAiRevokeOpenChange}>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>{t('forensicsAi.revokeConfirmTitle')}</DialogTitle>
                </DialogHeader>
                <p className="text-muted-foreground text-sm">
                  {t('forensicsAi.revokeConfirmDescription')}
                </p>
                <DialogFooter>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => onForensicsAiRevokeOpenChange(false)}
                    disabled={forensicsAiRevoking}
                  >
                    {t('actions.cancel')}
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    onClick={() => void onRevokeForensicsAi()}
                    disabled={forensicsAiRevoking}
                  >
                    {forensicsAiRevoking
                      ? t('forensicsAi.revoking')
                      : t('forensicsAi.confirmRevoke')}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </CardContent>
        </Card>
        {delivery?.mode !== 'mqtt' ? <div className="text-muted-foreground text-xs">{t('webhooks.signedPayloads')}</div> : null}
      </TabsContent>
      <TabsContent value="delivery" className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle>{t('tabs.delivery')}</CardTitle>
            <CardDescription>{t('delivery.description')}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 md:grid-cols-3">
            {AI_DELIVERY_FAMILIES.map((family) => (
              <DeliveryStatus
                key={family}
                title={t(`domains.${family}`)}
                sync={webhookForms[family].saved}
                mode={client.aiDelivery?.mode ?? (family === 'topology' ? topologyTransport : webhookForms[family].saved ? 'webhook' : null)}
                enabled={client.aiDelivery?.enabled[family]}
                status={client.aiDeliveryStatus[family]}
              />
            ))}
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
              value={formatMoment(format, client.createdAt, t('common.unavailable'))}
            />
            <InfoField
              label={t('fields.createdBy')}
              value={client.createdBy ?? t('common.unavailable')}
            />
            <InfoField
              label={t('fields.updatedAt')}
              value={formatMoment(format, client.updatedAt, t('common.unavailable'))}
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
  mode,
  enabled,
  status,
}: {
  title: string;
  sync?: ServiceClientIntegrationSync | ServiceClientWatchlistSync | null;
  mode: AiDeliverySettings['mode'] | null;
  enabled?: boolean;
  status?: AiDeliveryStatus;
}) {
  const t = useTranslations('settings.serviceClients');
  const format = useFormatter();
  const webhook = mode === 'webhook' ? sync : null;
  const state = enabled === false ? 'off' : status?.state ??
    (webhook?.enabled === false && enabled === undefined ? 'off' :
      webhook?.lastError ? 'failed' : webhook?.lastDeliveredAt ? 'webhook_delivered' : 'awaiting_delivery');
  const reason = (status?.state === state ? status.reason : null) ?? (state === 'failed' ? webhook?.lastError : null);
  const at = (status?.state === state ? status.at : null) ?? (state === 'webhook_delivered' ? webhook?.lastDeliveredAt : null);
  return (
    <div className="border-border/70 bg-muted/10 rounded-lg border p-4 text-sm">
      <div className="font-medium">{title}</div>
      {mode ? <div className="text-muted-foreground text-xs">{t(`deliverySettings.mode.${mode}`)}</div> : null}
      <div className={cn('mt-2', state === 'failed' ? 'text-destructive' : 'text-muted-foreground')}>
        {t(`delivery.stages.${state}`)}
      </div>
      {at ? <div className="text-muted-foreground mt-2 text-xs">{formatMoment(format, at, '')}</div> : null}
      {webhook?.lastDeliveredAt && webhook.lastDeliveredAt !== at ? (
        <div className="text-muted-foreground mt-2 text-xs">
          {t('delivery.lastDelivery', { value: formatMoment(format, webhook.lastDeliveredAt, '') })}
        </div>
      ) : null}
      {reason ? <div className="mt-2 break-words text-xs">{reason}</div> : null}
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
      <span className="text-muted-foreground text-xs">{t('policy.notSet')}</span>
    );

  return (
    <Card className="border-border/70">
      <CardHeader>
        <CardTitle>{t('policy.title')}</CardTitle>
        <CardDescription>{t('policy.description')}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 lg:grid-cols-4">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="text-sm font-medium">{t('policy.dispatcherAllowlist')}</div>
            {renderStatus(policy?.dispatcherAllowlistConfigured)}
          </div>
          {renderUrls(policy?.integrationAllowedWebhookBaseUrls)}
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="text-sm font-medium">{t('policy.watchlistAllowlist')}</div>
            {renderStatus(policy?.watchlistAllowlistConfigured)}
          </div>
          {renderUrls(policy?.watchlistAllowedWebhookBaseUrls)}
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="text-sm font-medium">{t('policy.topologyAllowlist')}</div>
            {renderStatus(policy?.topologyAllowlistConfigured)}
          </div>
          {renderUrls(policy?.topologyAllowedWebhookBaseUrls)}
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="text-sm font-medium">{t('policy.forensicsProcessor')}</div>
            {renderStatus(policy?.forensicsProcessorConfigured)}
          </div>
          <div className="space-y-1">
            <div className="text-muted-foreground text-xs">{t('policy.processorAllowlist')}</div>
            {renderUrls(policy?.forensicsAllowedProcessorBaseUrls)}
          </div>
          <div className="space-y-1">
            <div className="text-muted-foreground text-xs">{t('policy.processorAddress')}</div>
            {renderTechnicalValue(policy?.forensicsProcessorBaseUrl)}
          </div>
          <div className="space-y-1">
            <div className="text-muted-foreground text-xs">{t('policy.callbackAddress')}</div>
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
  const t = useTranslations('settings.serviceClients');
  const format = useFormatter();
  return (
    <div className="border-border/60 bg-muted/10 rounded-xl border p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-sm font-semibold">
            {certificate.serialNumber ?? certificate.serial ?? t('certificates.untitled')}
          </div>
          <div className="text-muted-foreground break-all text-xs">
            {certificate.fingerprint ?? t('certificates.noFingerprint')}
          </div>
        </div>
        <Badge variant={certificate.status === 'active' ? 'default' : 'outline'}>
          {formatOnboardingState(certificate.status, (key) => t(key as never))}
        </Badge>
      </div>
      <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
        <div>
          <span className="text-muted-foreground text-xs">{t('certificates.validFrom')}</span>
          <div>{formatMoment(format, certificate.validFrom, t('common.unavailable'))}</div>
        </div>
        <div>
          <span className="text-muted-foreground text-xs">{t('certificates.validUntil')}</span>
          <div>{formatMoment(format, certificate.validUntil, t('common.unavailable'))}</div>
        </div>
        <div>
          <span className="text-muted-foreground text-xs">{t('certificates.issuer')}</span>
          <div>{certificate.issuer ?? t('common.unavailable')}</div>
        </div>
        <div>
          <span className="text-muted-foreground text-xs">{t('certificates.revokedAt')}</span>
          <div>{formatMoment(format, certificate.revokedAt, t('certificates.notRevoked'))}</div>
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
          <DialogTitle>{isEdit ? t('editor.editTitle') : t('editor.createTitle')}</DialogTitle>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
          <div className="grid gap-4 pb-1 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="clientId">{t('editor.clientIdLabel')}</Label>
              <Input
                id="clientId"
                value={form.clientId}
                onChange={(event) => onChange({ ...form, clientId: event.target.value })}
                disabled={isEdit}
                placeholder="vendor-face-ai-prod"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="displayName">{t('editor.displayNameLabel')}</Label>
              <Input
                id="displayName"
                value={form.displayName}
                onChange={(event) => onChange({ ...form, displayName: event.target.value })}
                placeholder={t('editor.displayNamePlaceholder')}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="vendor">{t('fields.vendor')}</Label>
              <Input
                id="vendor"
                value={form.vendor}
                onChange={(event) => onChange({ ...form, vendor: event.target.value })}
                placeholder={t('editor.vendorPlaceholder')}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="owner">{t('fields.owner')}</Label>
              <Input
                id="owner"
                value={form.owner}
                onChange={(event) => onChange({ ...form, owner: event.target.value })}
                placeholder={t('editor.ownerPlaceholder')}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="contactEmail">{t('fields.contactEmail')}</Label>
              <Input
                id="contactEmail"
                type="email"
                value={form.contactEmail}
                onChange={(event) => onChange({ ...form, contactEmail: event.target.value })}
                placeholder={t('editor.contactEmailPlaceholder')}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="environment">{t('fields.environment')}</Label>
              <Select
                value={form.environment}
                onValueChange={(value) => onChange({ ...form, environment: value })}
              >
                <SelectTrigger id="environment">
                  <SelectValue placeholder={t('editor.environmentPlaceholder')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="dev">{t('editor.environmentDev')}</SelectItem>
                  <SelectItem value="staging">{t('editor.environmentStaging')}</SelectItem>
                  <SelectItem value="prod">{t('editor.environmentLive')}</SelectItem>
                  <SelectItem value="other">{t('editor.environmentOther')}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="permissionModel">{t('editor.permissionModelLabel')}</Label>
              <Select
                value={form.permissionModel}
                onValueChange={(value) => onChange({ ...form, permissionModel: value })}
              >
                <SelectTrigger id="permissionModel">
                  <SelectValue placeholder={t('editor.permissionModelPlaceholder')} />
                </SelectTrigger>
                <SelectContent>
                  {SERVICE_CLIENT_PERMISSION_MODEL_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {t(option.labelKey as never)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-muted-foreground text-xs">{t('editor.permissionModelHint')}</p>
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="description">{t('editor.descriptionLabel')}</Label>
              <Textarea
                id="description"
                value={form.description}
                onChange={(event) => onChange({ ...form, description: event.target.value })}
                placeholder={t('editor.descriptionPlaceholder')}
                rows={3}
              />
            </div>
            <div className="space-y-3 sm:col-span-2">
              <div>
                <Label>{t('editor.capabilitiesLabel')}</Label>
                <p className="text-muted-foreground mt-1 text-xs">{t('editor.capabilitiesHint')}</p>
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
                      <span className="font-medium">{t(option.labelKey as never)}</span>
                      <span className="text-muted-foreground block text-xs">
                        {option.capability}
                      </span>
                      <span className="text-muted-foreground block text-xs">
                        {t(option.descriptionKey as never)}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="adminStatus">{t('fields.adminStatus')}</Label>
              <Select
                value={form.adminStatus}
                onValueChange={(value) => onChange({ ...form, adminStatus: value })}
              >
                <SelectTrigger id="adminStatus">
                  <SelectValue placeholder={t('editor.adminStatusPlaceholder')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="active">{t('states.active')}</SelectItem>
                  <SelectItem value="bootstrap_blocked">{t('states.bootstrapBlocked')}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-3 sm:col-span-2">
              <div className="border-border/60 bg-muted/10 rounded-xl border p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="text-sm font-medium">{t('preview.title')}</div>
                    <div className="text-muted-foreground text-xs">{t('preview.description')}</div>
                  </div>
                  <Badge variant={permissionModelVariant(form.permissionModel)}>
                    {formatPermissionModelLabel(form.permissionModel, (key) => t(key as never))}
                  </Badge>
                </div>
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <div>
                    <div className="text-muted-foreground text-xs">{t('preview.limitedLabel')}</div>
                    <div className="text-sm">
                      {isScopedBundle(form.permissionModel)
                        ? t('preview.limitedYes')
                        : t('preview.limitedNoLegacy')}
                    </div>
                  </div>
                  <div>
                    <div className="text-muted-foreground text-xs">
                      {t('preview.permissionsLabel')}
                    </div>
                    {renderPills(resolveFormEffectivePermissions(form), t('preview.noneSelected'))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
        <DialogFooter className="border-border/60 shrink-0 border-t pt-4">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t('actions.cancel')}
          </Button>
          <Button type="button" onClick={onSubmit} disabled={saving}>
            {saving
              ? t('actions.saving')
              : isEdit
                ? t('actions.saveChanges')
                : t('actions.addClient')}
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
  const t = useTranslations('settings.serviceClients');
  const format = useFormatter();
  const downloadBundle = () => {
    if (!bundle || typeof window === 'undefined') return;
    downloadTextFile(
      buildBootstrapBundleFilename(bundle.clientId),
      JSON.stringify(bundle, null, 2),
      'application/json',
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {bundle ? t('bootstrap.resultTitle') : t('bootstrap.issueTitle')}
          </DialogTitle>
        </DialogHeader>
        {!bundle ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-800 dark:text-amber-200">
              {t('bootstrap.shareWarning')}
            </div>
            <div className="border-border/60 bg-muted/10 rounded-xl border p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-sm font-medium">{t('preview.title')}</div>
                  <div className="text-muted-foreground text-xs">
                    {t('bootstrap.previewDescription')}
                  </div>
                </div>
                {client ? (
                  <Badge variant={permissionModelVariant(client.permissionModel)}>
                    {formatPermissionModelLabel(client.permissionModel, (key) => t(key as never))}
                  </Badge>
                ) : null}
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div>
                  <div className="text-muted-foreground text-xs">{t('preview.limitedLabel')}</div>
                  <div className="text-sm">
                    {client
                      ? client.permissionModel === 'scoped_runtime_bundle_v2'
                        ? t('preview.limitedYes')
                        : t('preview.limitedNoLegacy')
                      : t('bootstrap.noClientSelected')}
                  </div>
                </div>
                <div>
                  <div className="text-muted-foreground text-xs">
                    {t('preview.permissionsLabel')}
                  </div>
                  {renderPills(
                    client ? resolveServiceClientEffectiveRuntimePermissions(client) : [],
                    t('preview.noneReturned'),
                  )}
                </div>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="ttlMinutes">{t('bootstrap.expiryMinutesLabel')}</Label>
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
              {t('bootstrap.copyOnceNotice')}
            </div>
            {client && <ServiceClientCsrExchange key={`${client.clientId}/${bundle.expiresAt}`} bundle={bundle} client={client} />}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <Label>{t('bootstrap.codeLabel')}</Label>
                <CopyButton text={bundle.bootstrapToken} label={t('bootstrap.copyCode')} />
              </div>
              <pre className="border-border/60 bg-muted/20 max-h-28 overflow-auto whitespace-pre-wrap break-all rounded-lg border p-3 text-xs">
                {bundle.bootstrapToken}
              </pre>
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <Label>{t('bootstrap.trustCertificateLabel')}</Label>
                <CopyButton
                  text={bundle.caCertificatePem}
                  label={t('bootstrap.copyTrustCertificate')}
                />
              </div>
              <pre className="border-border/60 bg-muted/20 max-h-28 overflow-auto whitespace-pre-wrap break-all rounded-lg border p-3 text-xs">
                {bundle.caCertificatePem}
              </pre>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="border-border/60 bg-muted/10 rounded-xl border p-3">
                <div className="text-muted-foreground text-xs">{t('bootstrap.enrolAddress')}</div>
                <div className="break-all text-sm">{bundle.bootstrapEndpoint}</div>
              </div>
              <div className="border-border/60 bg-muted/10 rounded-xl border p-3">
                <div className="text-muted-foreground text-xs">{t('bootstrap.renewAddress')}</div>
                <div className="break-all text-sm">{bundle.rotateEndpoint}</div>
              </div>
              <div className="border-border/60 bg-muted/10 rounded-xl border p-3">
                <div className="text-muted-foreground text-xs">
                  {t('bootstrap.certificateCheckValue')}
                </div>
                <div className="break-all text-sm">{bundle.caCertificateFingerprint}</div>
              </div>
              <div className="border-border/60 bg-muted/10 rounded-xl border p-3">
                <div className="text-muted-foreground text-xs">{t('bootstrap.codeExpires')}</div>
                <div className="break-all text-sm">
                  {formatMoment(format, bundle.expiresAt, t('common.unavailable'))}
                </div>
              </div>
            </div>
          </div>
        )}
        <DialogFooter className="gap-2 sm:gap-2">
          {bundle ? (
            <>
              <Button type="button" variant="outline" onClick={downloadBundle}>
                {t('bootstrap.download')}
              </Button>
              <Button type="button" onClick={() => onOpenChange(false)}>
                {t('actions.close')}
              </Button>
            </>
          ) : (
            <>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                {t('actions.cancel')}
              </Button>
              <Button type="button" onClick={onIssue} disabled={issuing}>
                {issuing ? t('bootstrap.creating') : t('bootstrap.create')}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TopologyScopePanel({ client, onTransportLoaded, onSaved }: {
  client: ServiceClientDetail;
  onTransportLoaded: (transport: TopologySyncTransport) => void;
  onSaved: () => void;
}) {
  const t = useTranslations('settings.serviceClients.scope');
  const [snapshot, setSnapshot] = React.useState<TopologyScopeSnapshot | null>(null);
  const [transport, setTransport] = React.useState<TopologySyncTransport>('webhook');
  const [selection, setSelection] = React.useState<TopologyScopeSelection>({
    connectorDeviceId: '', connectorAgentId: '', cameraRefs: [],
  });
  const [connectors, setConnectors] = React.useState<ScopeConnector[]>([]);
  const [cameras, setCameras] = React.useState<ScopeCameraMapping[]>([]);
  const [mappingsDeviceId, setMappingsDeviceId] = React.useState('');
  const [loading, setLoading] = React.useState(true);
  const [mappingLoading, setMappingLoading] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [stale, setStale] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const managed = Boolean(client.aiDelivery);
  const showScope = managed || transport === 'mqtt';
  const eligible = client.adminStatus === 'active' && client.onboardingState === 'certificate_active';

  const reload = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    setNotice(null);
    setMappingsDeviceId('');
    try {
      const payload = await requestJson<unknown>(`/web-api/service-clients/${encodeURIComponent(client.clientId)}`);
      const next = readTopologyScope(payload);
      setSnapshot(next);
      setTransport(next.transport);
      onTransportLoaded(next.transport);
      setSelection(next.binding ? { ...next.binding, cameraRefs: [...next.binding.cameraRefs] } : {
        connectorDeviceId: '', connectorAgentId: '', cameraRefs: [],
      });
      const page = await requestJson<{ data?: ScopeConnector[]; page?: { hasMore?: boolean } }>(
        '/web-api/device?limit=500',
      ).catch(() => {
        setNotice(t(managed ? 'managedConnectorsFailed' : 'connectorsFailed'));
        return { data: [], page: { hasMore: false } };
      });
      const devices = Array.isArray(page.data) ? page.data : [];
      if (page.page?.hasMore === true) setNotice(t('connectorLimit'));
      setConnectors(devices.filter((row) => row.status === 'active' && (managed || row.mqttIdentityEnabled === true)));
      setStale(false);
    } catch {
      setError(t('loadFailed'));
      setStale(true);
    } finally {
      setLoading(false);
    }
  }, [client.clientId, managed, onTransportLoaded, t]);

  React.useEffect(() => { void reload(); }, [reload, client.updatedAt]);

  React.useEffect(() => {
    let cancelled = false;
    setMappingsDeviceId('');
    setCameras([]);
    setMappingLoading(false);
    if (loading || !selection.connectorDeviceId) return;
    setMappingLoading(true);
    void requestJson<{ data?: { cameras?: ScopeCameraMapping[] } }>(
      `/web-api/device/${encodeURIComponent(selection.connectorDeviceId)}/mappings`,
    ).then((payload) => {
      if (cancelled) return;
      setCameras(Array.isArray(payload.data?.cameras) ? payload.data.cameras : []);
      setMappingsDeviceId(selection.connectorDeviceId);
    }).catch(() => {
      if (!cancelled) setError(t('mappingsFailed'));
    }).finally(() => {
      if (!cancelled) setMappingLoading(false);
    });
    return () => { cancelled = true; };
  }, [loading, selection.connectorDeviceId, t]);

  const agents = [...new Set(cameras.map((row) => row.agentId).filter((id): id is string => Boolean(id)))];
  const mappedCameras = [...new Set(cameras.filter((row) => row.agentId === selection.connectorAgentId).map((row) => row.cameraId))];
  const missingCameras = selection.cameraRefs.filter((id) => !mappedCameras.includes(id));
  const connectorMissing = Boolean(selection.connectorDeviceId) && !connectors.some((row) => row.deviceId === selection.connectorDeviceId);
  const agentMissing = Boolean(selection.connectorAgentId) && !agents.includes(selection.connectorAgentId);
  const busy = loading || saving;
  const canSave = !busy && !stale && snapshot?.associationVersion != null &&
    (!showScope
      ? client.adminStatus === 'active' && Boolean(client.topologySync?.webhookUrl && client.topologySync?.signingSecretRef)
      : eligible && !mappingLoading && canSaveTopologyScope(selection, snapshot, connectors, mappingsDeviceId, cameras, !managed));

  const save = async () => {
    if (!snapshot || !canSave) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const topologySyncBinding = topologyTransportUpdate(managed ? 'mqtt' : transport, selection, snapshot);
      const payload = await requestJson<unknown>(`/web-api/service-clients/${encodeURIComponent(client.clientId)}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topologySyncBinding }),
      });
      const next = readTopologyScope(payload);
      setSnapshot(next);
      setTransport(next.transport);
      onTransportLoaded(next.transport);
      setSelection(next.binding ? { ...next.binding, cameraRefs: [...next.binding.cameraRefs] } : {
        connectorDeviceId: '', connectorAgentId: '', cameraRefs: [],
      });
      setStale(next.associationVersion === null);
      setNotice(t(managed ? 'managedSaved' : 'transportSaved'));
      onSaved();
    } catch (cause) {
      if (cause instanceof OpsConsoleRequestError && cause.status === 409) {
        setStale(true);
        setError(t('conflict'));
      } else {
        setStale(true);
        setError(t('saveFailed'));
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="border-border/70">
      <CardHeader>
        <CardTitle>{t(managed ? 'managedTitle' : 'title')}</CardTitle>
        <CardDescription>{t(managed ? 'managedDescription' : 'description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div role="status" aria-live="polite" className="text-sm">
          {!managed && snapshot ? <p>{t('activeTransport', { transport: t(snapshot.transport === 'mqtt' ? 'mqttTransport' : 'webhookTransport') })}</p> : null}
          {loading ? t('loading') : !snapshot ? t('unavailable') : snapshot.binding ? t(managed ? 'managedBound' : snapshot.enabled ? 'enabled' : 'disabled') : t('notBound')}
          {' · '}{t('version', { version: snapshot?.associationVersion ?? t('unavailable') })}
          {snapshot?.binding ? (
            <p className="mt-1 break-all text-muted-foreground">
              {t('current', { connector: snapshot.binding.connectorDeviceId, agent: snapshot.binding.connectorAgentId,
                cameras: snapshot.binding.cameraRefs.join(', ') })}
            </p>
          ) : null}
          {!managed && snapshot?.binding && !snapshot.enabled ? <p className="mt-1">{snapshot.disabledReason ?? t('disabledReason')}</p> : null}
          {showScope && !eligible ? <p className="mt-1">{t('onboardingRequired')}</p> : null}
        </div>
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        {notice ? <p role="status" className="text-sm">{notice}</p> : null}
        {!managed ? <div className="space-y-2">
          <Label htmlFor="topologyTransport">{t('transport')}</Label>
          <Select value={transport} disabled={busy || stale} onValueChange={(value) => setTransport(value as TopologySyncTransport)}>
            <SelectTrigger id="topologyTransport"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="webhook">{t('webhookTransport')}</SelectItem>
              <SelectItem value="mqtt">{t('mqttTransport')}</SelectItem>
            </SelectContent>
          </Select>
          <p className="text-muted-foreground text-sm">{t('transportHint')}</p>
          {transport === 'webhook' && !(client.topologySync?.webhookUrl && client.topologySync?.signingSecretRef)
            ? <p className="text-sm">{t('webhookSetupRequired')}</p> : null}
        </div> : null}
        {showScope ? <>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="topologyScopeConnector">{t(managed ? 'managedConnector' : 'connector')}</Label>
            <Select value={selection.connectorDeviceId} disabled={busy || !eligible || stale}
              onValueChange={(connectorDeviceId) => {
                setError(null);
                setSelection({ connectorDeviceId, connectorAgentId: '', cameraRefs: [] });
              }}>
              <SelectTrigger id="topologyScopeConnector"><SelectValue placeholder={t('chooseConnector')} /></SelectTrigger>
              <SelectContent>
                {connectorMissing ? <SelectItem value={selection.connectorDeviceId} disabled>{selection.connectorDeviceId} — {t('unavailable')}</SelectItem> : null}
                {connectors.map((row) => <SelectItem key={row.deviceId} value={row.deviceId}>{row.deviceId}</SelectItem>)}
              </SelectContent>
            </Select>
            {!loading && !connectors.length ? <p className="text-sm text-muted-foreground">{t(managed ? 'managedNoConnectors' : 'noConnectors')}</p> : null}
          </div>
          <div className="space-y-2">
            <Label htmlFor="topologyScopeAgent">{t('agent')}</Label>
            <Select value={selection.connectorAgentId} disabled={busy || !eligible || stale || mappingLoading || !mappingsDeviceId || connectorMissing}
              onValueChange={(connectorAgentId) => setSelection({ ...selection, connectorAgentId, cameraRefs: [] })}>
              <SelectTrigger id="topologyScopeAgent"><SelectValue placeholder={t('chooseAgent')} /></SelectTrigger>
              <SelectContent>
                {agentMissing ? <SelectItem value={selection.connectorAgentId} disabled>{selection.connectorAgentId} — {t('unavailable')}</SelectItem> : null}
                {agents.map((id) => <SelectItem key={id} value={id}>{id}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </div>
        <fieldset disabled={busy || !eligible || stale || mappingLoading || connectorMissing || agentMissing || !mappingsDeviceId} className="space-y-2">
          <legend className="text-sm font-medium">{t('cameras')}</legend>
          {mappingLoading ? <p role="status" className="text-sm">{t('loadingMappings')}</p> : null}
          {mappedCameras.map((id) => (
            <label key={id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={selection.cameraRefs.includes(id)} onChange={(event) =>
                setSelection({ ...selection, cameraRefs: event.target.checked
                  ? [...selection.cameraRefs, id] : selection.cameraRefs.filter((ref) => ref !== id) })} />
              {id}
            </label>
          ))}
          {!mappingLoading && selection.connectorAgentId && !mappedCameras.length ? <p className="text-sm text-muted-foreground">{t('noCameras')}</p> : null}
        </fieldset>
        {!loading && !mappingLoading && (connectorMissing || agentMissing || missingCameras.length > 0) ? (
          <div className="space-y-2 text-sm">
            <p>{t('unavailableSelection')}</p>
            {missingCameras.map((id) => <label key={id} className="flex items-center gap-2">
              <input type="checkbox" checked disabled={busy || stale} onChange={() =>
                setSelection({ ...selection, cameraRefs: selection.cameraRefs.filter((ref) => ref !== id) })} />
              {id} — {t('unavailable')}
            </label>)}
          </div>
        ) : null}
        </> : null}
        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={() => void save()} disabled={!canSave}>{t(saving ? 'saving' : managed ? 'save' : 'saveTransport')}</Button>
          <Button type="button" variant="outline" onClick={() => void reload()} disabled={busy}>{t('reload')}</Button>
        </div>
      </CardContent>
    </Card>
  );
}

function IntegrationSyncSection({
  client,
  domain,
  topologyTransport,
  title,
  description,
  form,
  currentSecretRef,
  allowedBaseUrls = [],
  callbackEndpoint,
  onChange,
  onSave,
  saving,
  managed,
  managedEnabled,
  draft,
}: {
  client: ServiceClientDetail;
  domain: 'watchlist' | 'topology' | 'forensics';
  topologyTransport?: TopologySyncTransport | null;
  title: string;
  description: string;
  form: IntegrationSyncFormState;
  currentSecretRef?: string | null;
  allowedBaseUrls?: string[];
  callbackEndpoint?: string;
  onChange: (next: IntegrationSyncFormState) => void;
  onSave: () => Promise<void>;
  saving: boolean;
  managed: boolean;
  managedEnabled?: boolean;
  draft: boolean;
}) {
  const t = useTranslations('settings.serviceClients');
  const shouldShow =
    domain === 'watchlist'
      ? client.requestedPurposes.includes('watchlist_sync') || Boolean(client.watchlistSync)
      : domain === 'topology'
        ? client.requestedPurposes.includes('topology_sync') || Boolean(client.topologySync)
        : client.requestedPurposes.includes('forensics_callbacks') ||
          Boolean(client.forensicsProcessor);
  if (!managed && !shouldShow) return null;

  const fieldPrefix = `${domain}Sync`;
  const webhookDisabledByTransport = !managed && domain === 'topology' && topologyTransport !== 'webhook';
  const webhookEnabled = managed ? managedEnabled === true : form.enabled && !webhookDisabledByTransport;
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
    (webhookEnabled || draft) &&
    (!form.webhookUrl.trim() ||
      !subscribedEvents.length ||
      !Number.isFinite(replayWindow) ||
      replayWindow <= 0 ||
      (!platformManagedSigning &&
        !form.signingSecretRef.trim() &&
        (!currentSecretRef || form.clearSigningSecret)));

  return (
    <Card className="border-border/70">
      <CardContent className="grid gap-4 p-4 lg:grid-cols-[11rem_minmax(0,1fr)]">
        <div className="border-border/70 border-b pb-4 lg:border-b-0 lg:border-r lg:pb-0 lg:pr-4">
          <div className="text-primary text-sm font-semibold">{title}</div>
          <p className="text-muted-foreground mt-2 text-sm">{description}</p>
          <Badge
            variant={webhookEnabled && selectedBase ? 'outline' : 'secondary'}
            className={cn('mt-4', webhookEnabled && selectedBase ? 'text-emerald-500' : '')}
          >
            {webhookEnabled
              ? selectedBase
                ? t('states.configured')
                : t('states.invalidBase')
              : t('states.disabled')}
          </Badge>
          {draft ? <p className="mt-2 text-sm">{t('deliverySettings.draftHint')}</p> : null}
          {webhookDisabledByTransport ? <p className="mt-2 text-sm">{t('scope.webhookInactive')}</p> : null}
        </div>
        <div className="grid gap-4 xl:grid-cols-[5rem_minmax(0,1.5fr)_10rem_minmax(0,1.15fr)]">
          {!managed ? (
            <div className="space-y-2">
              <Label htmlFor={`${fieldPrefix}Enabled`}>{t('fields.enabled')}</Label>
              <Switch id={`${fieldPrefix}Enabled`} checked={webhookEnabled} disabled={webhookDisabledByTransport}
                onCheckedChange={(checked) => onChange({ ...form, enabled: checked })} />
            </div>
          ) : null}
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
            <Button type="button" onClick={onSave} disabled={saving || isSaveDisabled}>
              <Save className="mr-2 h-4 w-4" />
              {t(saving ? 'actions.saving' : draft ? 'deliverySettings.saveDraft' : 'actions.save')}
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
