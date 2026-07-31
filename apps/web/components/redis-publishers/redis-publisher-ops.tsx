'use client';

import * as React from 'react';
import { useSession } from 'next-auth/react';
import { useTranslations } from 'next-intl';
import { Download, FileKey2, Loader2, Plus, RefreshCw, RotateCcw, Trash2 } from 'lucide-react';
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
import { Textarea } from '@/components/ui/textarea';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { toast } from '@/hooks/use-toast';
import { canManageRedisPublishers } from '@/lib/access-control';
import {
  REDIS_ALLOWED_STREAM_OPTIONS,
  buildRedisPublisherHandoffText,
  formatRedisPublisherStatus,
  formatRedisStreamLabel,
  hasOneTimePassword,
  isRedisPublisherV1RedisDbSupported,
  normalizeAclFragment,
  normalizeRedisPublisherCaCertificate,
  normalizeRedisPublisherCanaryResult,
  normalizeRedisPublisherCollection,
  normalizeRedisPublisherCreateResult,
  normalizeRedisPublisherHandoff,
  normalizeRedisPublisherRuntimeStatusCollection,
  normalizeRedisPublisherRotateResult,
  parseRedisPublisherRedisDb,
  type RedisAclFragmentResult,
  type RedisPublisherCanaryResult,
  type RedisPublisherCreateInput,
  type RedisPublisherHandoff,
  type RedisPublisherRuntimeStatus,
  type RedisPublisherSummary,
} from '@/lib/redis-publishers';
import { cn } from '@/lib/utils';

const JSON_HEADERS = { Accept: 'application/json' };

type RedisPublisherFormState = {
  publisherId: string;
  displayName: string;
  vendor: string;
  owner: string;
  contactEmail: string;
  environment: string;
  allowedStreams: string[];
  redisDb: string;
  expiresAt: string;
};

type OneTimeSecretState = {
  publisher: RedisPublisherSummary;
  oneTimePassword: string;
  handoff: RedisPublisherHandoff | null;
  handoffUnavailableReason?: string;
};

function emptyForm(): RedisPublisherFormState {
  return {
    publisherId: '',
    displayName: '',
    vendor: '',
    owner: '',
    contactEmail: '',
    environment: 'prod',
    allowedStreams: [],
    redisDb: '0',
    expiresAt: '',
  };
}

function normalizeErrorMessage(payload: unknown, fallback: string): string {
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    const error = (payload as { error?: unknown }).error;
    const message = (payload as { message?: unknown }).message;
    if (typeof error === 'string' && error.trim()) return error.trim();
    if (typeof message === 'string' && message.trim()) return message.trim();
  }
  if (typeof payload === 'string' && payload.trim()) return payload.trim();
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

function downloadTextFile(filename: string, text: string, contentType: string) {
  const blob = new Blob([text], { type: contentType });
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(url);
}

function statusTone(status?: string) {
  return status === 'active'
    ? 'text-emerald-700 dark:text-emerald-300'
    : 'text-amber-700 dark:text-amber-300';
}

function statusVariant(status?: string) {
  return status === 'active' ? 'default' : 'outline';
}

function runtimeStateLabel(state: string | undefined, t: (key: string) => string) {
  switch (state) {
    case 'ready':
      return t('runtime.states.ready');
    case 'registered_inactive':
      return t('runtime.states.registeredInactive');
    case 'pending':
      return t('runtime.states.pending');
    case 'failed':
      return t('runtime.states.failed');
    case 'revoked':
      return t('runtime.states.revoked');
    case 'expired':
      return t('runtime.states.expired');
    default:
      return state?.replace(/_/g, ' ') || t('runtime.states.unknown');
  }
}

function runtimeStateTone(state?: string) {
  if (state === 'ready') return 'text-emerald-700 dark:text-emerald-300';
  if (state === 'failed' || state === 'revoked' || state === 'expired') {
    return 'text-red-700 dark:text-red-300';
  }
  return 'text-amber-700 dark:text-amber-300';
}

function runtimeStatusMessage(
  status: RedisPublisherRuntimeStatus | undefined,
  t: (key: string) => string,
) {
  if (!status) return t('runtime.messages.notLoaded');
  if (status.state === 'ready') return t('runtime.messages.ready');
  if (status.reasonCode === 'redis_publisher_data_plane_inactive') {
    return t('runtime.messages.inactive');
  }
  return status.reasonCode.replace(/_/g, ' ');
}

function renderPills(values: string[], emptyLabel: string) {
  if (!values.length) {
    return <span className="text-muted-foreground text-xs">{emptyLabel}</span>;
  }
  return (
    <div className="flex flex-wrap gap-2">
      {values.map((value) => (
        <Badge key={value} variant="outline" className="rounded-full">
          {formatRedisStreamLabel(value)}
        </Badge>
      ))}
    </div>
  );
}

function toCreateInput(form: RedisPublisherFormState, redisDb: number): RedisPublisherCreateInput {
  return {
    publisherId: form.publisherId.trim(),
    displayName: form.displayName.trim() || form.publisherId.trim(),
    vendor: form.vendor.trim() || undefined,
    owner: form.owner.trim() || undefined,
    contactEmail: form.contactEmail.trim() || undefined,
    environment: form.environment.trim() || undefined,
    allowedStreams: form.allowedStreams,
    redisDb,
    expiresAt: form.expiresAt.trim() || undefined,
  };
}

function buildOneTimeHandoffText(secret: OneTimeSecretState) {
  const base = secret.handoff
    ? buildRedisPublisherHandoffText(secret.handoff)
    : [
        'Veyviz Redis external publisher handoff',
        '',
        `Publisher ID: ${secret.publisher.publisherId}`,
        `Username: ${secret.publisher.username}`,
        `Allowed streams: ${secret.publisher.allowedStreams.join(', ') || 'none returned'}`,
        'Password: PASTE_ONE_TIME_PASSWORD',
      ].join('\n');
  return base
    .replaceAll('PASTE_ONE_TIME_PASSWORD', secret.oneTimePassword)
    .replaceAll('<shown-once-password>', secret.oneTimePassword);
}

export function RedisPublisherOpsScreen() {
  const tRedis = useTranslations('settings.redisPublishers');
  const { data: session, status } = useSession();
  const { access, loading: accessLoading } = useEffectiveAccess();
  const canManage = canManageRedisPublishers(access, session?.roles);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [publishers, setPublishers] = React.useState<RedisPublisherSummary[]>([]);
  const [runtimeStatuses, setRuntimeStatuses] = React.useState<
    Record<string, RedisPublisherRuntimeStatus>
  >({});
  const [createOpen, setCreateOpen] = React.useState(false);
  const [creating, setCreating] = React.useState(false);
  const [form, setForm] = React.useState<RedisPublisherFormState>(emptyForm());
  const [secret, setSecret] = React.useState<OneTimeSecretState | null>(null);
  const [handoff, setHandoff] = React.useState<RedisPublisherHandoff | null>(null);
  const [handoffOpen, setHandoffOpen] = React.useState(false);
  const [aclOpen, setAclOpen] = React.useState(false);
  const [acl, setAcl] = React.useState<RedisAclFragmentResult | null>(null);
  const [workingId, setWorkingId] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [payload, runtimePayload] = await Promise.all([
        requestJson<unknown>('/web-api/redis-publishers'),
        requestJson<unknown>('/web-api/redis-publishers/runtime-status').catch(() => null),
      ]);
      setPublishers(normalizeRedisPublisherCollection(payload));
      const statuses = normalizeRedisPublisherRuntimeStatusCollection(runtimePayload);
      setRuntimeStatuses(Object.fromEntries(statuses.map((entry) => [entry.publisherId, entry])));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Failed to load Redis publishers');
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (accessLoading || status === 'loading') return;
    if (status !== 'authenticated' || !canManage) {
      setLoading(false);
      return;
    }
    void load();
  }, [accessLoading, canManage, load, status]);

  if (status === 'loading' || accessLoading || loading) {
    return (
      <div className="grid min-h-[40vh] place-items-center">
        <div className="text-muted-foreground flex items-center gap-3 text-sm">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading Redis publisher access...
        </div>
      </div>
    );
  }

  if (status !== 'authenticated') {
    return (
      <AccessDeniedState
        title="Sign in required"
        message="Use your Hub session to manage Redis publisher access."
        actionLabel="Go to login"
        actionHref="/login"
      />
    );
  }

  if (!canManage) {
    return (
      <AccessDeniedState
        title="Access denied"
        message="Your account does not have permission to manage Redis publisher access."
        actionLabel="Return to dashboard"
        actionHref="/"
      />
    );
  }

  const openCreate = () => {
    setForm(emptyForm());
    setCreateOpen(true);
  };

  const fetchHandoff = async (publisherId: string) => {
    const payload = await requestJson<unknown>(
      `/web-api/redis-publishers/${encodeURIComponent(publisherId)}/handoff`,
    );
    const normalized = normalizeRedisPublisherHandoff(payload);
    if (!normalized) {
      throw new Error('Handoff response was empty');
    }
    return normalized;
  };

  const fetchOneTimeSecretHandoff = async (publisherId: string) => {
    try {
      return {
        handoff: await fetchHandoff(publisherId),
        handoffUnavailableReason: undefined,
      };
    } catch (handoffError) {
      return {
        handoff: null,
        handoffUnavailableReason:
          handoffError instanceof Error
            ? handoffError.message
            : tRedis('toasts.handoffMetadataUnavailable'),
      };
    }
  };

  const submitCreate = async () => {
    if (!form.publisherId.trim()) {
      toast({ title: 'Publisher ID is required', variant: 'destructive' });
      return;
    }
    if (!form.allowedStreams.length) {
      toast({ title: 'Select at least one Redis stream', variant: 'destructive' });
      return;
    }
    const redisDb = parseRedisPublisherRedisDb(form.redisDb);
    if (redisDb === null) {
      toast({ title: 'Redis DB must be a non-negative integer', variant: 'destructive' });
      return;
    }
    if (!isRedisPublisherV1RedisDbSupported(redisDb)) {
      toast({
        title: 'Redis DB 0 only in v1',
        description:
          'Non-zero Redis DBs require a later ACL command review before operators can provision them.',
        variant: 'destructive',
      });
      return;
    }
    setCreating(true);
    try {
      const payload = await requestJson<unknown>('/web-api/redis-publishers', {
        method: 'POST',
        body: JSON.stringify(toCreateInput(form, redisDb)),
        headers: { 'Content-Type': 'application/json' },
      });
      const result = normalizeRedisPublisherCreateResult(payload);
      if (!result || !hasOneTimePassword(result)) {
        throw new Error('Create response did not include the one-time password');
      }
      const { handoff: safeHandoff, handoffUnavailableReason } = await fetchOneTimeSecretHandoff(
        result.publisher.publisherId,
      );
      setSecret({
        publisher: result.publisher,
        oneTimePassword: result.oneTimePassword!,
        handoff: safeHandoff,
        handoffUnavailableReason,
      });
      setCreateOpen(false);
      toast({ title: 'Redis publisher created' });
      await load();
    } catch (createError) {
      toast({
        title: 'Unable to create Redis publisher',
        description: createError instanceof Error ? createError.message : 'Request failed',
        variant: 'destructive',
      });
    } finally {
      setCreating(false);
    }
  };

  const openHandoff = async (publisher: RedisPublisherSummary) => {
    setWorkingId(publisher.publisherId);
    try {
      setHandoff(await fetchHandoff(publisher.publisherId));
      setHandoffOpen(true);
    } catch (handoffError) {
      toast({
        title: 'Unable to load handoff',
        description: handoffError instanceof Error ? handoffError.message : 'Request failed',
        variant: 'destructive',
      });
    } finally {
      setWorkingId(null);
    }
  };

  const deletePublisher = async (publisher: RedisPublisherSummary) => {
    if (!window.confirm(tRedis('dialogs.deleteConfirm', { publisherId: publisher.publisherId }))) {
      return;
    }
    setWorkingId(publisher.publisherId);
    try {
      await requestJson<unknown>(
        `/web-api/redis-publishers/${encodeURIComponent(publisher.publisherId)}`,
        { method: 'DELETE' },
      );
      toast({ title: tRedis('toasts.deleted') });
      await load();
    } catch (deleteError) {
      toast({
        title: tRedis('toasts.deleteFailed'),
        description:
          deleteError instanceof Error ? deleteError.message : tRedis('toasts.requestFailed'),
        variant: 'destructive',
      });
    } finally {
      setWorkingId(null);
    }
  };

  const runCanary = async (publisher: RedisPublisherSummary) => {
    const redisUrl = window.prompt(
      tRedis('prompts.canaryRedisUrl', { publisherId: publisher.publisherId }),
    );
    if (redisUrl === null) return;
    const trimmedRedisUrl = redisUrl.trim();
    if (!trimmedRedisUrl) {
      toast({
        title: tRedis('toasts.canaryBlocked'),
        description: tRedis('toasts.canaryRedisUrlRequired'),
        variant: 'destructive',
      });
      return;
    }
    setWorkingId(publisher.publisherId);
    try {
      const payload = await requestJson<unknown>(
        `/web-api/redis-publishers/${encodeURIComponent(publisher.publisherId)}/canary`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ redisUrl: trimmedRedisUrl }),
        },
      );
      const result: RedisPublisherCanaryResult | null =
        normalizeRedisPublisherCanaryResult(payload);
      if (!result) {
        throw new Error('Canary response was empty');
      }
      toast({
        title:
          result.status === 'passed'
            ? tRedis('toasts.canaryPassed')
            : result.status === 'blocked'
              ? tRedis('toasts.canaryBlocked')
              : tRedis('toasts.canaryFailed'),
        description: result.reasonCode.replace(/_/g, ' '),
        variant: result.status === 'passed' ? 'default' : 'destructive',
      });
      await load();
    } catch (canaryError) {
      toast({
        title: tRedis('toasts.canaryRunFailed'),
        description:
          canaryError instanceof Error ? canaryError.message : tRedis('toasts.requestFailed'),
        variant: 'destructive',
      });
    } finally {
      setWorkingId(null);
    }
  };

  const openAclFragment = async () => {
    setWorkingId('acl');
    try {
      const payload = await requestJson<unknown>('/web-api/redis-publishers/acl-fragment');
      const normalized = normalizeAclFragment(payload);
      if (!normalized) {
        throw new Error('ACL fragment response was empty');
      }
      setAcl(normalized);
      setAclOpen(true);
    } catch (aclError) {
      toast({
        title: 'Unable to load ACL fragment',
        description: aclError instanceof Error ? aclError.message : 'Request failed',
        variant: 'destructive',
      });
    } finally {
      setWorkingId(null);
    }
  };

  const downloadCaCertificate = async () => {
    setWorkingId('ca-certificate');
    try {
      const payload = await requestJson<unknown>('/web-api/redis-publishers/ca-certificate');
      const certificate = normalizeRedisPublisherCaCertificate(payload);
      if (!certificate) {
        throw new Error('Redis CA certificate response was empty');
      }
      downloadTextFile(certificate.filename, certificate.pem, 'application/x-pem-file');
      toast({
        title: 'Redis CA certificate downloaded',
        description: certificate.sha256Hex
          ? `SHA-256 ${certificate.sha256Hex.slice(0, 16)}...`
          : undefined,
      });
    } catch (certificateError) {
      toast({
        title: 'Unable to download Redis CA certificate',
        description:
          certificateError instanceof Error ? certificateError.message : 'Request failed',
        variant: 'destructive',
      });
    } finally {
      setWorkingId(null);
    }
  };

  const rotatePassword = async (publisher: RedisPublisherSummary) => {
    if (
      !window.confirm(
        `Rotate password for ${publisher.publisherId}? The vendor must update its Redis client after the ACL fragment is applied.`,
      )
    ) {
      return;
    }
    setWorkingId(publisher.publisherId);
    try {
      const payload = await requestJson<unknown>(
        `/web-api/redis-publishers/${encodeURIComponent(publisher.publisherId)}/rotate-password`,
        { method: 'POST' },
      );
      const result = normalizeRedisPublisherRotateResult(payload);
      if (!result || !hasOneTimePassword(result)) {
        throw new Error('Rotate response did not include the one-time password');
      }
      const { handoff: safeHandoff, handoffUnavailableReason } = await fetchOneTimeSecretHandoff(
        result.publisher.publisherId,
      );
      setSecret({
        publisher: result.publisher,
        oneTimePassword: result.oneTimePassword!,
        handoff: safeHandoff,
        handoffUnavailableReason,
      });
      toast({ title: 'Redis publisher password rotated' });
      await load();
    } catch (rotateError) {
      toast({
        title: 'Unable to rotate password',
        description: rotateError instanceof Error ? rotateError.message : 'Request failed',
        variant: 'destructive',
      });
    } finally {
      setWorkingId(null);
    }
  };

  const changeLifecycle = async (
    publisher: RedisPublisherSummary,
    action: 'revoke' | 'reactivate',
  ) => {
    const message =
      action === 'revoke'
        ? `Revoke ${publisher.publisherId}? Vendor writes stop after the ACL fragment is applied.`
        : `Reactivate ${publisher.publisherId}? If the password was lost, rotate it after reactivation.`;
    if (!window.confirm(message)) return;
    setWorkingId(publisher.publisherId);
    try {
      await requestJson(
        `/web-api/redis-publishers/${encodeURIComponent(publisher.publisherId)}/${action}`,
        { method: 'POST' },
      );
      toast({
        title: action === 'revoke' ? 'Redis publisher revoked' : 'Redis publisher reactivated',
      });
      await load();
    } catch (lifecycleError) {
      toast({
        title: `Unable to ${action} publisher`,
        description: lifecycleError instanceof Error ? lifecycleError.message : 'Request failed',
        variant: 'destructive',
      });
    } finally {
      setWorkingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <header className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Redis external publishers</h1>
            <p className="text-muted-foreground text-sm">
              Create and manage high-throughput private Redis stream writer access for approved
              vendors. Standard integrations should still use /ingest-api service-client mTLS.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={openCreate}>
              <Plus className="mr-2 h-4 w-4" />
              Create publisher
            </Button>
            <Button type="button" variant="outline" onClick={openAclFragment}>
              <FileKey2 className="mr-2 h-4 w-4" />
              Copy ACL fragment
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => void downloadCaCertificate()}
              disabled={workingId === 'ca-certificate'}
            >
              <Download className="mr-2 h-4 w-4" />
              Download Redis CA cert
            </Button>
            <Button type="button" variant="outline" onClick={() => void load()}>
              <RefreshCw className="mr-2 h-4 w-4" />
              Refresh
            </Button>
          </div>
        </div>
      </header>

      <Card className="border-amber-500/30 bg-amber-500/10">
        <CardContent className="space-y-2 pt-6 text-sm text-amber-900 dark:text-amber-100">
          <div className="font-semibold">
            Use only for approved private/high-throughput vendors.
          </div>
          <div>
            This is Redis TLS plus per-publisher ACL username/password. It is not service-client
            mTLS and it does not replace /ingest-api. Passwords are shown once on create or rotate.
            Revocation and rotation take effect after the Redis ACL fragment is applied or reloaded.
          </div>
        </CardContent>
      </Card>

      {error ? (
        <Card className="border-destructive/40 bg-destructive/10">
          <CardContent className="text-destructive pt-6 text-sm">{error}</CardContent>
        </Card>
      ) : null}

      {publishers.length ? (
        <div className="space-y-4">
          {publishers.map((publisher) => (
            <RedisPublisherCard
              key={publisher.publisherId}
              publisher={publisher}
              runtimeStatus={runtimeStatuses[publisher.publisherId]}
              tRedis={tRedis}
              working={workingId === publisher.publisherId}
              onHandoff={openHandoff}
              onCanary={runCanary}
              onRotate={rotatePassword}
              onRevoke={(entry) => changeLifecycle(entry, 'revoke')}
              onReactivate={(entry) => changeLifecycle(entry, 'reactivate')}
              onDelete={deletePublisher}
            />
          ))}
        </div>
      ) : (
        <Card>
          <CardContent className="pt-6">
            <div className="space-y-2">
              <div className="text-sm font-medium">No Redis publishers found yet.</div>
              <div className="text-muted-foreground text-sm">
                Create the first publisher to issue a one-time Redis ACL password and handoff.
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      <CreatePublisherDialog
        open={createOpen}
        form={form}
        saving={creating}
        onOpenChange={setCreateOpen}
        onChange={setForm}
        onSubmit={submitCreate}
      />

      <OneTimePasswordDialog
        secret={secret}
        onSecretChange={setSecret}
        onDownloadCaCertificate={downloadCaCertificate}
      />

      <HandoffDialog
        open={handoffOpen}
        handoff={handoff}
        onDownloadCaCertificate={downloadCaCertificate}
        onOpenChange={(open) => {
          setHandoffOpen(open);
          if (!open) setHandoff(null);
        }}
      />

      <AclFragmentDialog
        open={aclOpen}
        acl={acl}
        onOpenChange={(open) => {
          setAclOpen(open);
          if (!open) setAcl(null);
        }}
      />
    </div>
  );
}

function RedisPublisherCard({
  publisher,
  runtimeStatus,
  tRedis,
  working,
  onHandoff,
  onCanary,
  onRotate,
  onRevoke,
  onReactivate,
  onDelete,
}: {
  publisher: RedisPublisherSummary;
  runtimeStatus?: RedisPublisherRuntimeStatus;
  tRedis: (key: string) => string;
  working: boolean;
  onHandoff: (publisher: RedisPublisherSummary) => Promise<void>;
  onCanary: (publisher: RedisPublisherSummary) => Promise<void>;
  onRotate: (publisher: RedisPublisherSummary) => Promise<void>;
  onRevoke: (publisher: RedisPublisherSummary) => void;
  onReactivate: (publisher: RedisPublisherSummary) => void;
  onDelete: (publisher: RedisPublisherSummary) => Promise<void>;
}) {
  const isRevoked = publisher.status === 'revoked';
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>{publisher.displayName}</CardTitle>
            <CardDescription className="break-all">{publisher.publisherId}</CardDescription>
          </div>
          <Badge variant={statusVariant(publisher.status)}>
            {formatRedisPublisherStatus(publisher.status)}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <Field label="Vendor" value={publisher.vendor ?? 'Not provided'} />
          <Field label="Owner" value={publisher.owner ?? 'Not provided'} />
          <Field label="Contact email" value={publisher.contactEmail ?? 'Not provided'} />
          <Field label="Environment" value={publisher.environment ?? 'Not provided'} />
          <Field label="Redis DB" value={String(publisher.redisDb)} />
          <Field label="Username" value={publisher.username} breakAll />
          <Field
            label="Status"
            value={formatRedisPublisherStatus(publisher.status)}
            className={cn('font-medium', statusTone(publisher.status))}
          />
          <Field
            label={tRedis('runtime.fields.runtime')}
            value={runtimeStateLabel(runtimeStatus?.state, tRedis)}
            className={cn('font-medium', runtimeStateTone(runtimeStatus?.state))}
          />
          <Field
            label={tRedis('runtime.fields.aclStatus')}
            value={runtimeStatus?.aclStatus ?? tRedis('runtime.values.notLoaded')}
          />
          <Field
            label={tRedis('runtime.fields.gateway')}
            value={
              // "Not active" is reserved for a status that was actually read and reported
              // inactive. With no status at all the gateway may be perfectly healthy, and an
              // operator could revoke a working publisher on that reading.
              !runtimeStatus
                ? tRedis('runtime.values.notLoaded')
                : runtimeStatus.gatewayHost
                  ? `${runtimeStatus.gatewayHost}:${runtimeStatus.gatewayPort ?? 16379}`
                  : runtimeStatus.gatewayReachable
                    ? tRedis('runtime.values.reachable')
                    : tRedis('runtime.values.notActive')
            }
            breakAll
          />
          <Field label="Last rotated" value={publisher.lastRotatedAt ?? 'Not rotated'} />
          <Field label="Revoked at" value={publisher.revokedAt ?? 'Not revoked'} />
          <Field
            label={tRedis('runtime.fields.deadLetterCount')}
            value={
              runtimeStatus?.deadLetterCount === undefined
                ? tRedis('runtime.values.notReported')
                : String(runtimeStatus.deadLetterCount)
            }
          />
        </div>

        <div
          className={cn(
            'rounded-lg border p-3 text-sm',
            runtimeStatus?.state === 'ready'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-900 dark:text-emerald-100'
              : 'border-amber-500/30 bg-amber-500/10 text-amber-900 dark:text-amber-100',
          )}
        >
          {runtimeStatusMessage(runtimeStatus, tRedis)}
        </div>

        {publisher.redisDb !== 0 ? (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-100">
            Non-zero Redis DB was not provisioned by the v1 UI. Verify ACL command support before
            vendor handoff because publisher ACLs intentionally omit +select.
          </div>
        ) : null}

        <div className="space-y-2">
          <div className="text-muted-foreground text-xs">Allowed streams</div>
          {renderPills(publisher.allowedStreams, 'No streams returned')}
        </div>

        <div className="space-y-2">
          <div className="text-muted-foreground text-xs">Allowed commands</div>
          <div className="flex flex-wrap gap-2">
            {publisher.allowedCommands.map((command) => (
              <Badge key={command} variant="outline" className="rounded-full">
                {command}
              </Badge>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => void onHandoff(publisher)}
            disabled={working}
          >
            View handoff
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => void onCanary(publisher)}
            disabled={working}
          >
            {tRedis('actions.runCanary')}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => void onRotate(publisher)}
            disabled={working}
          >
            <RotateCcw className="mr-2 h-4 w-4" />
            Rotate password
          </Button>
          {isRevoked ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => onReactivate(publisher)}
              disabled={working}
            >
              Reactivate
            </Button>
          ) : (
            <Button
              type="button"
              variant="destructive"
              onClick={() => onRevoke(publisher)}
              disabled={working}
            >
              Revoke
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            onClick={() => void onDelete(publisher)}
            disabled={working}
          >
            <Trash2 className="mr-2 h-4 w-4" />
            {tRedis('actions.delete')}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function Field({
  label,
  value,
  breakAll = false,
  className,
}: {
  label: string;
  value: string;
  breakAll?: boolean;
  className?: string;
}) {
  return (
    <div>
      <div className="text-muted-foreground text-xs">{label}</div>
      <div className={cn('text-sm', breakAll && 'break-all', className)}>{value}</div>
    </div>
  );
}

function CreatePublisherDialog({
  open,
  form,
  saving,
  onOpenChange,
  onChange,
  onSubmit,
}: {
  open: boolean;
  form: RedisPublisherFormState;
  saving: boolean;
  onOpenChange: (open: boolean) => void;
  onChange: (next: RedisPublisherFormState) => void;
  onSubmit: () => Promise<void>;
}) {
  const toggleStream = (stream: string, checked: boolean) => {
    const next = new Set(form.allowedStreams);
    if (checked) next.add(stream);
    else next.delete(stream);
    onChange({ ...form, allowedStreams: Array.from(next) });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100vh-2rem)] flex-col sm:max-w-4xl">
        <DialogHeader className="shrink-0 pr-8">
          <DialogTitle>Create Redis publisher</DialogTitle>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
          <div className="space-y-4 pb-1">
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-900 dark:text-amber-100">
              Do not use this for normal external API integrations. Do not give vendors the default
              Redis password. The generated publisher password is shown once after create.
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="publisherId">Publisher ID</Label>
                <Input
                  id="publisherId"
                  value={form.publisherId}
                  onChange={(event) => onChange({ ...form, publisherId: event.target.value })}
                  placeholder="vendor-ai-prod"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="displayName">Display name</Label>
                <Input
                  id="displayName"
                  value={form.displayName}
                  onChange={(event) => onChange({ ...form, displayName: event.target.value })}
                  placeholder="Vendor AI Prod"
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
                <Input
                  id="environment"
                  value={form.environment}
                  onChange={(event) => onChange({ ...form, environment: event.target.value })}
                  placeholder="prod"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="redisDb">Redis DB</Label>
                <Input id="redisDb" type="number" min={0} max={0} value={form.redisDb} readOnly />
                <p className="text-muted-foreground text-xs">
                  DB 0 is fixed for v1 because publisher ACL commands intentionally omit +select.
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="expiresAt">Expires at</Label>
                <Input
                  id="expiresAt"
                  value={form.expiresAt}
                  onChange={(event) => onChange({ ...form, expiresAt: event.target.value })}
                  placeholder="2026-12-31T23:59:59.000Z"
                />
              </div>
            </div>
            <div className="space-y-3">
              <div>
                <Label>Allowed streams</Label>
                <p className="text-muted-foreground mt-1 text-xs">
                  Select only streams this vendor needs. Broad Redis patterns are not available in
                  this v1 UI.
                </p>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {REDIS_ALLOWED_STREAM_OPTIONS.map((option) => (
                  <label
                    key={option.value}
                    className="border-border/60 bg-muted/10 flex items-start gap-3 rounded-xl border p-3 text-sm"
                  >
                    <input
                      type="checkbox"
                      className="mt-1 h-4 w-4"
                      checked={form.allowedStreams.includes(option.value)}
                      onChange={(event) => toggleStream(option.value, event.target.checked)}
                    />
                    <span>
                      <span className="font-medium">{option.label}</span>
                      <span className="text-muted-foreground block text-xs">{option.value}</span>
                      <span className="text-muted-foreground block text-xs">
                        {option.description}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </div>
          </div>
        </div>
        <DialogFooter className="border-border/60 shrink-0 border-t pt-4">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" onClick={onSubmit} disabled={saving}>
            {saving ? 'Creating...' : 'Create publisher'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function OneTimePasswordDialog({
  secret,
  onSecretChange,
  onDownloadCaCertificate,
}: {
  secret: OneTimeSecretState | null;
  onSecretChange: (next: OneTimeSecretState | null) => void;
  onDownloadCaCertificate: () => Promise<void>;
}) {
  const tRedis = useTranslations('settings.redisPublishers');
  const hasRuntimeHandoff = Boolean(secret?.handoff);
  const handoffTitle = hasRuntimeHandoff
    ? tRedis('dialogs.fullHandoffTitle')
    : tRedis('dialogs.passwordOnlyHandoffTitle');
  const copyLabel = hasRuntimeHandoff
    ? tRedis('dialogs.copyHandoff')
    : tRedis('dialogs.copyPasswordHandoff');
  const close = () => {
    if (secret && !window.confirm('Have you copied the password? It cannot be retrieved later.')) {
      return;
    }
    onSecretChange(null);
  };

  return (
    <Dialog
      open={Boolean(secret)}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>One-time Redis password</DialogTitle>
        </DialogHeader>
        {secret ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-900 dark:text-amber-100">
              This password is shown only once. Copy it now. Veyviz cannot show it again later. If
              lost, rotate the password.
            </div>
            <Field label="Username" value={secret.publisher.username} breakAll />
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <Label>One-time password</Label>
                <CopyButton text={secret.oneTimePassword} label="Copy password" />
              </div>
              <pre className="border-border/60 bg-muted/20 max-h-28 overflow-auto whitespace-pre-wrap break-all rounded-lg border p-3 text-xs">
                {secret.oneTimePassword}
              </pre>
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <Label>{handoffTitle}</Label>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void onDownloadCaCertificate()}
                  >
                    <Download className="mr-2 h-4 w-4" />
                    Download CA cert
                  </Button>
                  <CopyButton text={buildOneTimeHandoffText(secret)} label={copyLabel} />
                </div>
              </div>
              {!hasRuntimeHandoff ? (
                <div className="rounded-xl border border-blue-500/30 bg-blue-500/10 p-4 text-sm text-blue-900 dark:text-blue-100">
                  {tRedis('dialogs.runtimeHandoffUnavailable', {
                    reason:
                      secret.handoffUnavailableReason ??
                      tRedis('toasts.handoffMetadataUnavailable'),
                  })}
                </div>
              ) : null}
              <pre className="border-border/60 bg-muted/20 max-h-44 overflow-auto whitespace-pre-wrap break-all rounded-lg border p-3 text-xs">
                {buildOneTimeHandoffText(secret)}
              </pre>
            </div>
            <div className="space-y-2">
              <div className="text-muted-foreground text-xs">Allowed streams</div>
              {renderPills(secret.publisher.allowedStreams, 'No streams returned')}
            </div>
          </div>
        ) : null}
        <DialogFooter>
          <Button type="button" onClick={close}>
            I have copied it
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function HandoffDialog({
  open,
  handoff,
  onDownloadCaCertificate,
  onOpenChange,
}: {
  open: boolean;
  handoff: RedisPublisherHandoff | null;
  onDownloadCaCertificate: () => Promise<void>;
  onOpenChange: (open: boolean) => void;
}) {
  const tRedis = useTranslations('settings.redisPublishers');
  const handoffText = handoff ? buildRedisPublisherHandoffText(handoff) : '';
  const runtimeStatus = handoff?.runtimeStatus;
  const runtimeReady = runtimeStatus?.state === 'ready';
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Vendor handoff</DialogTitle>
        </DialogHeader>
        {handoff ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-blue-500/30 bg-blue-500/10 p-4 text-sm text-blue-900 dark:text-blue-100">
              Handoff metadata does not include the password or stored hash. Use the one-time
              password from create or rotate. Download the Redis CA certificate from this screen and
              share that public trust file with the vendor when CA verification is required.
            </div>
            {runtimeStatus && !runtimeReady ? (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-900 dark:text-amber-100">
                {tRedis('dialogs.handoffNotReady', {
                  reason: runtimeStatus.reasonCode.replace(/_/g, ' '),
                })}
              </div>
            ) : null}
            {handoff.redisDb !== 0 ? (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-900 dark:text-amber-100">
                This handoff references a non-zero Redis DB. Confirm ACL command support before
                sharing because v1 publisher ACLs intentionally omit +select.
              </div>
            ) : null}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Publisher ID" value={handoff.publisherId} />
              <Field label="Username" value={handoff.username} breakAll />
              <Field label="Redis host" value={handoff.redisHost} breakAll />
              <Field label="Redis port" value={String(handoff.redisPort)} />
              <Field label="Redis DB" value={String(handoff.redisDb)} />
              <Field label="TLS required" value={handoff.tlsRequired ? 'Yes' : 'No'} />
            </div>
            <div className="space-y-2">
              <div className="text-muted-foreground text-xs">Allowed streams</div>
              {renderPills(handoff.allowedStreams, 'No streams returned')}
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <Label>Safe handoff text</Label>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void onDownloadCaCertificate()}
                  >
                    <Download className="mr-2 h-4 w-4" />
                    Download CA cert
                  </Button>
                  <CopyButton text={handoffText} label="Copy handoff" />
                </div>
              </div>
              <Textarea value={handoffText} readOnly rows={14} className="font-mono text-xs" />
            </div>
          </div>
        ) : null}
        <DialogFooter>
          <Button type="button" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AclFragmentDialog({
  open,
  acl,
  onOpenChange,
}: {
  open: boolean;
  acl: RedisAclFragmentResult | null;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Internal Redis ACL fragment</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-900 dark:text-amber-100">
            Internal operations data only. Do not send this ACL fragment to vendors. It contains
            Redis ACL password hashes, not vendor handoff material.
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <Label>ACL fragment</Label>
              <CopyButton
                text={acl?.aclFragment ?? ''}
                label="Copy ACL"
                disabled={!acl?.aclFragment}
              />
            </div>
            <Textarea
              value={acl?.aclFragment ?? ''}
              readOnly
              rows={12}
              className="font-mono text-xs"
              placeholder="No active Redis publisher ACL users returned."
            />
          </div>
          <div className="text-muted-foreground text-xs">
            Active users in fragment: {acl?.users.length ?? 0}
          </div>
        </div>
        <DialogFooter>
          <Button type="button" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
