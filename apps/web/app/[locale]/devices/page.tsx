'use client';

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { AccessDeniedState } from '@/components/access-denied-state';
import { DEVICES_NAV_ACCESS, hasAccess } from '@/lib/access-control';
import { downloadTextFile } from '@/lib/download-file';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { useLocale, useTranslations } from 'next-intl';
import { deviceReasonMessage } from './device-reason';

type DeviceRow = {
  deviceId: string;
  tenantId?: string;
  status?: string;
  siteId?: string;
  cameraId?: string;
  fingerprint?: string;
  mqttIdentityEnabled?: boolean;
  mqttUsername?: string;
  mqttCredentialVersion?: number;
  lastSeen?: string;
};

type DeviceListResponse = {
  data?: DeviceRow[];
};

type ActiveCertificateResponse = {
  data?: {
    deviceId?: string;
    serial?: string;
    issuer?: string;
    validFrom?: string;
    validTo?: string;
    fingerprint?: string;
    certificatePem?: string;
    certificateChainPem?: string[];
  };
};

type BootstrapPackageResponse = {
  data?: {
    deviceId?: string;
    bootstrapToken?: string;
    expiresAt?: string;
    ttlMinutes?: number;
    purpose?: string;
    bootstrapEndpoint?: string;
    publishTicketEndpoint?: string;
    mappedCameras?: Array<{
      cameraId?: string;
      agentId?: string;
      siteId?: string;
    }>;
    caCertificatePem?: string;
    caCertificateFingerprint?: string;
    caIssuer?: string;
  };
};

type DeviceMappingsResponse = {
  data?: {
    deviceId?: string;
    agents?: string[];
    cameras?: Array<{
      cameraId: string;
      agentId?: string;
      siteId?: string;
    }>;
  };
};

type DeviceMappingViolationResponse = {
  data?: Array<{
    actorId?: string;
    action?: string;
    decision?: 'allow' | 'deny';
    reason?: string;
    context?: Record<string, unknown>;
    createdAt?: string;
  }>;
};

type MappingResolveResponse = {
  data?: Array<{ deviceId: string; status?: string }>;
};

type EnrollDraft = {
  deviceId: string;
  siteId: string;
  cameraId: string;
  status: string;
  fingerprint: string;
  mqttIdentityEnabled: boolean;
  mqttUsername: string;
};

type CertificateDraft = {
  deviceId: string;
  csr: string;
};

type BootstrapDraft = {
  deviceId: string;
  ttlMinutes: string;
};

const DEVICE_API_BASE = '/web-api/device';

const EMPTY_ENROLL: EnrollDraft = {
  deviceId: '',
  siteId: '',
  cameraId: '',
  status: 'active',
  fingerprint: '',
  mqttIdentityEnabled: true,
  mqttUsername: '',
};

const EMPTY_CERT: CertificateDraft = {
  deviceId: '',
  csr: '',
};

const EMPTY_BOOTSTRAP: BootstrapDraft = {
  deviceId: '',
  ttlMinutes: '10',
};

/**
 * Every banner this screen shows is a translation key under `settings.devices`, never a raw
 * response body and never a JavaScript error message. `failureKey` turns a refused request into
 * the sentence that describes it, and `errorKey` keeps everything else (a dropped connection, a
 * body that will not parse) on the caller's own plain fallback instead of leaking it to the
 * customer. The screen used to render `JSON.stringify(body)` into the red banner.
 */
function failureKey(statusCode: number) {
  if (statusCode === 401 || statusCode === 403) return 'errors.notAllowed';
  if (statusCode === 404) return 'errors.notFound';
  if (statusCode === 409) return 'errors.conflict';
  if (statusCode >= 500) return 'errors.serviceUnavailable';
  return 'errors.rejected';
}

function errorKey(error: unknown, fallback: string) {
  return error instanceof Error && error.message.startsWith('errors.') ? error.message : fallback;
}

async function parseResponseJson(res: Response) {
  const text = await res.text();
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

export default function DevicesPage() {
  const t = useTranslations('settings.devices');
  const { status } = useSession();
  const { access, loading: accessLoading } = useEffectiveAccess();
  const canAccessDevices = hasAccess(access, DEVICES_NAV_ACCESS);

  if (status === 'loading' || accessLoading) {
    return null;
  }

  if (status === 'authenticated' && !canAccessDevices) {
    return (
      <AccessDeniedState
        title={t('accessDenied.title')}
        message={t('accessDenied.message')}
        actionLabel={t('accessDenied.action')}
        actionHref="/"
      />
    );
  }

  return <AuthorizedDevicesPage />;
}

function AuthorizedDevicesPage() {
  const locale = useLocale();
  const t = useTranslations('settings.devices');
  const [rows, setRows] = useState<DeviceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [enrollDraft, setEnrollDraft] = useState<EnrollDraft>(EMPTY_ENROLL);
  const [csrDraft, setCsrDraft] = useState<CertificateDraft>(EMPTY_CERT);
  const [rotateDraft, setRotateDraft] = useState<CertificateDraft>(EMPTY_CERT);
  const [bootstrapDraft, setBootstrapDraft] = useState<BootstrapDraft>(EMPTY_BOOTSTRAP);
  const [bootstrapPackage, setBootstrapPackage] = useState<BootstrapPackageResponse['data'] | null>(
    null,
  );
  const [submitting, setSubmitting] = useState<'enroll' | 'csr' | 'rotate' | 'bootstrap' | null>(
    null,
  );
  const [downloadingDeviceId, setDownloadingDeviceId] = useState<string | null>(null);
  const [deviceActionBusy, setDeviceActionBusy] = useState<'revoke-cert' | 'delete-device' | null>(
    null,
  );

  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [mappingsLoading, setMappingsLoading] = useState(false);
  const [mappings, setMappings] = useState<DeviceMappingsResponse['data'] | null>(null);
  const [agentDraft, setAgentDraft] = useState('');
  const [cameraDraft, setCameraDraft] = useState('');
  const [cameraAgentDraft, setCameraAgentDraft] = useState('');
  const [cameraSiteDraft, setCameraSiteDraft] = useState('');
  const [mappingBusy, setMappingBusy] = useState<string | null>(null);

  const [violationRows, setViolationRows] = useState<
    NonNullable<DeviceMappingViolationResponse['data']>
  >([]);
  const [violationsLoading, setViolationsLoading] = useState(false);

  const [resolveAgentId, setResolveAgentId] = useState('');
  const [resolveCameraId, setResolveCameraId] = useState('');
  const [resolveResult, setResolveResult] = useState<MappingResolveResponse['data'] | null>(null);
  const [resolveLoading, setResolveLoading] = useState(false);
  const resolveRequest = useRef(0);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${DEVICE_API_BASE}?limit=200`, { cache: 'no-store' });
      if (!res.ok) {
        throw new Error(failureKey(res.status));
      }
      const json = (await res.json()) as DeviceListResponse;
      const nextRows = Array.isArray(json.data) ? json.data : [];
      setRows(nextRows);
      setSelectedDeviceId((current) => {
        if (current && nextRows.some((row) => row.deviceId === current)) {
          return current;
        }
        return nextRows[0]?.deviceId ?? '';
      });
    } catch (err) {
      setError(errorKey(err, 'errors.loadList'));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadMappings = useCallback(async (deviceId: string) => {
    if (!deviceId) {
      setMappings(null);
      return;
    }
    setMappingsLoading(true);
    try {
      const res = await fetch(`${DEVICE_API_BASE}/${encodeURIComponent(deviceId)}/mappings`, {
        cache: 'no-store',
      });
      const parsed = (await parseResponseJson(res)) as DeviceMappingsResponse;
      if (!res.ok) {
        throw new Error(failureKey(res.status));
      }
      setMappings(parsed.data ?? { deviceId, agents: [], cameras: [] });
    } catch (err) {
      setError(errorKey(err, 'errors.loadMappings'));
      setMappings(null);
    } finally {
      setMappingsLoading(false);
    }
  }, []);

  const loadViolations = useCallback(async () => {
    setViolationsLoading(true);
    try {
      const res = await fetch(`${DEVICE_API_BASE}/mappings/violations?limit=100`, {
        cache: 'no-store',
      });
      const parsed = (await parseResponseJson(res)) as DeviceMappingViolationResponse;
      if (!res.ok) {
        throw new Error(failureKey(res.status));
      }
      setViolationRows(Array.isArray(parsed.data) ? parsed.data : []);
    } catch (err) {
      setError(errorKey(err, 'errors.loadChecks'));
    } finally {
      setViolationsLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    void loadViolations();
  }, [load, loadViolations]);

  useEffect(() => {
    void loadMappings(selectedDeviceId);
  }, [loadMappings, selectedDeviceId]);

  const tableRows = useMemo(
    () =>
      rows.map((row) => ({
        ...row,
        lastSeenLabel: row.lastSeen ? new Date(row.lastSeen).toLocaleString() : '',
      })),
    [rows],
  );

  const mappingAgents = useMemo(
    () => (Array.isArray(mappings?.agents) ? mappings?.agents : []),
    [mappings?.agents],
  );
  const mappingCameras = useMemo(
    () => (Array.isArray(mappings?.cameras) ? mappings?.cameras : []),
    [mappings?.cameras],
  );

  const submitJson = async (
    path: string,
    payload: Record<string, unknown>,
    mode: 'enroll' | 'csr' | 'rotate',
    fallbackErrorKey: string,
  ) => {
    setSubmitting(mode);
    setError(null);
    try {
      const res = await fetch(`${DEVICE_API_BASE}/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        throw new Error(failureKey(res.status));
      }
      await load();
      await loadMappings(selectedDeviceId || enrollDraft.deviceId.trim());
    } catch (err) {
      setError(errorKey(err, fallbackErrorKey));
    } finally {
      setSubmitting(null);
    }
  };

  const submitMapping = async (mode: string, request: () => Promise<void>) => {
    if (!selectedDeviceId) {
      setError('errors.chooseConnector');
      return;
    }
    setMappingBusy(mode);
    setError(null);
    try {
      await request();
      await loadMappings(selectedDeviceId);
      await loadViolations();
    } catch (err) {
      setError(errorKey(err, 'errors.mappingNotSaved'));
    } finally {
      setMappingBusy(null);
    }
  };

  const onEnroll = async (e: FormEvent) => {
    e.preventDefault();
    if (!enrollDraft.deviceId.trim()) {
      setError('errors.nameRequired');
      return;
    }
    await submitJson(
      'enroll',
      {
        deviceId: enrollDraft.deviceId.trim(),
        siteId: enrollDraft.siteId.trim() || undefined,
        cameraId: enrollDraft.cameraId.trim() || undefined,
        status: enrollDraft.status.trim() || undefined,
        fingerprint: enrollDraft.fingerprint.trim() || undefined,
        mqttIdentityEnabled: enrollDraft.mqttIdentityEnabled,
        mqttUsername: enrollDraft.mqttUsername.trim() || undefined,
      },
      'enroll',
      'errors.enrollFailed',
    );
    setEnrollDraft((prev) => ({ ...prev, fingerprint: '' }));
  };

  const onCsr = async (e: FormEvent) => {
    e.preventDefault();
    if (!csrDraft.deviceId.trim() || !csrDraft.csr.trim()) {
      setError('errors.certificateRequestIncomplete');
      return;
    }
    await submitJson(
      'csr',
      {
        deviceId: csrDraft.deviceId.trim(),
        csr: csrDraft.csr.trim(),
      },
      'csr',
      'errors.certificateRequestFailed',
    );
  };

  const onRotate = async (e: FormEvent) => {
    e.preventDefault();
    if (!rotateDraft.deviceId.trim() || !rotateDraft.csr.trim()) {
      setError('errors.renewIncomplete');
      return;
    }
    await submitJson(
      'rotate-cert',
      {
        deviceId: rotateDraft.deviceId.trim(),
        csr: rotateDraft.csr.trim(),
      },
      'rotate',
      'errors.renewFailed',
    );
  };

  const onBootstrapToken = async (e: FormEvent) => {
    e.preventDefault();
    const deviceId = bootstrapDraft.deviceId.trim() || selectedDeviceId.trim();
    if (!deviceId) {
      setError('errors.packageNeedsConnector');
      return;
    }
    setSubmitting('bootstrap');
    setError(null);
    try {
      const ttlMinutes = Number(bootstrapDraft.ttlMinutes.trim() || '10');
      const res = await fetch(`${DEVICE_API_BASE}/bootstrap-token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId,
          ttlMinutes: Number.isFinite(ttlMinutes) ? ttlMinutes : 10,
        }),
      });
      const parsed = (await parseResponseJson(res)) as BootstrapPackageResponse;
      if (!res.ok) {
        throw new Error(failureKey(res.status));
      }
      setBootstrapPackage(parsed.data ?? null);
      setBootstrapDraft((prev) => ({ ...prev, deviceId }));
    } catch (err) {
      setError(errorKey(err, 'errors.packageFailed'));
      setBootstrapPackage(null);
    } finally {
      setSubmitting(null);
    }
  };

  const prepareEnrollmentPackage = (deviceId: string) => {
    setSelectedDeviceId(deviceId);
    setBootstrapDraft((prev) => ({ ...prev, deviceId }));
    setBootstrapPackage(null);
    setError(null);
    requestAnimationFrame(() => {
      document
        .getElementById('device-enrollment-package')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const onDownloadActiveCert = async (deviceId: string) => {
    setDownloadingDeviceId(deviceId);
    setError(null);
    try {
      const res = await fetch(`${DEVICE_API_BASE}/${encodeURIComponent(deviceId)}/certificate`, {
        cache: 'no-store',
      });
      const parsed = (await parseResponseJson(res)) as ActiveCertificateResponse;
      if (!res.ok) {
        throw new Error(failureKey(res.status));
      }
      const cert = parsed.data?.certificatePem?.trim() ?? '';
      if (!cert) {
        throw new Error('errors.noActiveCertificate');
      }
      const chain = parsed.data?.certificateChainPem ?? [];
      downloadTextFile(`${deviceId}-certificate.pem`, `${cert}\n`);
      if (chain.length) {
        downloadTextFile(`${deviceId}-chain.pem`, `${chain.join('\n')}\n`);
      }
    } catch (err) {
      setError(errorKey(err, 'errors.certificateDownloadFailed'));
    } finally {
      setDownloadingDeviceId(null);
    }
  };

  const onRevokeActiveCertificate = async () => {
    if (!selectedDeviceId) {
      setError('errors.chooseConnector');
      return;
    }
    if (!window.confirm(t('confirm.revoke', { name: selectedDeviceId }))) {
      return;
    }
    setDeviceActionBusy('revoke-cert');
    setError(null);
    try {
      const res = await fetch(
        `${DEVICE_API_BASE}/${encodeURIComponent(selectedDeviceId)}/revoke-active-certificate`,
        { method: 'POST' },
      );
      if (!res.ok) {
        throw new Error(failureKey(res.status));
      }
      setBootstrapPackage(null);
      await load();
      await loadMappings(selectedDeviceId);
    } catch (err) {
      setError(errorKey(err, 'errors.revokeFailed'));
    } finally {
      setDeviceActionBusy(null);
    }
  };

  const onDeleteDevice = async () => {
    if (!selectedDeviceId) {
      setError('errors.chooseConnector');
      return;
    }
    const confirmation = window.prompt(t('confirm.remove', { name: selectedDeviceId }), '');
    if (confirmation !== selectedDeviceId) {
      return;
    }
    setDeviceActionBusy('delete-device');
    setError(null);
    try {
      const res = await fetch(`${DEVICE_API_BASE}/${encodeURIComponent(selectedDeviceId)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        throw new Error(failureKey(res.status));
      }
      setBootstrapPackage(null);
      setMappings(null);
      await load();
      await loadViolations();
    } catch (err) {
      setError(errorKey(err, 'errors.removeFailed'));
    } finally {
      setDeviceActionBusy(null);
    }
  };

  const onAddAgentMapping = async () => {
    const nextAgent = agentDraft.trim();
    if (!nextAgent) {
      setError('errors.floorRequired');
      return;
    }
    await submitMapping('add-agent', async () => {
      const res = await fetch(
        `${DEVICE_API_BASE}/${encodeURIComponent(selectedDeviceId)}/mappings/agents`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ agentIds: [nextAgent] }),
        },
      );
      if (!res.ok) throw new Error(failureKey(res.status));
      setAgentDraft('');
    });
  };

  const onAddCameraMapping = async () => {
    const nextCamera = cameraDraft.trim();
    const nextAgent = cameraAgentDraft.trim();
    if (!nextCamera) {
      setError('errors.cameraRequired');
      return;
    }
    if (!nextAgent) {
      setError('errors.cameraFloorRequired');
      return;
    }
    await submitMapping('add-camera', async () => {
      const res = await fetch(
        `${DEVICE_API_BASE}/${encodeURIComponent(selectedDeviceId)}/mappings/cameras`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            cameras: [
              {
                cameraId: nextCamera,
                agentId: nextAgent,
                siteId: cameraSiteDraft.trim() || undefined,
              },
            ],
          }),
        },
      );
      if (!res.ok) throw new Error(failureKey(res.status));
      setCameraDraft('');
      setCameraAgentDraft('');
      setCameraSiteDraft('');
    });
  };

  const onDeleteAgentMapping = async (agentId: string) => {
    await submitMapping(`delete-agent-${agentId}`, async () => {
      const res = await fetch(
        `${DEVICE_API_BASE}/${encodeURIComponent(selectedDeviceId)}/mappings/agents/${encodeURIComponent(
          agentId,
        )}`,
        { method: 'DELETE' },
      );
      if (!res.ok) throw new Error(failureKey(res.status));
    });
  };

  const onDeleteCameraMapping = async (cameraId: string) => {
    await submitMapping(`delete-camera-${cameraId}`, async () => {
      const res = await fetch(
        `${DEVICE_API_BASE}/${encodeURIComponent(selectedDeviceId)}/mappings/cameras/${encodeURIComponent(
          cameraId,
        )}`,
        { method: 'DELETE' },
      );
      if (!res.ok) throw new Error(failureKey(res.status));
    });
  };

  const onResolve = async () => {
    const request = ++resolveRequest.current;
    setResolveResult(null);
    if (!resolveAgentId.trim() && !resolveCameraId.trim()) {
      setError('errors.checkNeedsInput');
      setResolveLoading(false);
      return;
    }
    setResolveLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (resolveAgentId.trim()) params.set('agentId', resolveAgentId.trim());
      if (resolveCameraId.trim()) params.set('cameraId', resolveCameraId.trim());
      const res = await fetch(`${DEVICE_API_BASE}/mappings/resolve?${params.toString()}`, {
        cache: 'no-store',
      });
      const parsed = (await parseResponseJson(res)) as MappingResolveResponse;
      if (request !== resolveRequest.current) return;
      if (!res.ok) throw new Error(failureKey(res.status));
      if (
        !Array.isArray(parsed.data) ||
        parsed.data.some(
          (row) =>
            !row ||
            typeof row.deviceId !== 'string' ||
            !row.deviceId.trim() ||
            (row.status !== undefined && typeof row.status !== 'string'),
        )
      ) {
        throw new Error('errors.checkFailed');
      }
      setResolveResult(parsed.data);
    } catch (err) {
      if (request === resolveRequest.current) setError(errorKey(err, 'errors.checkFailed'));
    } finally {
      if (request === resolveRequest.current) setResolveLoading(false);
    }
  };

  return (
    <section className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6 sm:py-16">
      <header>
        <h1 className="text-3xl font-bold tracking-tight">{t('page.title')}</h1>
        <p className="text-muted-foreground">{t('page.description')}</p>
      </header>

      <div className="bg-card rounded-xl border p-4">
        <h2 className="font-semibold">{t('setup.title')}</h2>
        <p className="text-muted-foreground mt-1 text-sm">{t('setup.description')}</p>
        <pre className="bg-muted/30 mt-3 overflow-auto rounded-md p-3 text-xs">
          {`openssl genrsa -out cam-gw-01.key 2048
openssl req -new -key cam-gw-01.key -out cam-gw-01.csr \\
  -subj "/CN=cam-gw-01/O=Veyviz"
cat cam-gw-01.csr`}
        </pre>
      </div>

      {error && (
        <div className="rounded-md border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          {t(error)}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-4">
        <form onSubmit={onEnroll} className="bg-card space-y-3 rounded-xl border p-4">
          <h2 className="font-semibold">{t('enroll.title')}</h2>
          <Input
            placeholder={t('enroll.namePlaceholder')}
            value={enrollDraft.deviceId}
            onChange={(e) => setEnrollDraft((prev) => ({ ...prev, deviceId: e.target.value }))}
          />
          <Input
            placeholder={t('enroll.sitePlaceholder')}
            value={enrollDraft.siteId}
            onChange={(e) => setEnrollDraft((prev) => ({ ...prev, siteId: e.target.value }))}
          />
          <Input
            placeholder={t('enroll.cameraPlaceholder')}
            value={enrollDraft.cameraId}
            onChange={(e) => setEnrollDraft((prev) => ({ ...prev, cameraId: e.target.value }))}
          />
          <Input
            placeholder={t('enroll.statusPlaceholder')}
            value={enrollDraft.status}
            onChange={(e) => setEnrollDraft((prev) => ({ ...prev, status: e.target.value }))}
          />
          <Input
            placeholder={t('enroll.checkCodePlaceholder')}
            value={enrollDraft.fingerprint}
            onChange={(e) => setEnrollDraft((prev) => ({ ...prev, fingerprint: e.target.value }))}
          />
          <Input
            placeholder={t('enroll.messagingNamePlaceholder')}
            value={enrollDraft.mqttUsername}
            onChange={(e) => setEnrollDraft((prev) => ({ ...prev, mqttUsername: e.target.value }))}
          />
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={enrollDraft.mqttIdentityEnabled}
              onChange={(e) =>
                setEnrollDraft((prev) => ({
                  ...prev,
                  mqttIdentityEnabled: e.target.checked,
                }))
              }
            />
            {t('enroll.messagingToggle')}
          </label>
          <p className="text-muted-foreground text-xs">{t('enroll.messagingHelp')}</p>
          <Button type="submit" disabled={submitting === 'enroll'}>
            {submitting === 'enroll' ? t('enroll.submitting') : t('enroll.submit')}
          </Button>
        </form>

        <form onSubmit={onCsr} className="bg-card space-y-3 rounded-xl border p-4">
          <h2 className="font-semibold">{t('certificate.requestTitle')}</h2>
          <Input
            placeholder={t('certificate.namePlaceholder')}
            value={csrDraft.deviceId}
            onChange={(e) => setCsrDraft((prev) => ({ ...prev, deviceId: e.target.value }))}
          />
          <textarea
            className="border-border/60 bg-background h-36 w-full rounded-md border p-2 text-sm"
            placeholder={t('certificate.requestPlaceholder')}
            value={csrDraft.csr}
            onChange={(e) => setCsrDraft((prev) => ({ ...prev, csr: e.target.value }))}
          />
          <Button type="submit" disabled={submitting === 'csr'}>
            {submitting === 'csr'
              ? t('certificate.requestSubmitting')
              : t('certificate.requestSubmit')}
          </Button>
        </form>

        <form onSubmit={onRotate} className="bg-card space-y-3 rounded-xl border p-4">
          <h2 className="font-semibold">{t('certificate.renewTitle')}</h2>
          <Input
            placeholder={t('certificate.namePlaceholder')}
            value={rotateDraft.deviceId}
            onChange={(e) => setRotateDraft((prev) => ({ ...prev, deviceId: e.target.value }))}
          />
          <textarea
            className="border-border/60 bg-background h-36 w-full rounded-md border p-2 text-sm"
            placeholder={t('certificate.renewPlaceholder')}
            value={rotateDraft.csr}
            onChange={(e) => setRotateDraft((prev) => ({ ...prev, csr: e.target.value }))}
          />
          <Button type="submit" disabled={submitting === 'rotate'}>
            {submitting === 'rotate'
              ? t('certificate.renewSubmitting')
              : t('certificate.renewSubmit')}
          </Button>
        </form>

        <form
          id="device-enrollment-package"
          onSubmit={onBootstrapToken}
          className="bg-card space-y-3 rounded-xl border p-4"
        >
          <h2 className="font-semibold">{t('enrollment.title')}</h2>
          <Input
            placeholder={t('enrollment.namePlaceholder')}
            value={bootstrapDraft.deviceId}
            onChange={(e) => setBootstrapDraft((prev) => ({ ...prev, deviceId: e.target.value }))}
          />
          <Input
            placeholder={t('enrollment.minutesPlaceholder')}
            value={bootstrapDraft.ttlMinutes}
            onChange={(e) => setBootstrapDraft((prev) => ({ ...prev, ttlMinutes: e.target.value }))}
          />
          <p className="text-muted-foreground text-xs">{t('enrollment.recoveryDescription')}</p>
          <Button type="submit" disabled={submitting === 'bootstrap'}>
            {submitting === 'bootstrap' ? t('enrollment.submitting') : t('enrollment.submit')}
          </Button>
        </form>
      </div>

      {bootstrapPackage && (
        <div className="bg-card space-y-3 rounded-xl border p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h2 className="font-semibold">{t('enrollment.latestTitle')}</h2>
              <p className="text-muted-foreground mt-1 text-sm">
                {t('enrollment.latestDescription')}
              </p>
            </div>
            <Button
              variant="outline"
              type="button"
              onClick={() =>
                downloadTextFile(
                  `${bootstrapPackage.deviceId || 'connector'}-enrollment-package.json`,
                  `${JSON.stringify(bootstrapPackage, null, 2)}\n`,
                  'application/json;charset=utf-8',
                )
              }
            >
              {t('enrollment.download')}
            </Button>
          </div>
          <div className="text-muted-foreground grid gap-2 text-sm sm:grid-cols-2">
            <div>
              {t('enrollment.connectorLabel')}: {bootstrapPackage.deviceId || t('list.notSet')}
            </div>
            <div>
              {t('enrollment.expiresLabel')}:{' '}
              {bootstrapPackage.expiresAt
                ? new Date(bootstrapPackage.expiresAt).toLocaleString()
                : t('list.notSet')}
            </div>
            <div>
              {t('enrollment.setupAddressLabel')}:{' '}
              {bootstrapPackage.bootstrapEndpoint || t('list.notSet')}
            </div>
            <div>
              {t('enrollment.streamAddressLabel')}:{' '}
              {bootstrapPackage.publishTicketEndpoint || t('list.notSet')}
            </div>
            <div>
              {t('enrollment.camerasLabel')}:{' '}
              {Array.isArray(bootstrapPackage.mappedCameras)
                ? bootstrapPackage.mappedCameras.length
                : 0}
            </div>
          </div>
          <p className="text-muted-foreground text-xs">{t('enrollment.fileContentsHelp')}</p>
          <pre className="bg-muted/30 overflow-auto rounded-md p-3 text-xs">
            {JSON.stringify(bootstrapPackage, null, 2)}
          </pre>
        </div>
      )}

      <div className="bg-card rounded-xl border">
        <div className="flex flex-col gap-3 border-b px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="font-semibold">{t('list.title')}</h2>
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
            {loading ? t('list.refreshing') : t('list.refresh')}
          </Button>
        </div>
        <div className="space-y-3 p-4 sm:hidden">
          {tableRows.length === 0 ? (
            <div className="text-muted-foreground rounded-lg border border-dashed px-4 py-6 text-sm">
              {loading ? t('list.loading') : t('list.empty')}
            </div>
          ) : (
            tableRows.map((row) => (
              <div
                key={row.deviceId}
                className={`rounded-lg border p-4 ${selectedDeviceId === row.deviceId ? 'border-primary/40 bg-primary/5' : 'border-border'}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <button
                      className="font-medium hover:underline"
                      onClick={() => setSelectedDeviceId(row.deviceId)}
                      type="button"
                    >
                      {row.deviceId}
                    </button>
                    <div className="text-muted-foreground mt-1 text-xs">
                      {t('list.statusLabel')}:{' '}
                      <span className="capitalize">{row.status || t('list.notSet')}</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => prepareEnrollmentPackage(row.deviceId)}
                    >
                      {t('actions.prepareEnrollment')}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void onDownloadActiveCert(row.deviceId)}
                      disabled={downloadingDeviceId === row.deviceId}
                    >
                      {downloadingDeviceId === row.deviceId
                        ? t('list.downloading')
                        : t('list.downloadCertificateShort')}
                    </Button>
                  </div>
                </div>
                <div className="text-muted-foreground mt-3 grid grid-cols-1 gap-2 text-sm">
                  <div>
                    {t('list.siteLabel')}: {row.siteId || t('list.notSet')}
                  </div>
                  <div>
                    {t('list.cameraLabel')}: {row.cameraId || t('list.notSet')}
                  </div>
                  <div>
                    {t('list.lastSeenLabel')}: {row.lastSeenLabel || t('list.neverSeen')}
                  </div>
                  <div>
                    {t('list.messagingLabel')}:{' '}
                    {row.mqttIdentityEnabled === false ? t('list.messagingOff') : row.deviceId}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
        <div className="hidden overflow-x-auto sm:block">
          <table className="divide-border min-w-full divide-y">
            <thead className="bg-muted/50">
              <tr>
                <th className="text-muted-foreground px-4 py-3 text-left text-sm font-semibold">
                  {t('list.columnName')}
                </th>
                <th className="text-muted-foreground px-4 py-3 text-left text-sm font-semibold">
                  {t('list.columnStatus')}
                </th>
                <th className="text-muted-foreground px-4 py-3 text-left text-sm font-semibold">
                  {t('list.columnSite')}
                </th>
                <th className="text-muted-foreground px-4 py-3 text-left text-sm font-semibold">
                  {t('list.columnCamera')}
                </th>
                <th className="text-muted-foreground px-4 py-3 text-left text-sm font-semibold">
                  {t('list.columnLastSeen')}
                </th>
                <th className="text-muted-foreground px-4 py-3 text-left text-sm font-semibold">
                  {t('list.columnMessaging')}
                </th>
                <th className="text-muted-foreground px-4 py-3 text-left text-sm font-semibold">
                  {t('list.columnCertificate')}
                </th>
              </tr>
            </thead>
            <tbody className="divide-border divide-y">
              {tableRows.length === 0 ? (
                <tr>
                  <td className="text-muted-foreground px-4 py-4 text-sm" colSpan={7}>
                    {loading ? t('list.loading') : t('list.empty')}
                  </td>
                </tr>
              ) : (
                tableRows.map((row) => (
                  <tr
                    key={row.deviceId}
                    className={`${selectedDeviceId === row.deviceId ? 'bg-muted/20' : ''} cursor-pointer`}
                    onClick={() => setSelectedDeviceId(row.deviceId)}
                  >
                    <td className="px-4 py-3 text-sm font-medium">
                      <button
                        className="hover:underline"
                        onClick={(event) => {
                          event.stopPropagation();
                          setSelectedDeviceId(row.deviceId);
                        }}
                        type="button"
                      >
                        {row.deviceId}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-sm capitalize">
                      {row.status || t('list.notSet')}
                    </td>
                    <td className="px-4 py-3 text-sm">{row.siteId || t('list.notSet')}</td>
                    <td className="px-4 py-3 text-sm">{row.cameraId || t('list.notSet')}</td>
                    <td className="text-muted-foreground px-4 py-3 text-sm">
                      {row.lastSeenLabel || t('list.neverSeen')}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {row.mqttIdentityEnabled === false ? t('list.messagingOff') : row.deviceId}
                    </td>
                    <td className="px-4 py-3 text-sm">
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={(event) => {
                            event.stopPropagation();
                            prepareEnrollmentPackage(row.deviceId);
                          }}
                        >
                          {t('actions.generateEnrollmentPackage')}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={(event) => {
                            event.stopPropagation();
                            void onDownloadActiveCert(row.deviceId);
                          }}
                          disabled={downloadingDeviceId === row.deviceId}
                        >
                          {downloadingDeviceId === row.deviceId
                            ? t('list.downloading')
                            : t('list.downloadCertificate')}
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="bg-card space-y-4 rounded-xl border p-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="font-semibold">{t('mapping.title')}</h2>
          <div className="flex flex-col gap-2 sm:items-end">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <label className="text-muted-foreground text-xs" htmlFor="device-action-target">
                {t('mapping.targetLabel')}
              </label>
              <select
                id="device-action-target"
                className="border-input bg-background ring-offset-background focus-visible:ring-ring h-10 min-w-[220px] rounded-md border px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2"
                value={selectedDeviceId}
                onChange={(event) => setSelectedDeviceId(event.target.value)}
              >
                <option value="">{t('mapping.selectPlaceholder')}</option>
                {rows.map((row) => (
                  <option key={row.deviceId} value={row.deviceId}>
                    {row.deviceId}
                  </option>
                ))}
              </select>
            </div>
            <div className="text-muted-foreground text-xs">
              {selectedDeviceId
                ? t('mapping.selected', { name: selectedDeviceId })
                : t('mapping.chooseHint')}
            </div>
            {selectedDeviceId ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void onRevokeActiveCertificate()}
                  disabled={Boolean(deviceActionBusy)}
                >
                  {deviceActionBusy === 'revoke-cert'
                    ? t('actions.revoking')
                    : t('actions.revokeCertificate')}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void onDeleteDevice()}
                  disabled={Boolean(deviceActionBusy)}
                >
                  {deviceActionBusy === 'delete-device'
                    ? t('actions.removing')
                    : t('actions.removeConnector')}
                </Button>
              </div>
            ) : null}
          </div>
        </div>
        {mappingsLoading ? (
          <p className="text-muted-foreground text-sm">{t('mapping.loading')}</p>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-3 rounded-lg border p-3">
              <h3 className="text-sm font-semibold">{t('mapping.floorsTitle')}</h3>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  placeholder={t('mapping.floorPlaceholder')}
                  value={agentDraft}
                  onChange={(e) => setAgentDraft(e.target.value)}
                />
                <Button
                  onClick={() => void onAddAgentMapping()}
                  disabled={!selectedDeviceId || mappingBusy === 'add-agent'}
                  className="sm:self-start"
                >
                  {mappingBusy === 'add-agent' ? t('mapping.adding') : t('mapping.add')}
                </Button>
              </div>
              <div className="space-y-2">
                {mappingAgents.length === 0 ? (
                  <p className="text-muted-foreground text-xs">{t('mapping.noFloors')}</p>
                ) : (
                  mappingAgents.map((agentId) => (
                    <div
                      key={agentId}
                      className="flex flex-col gap-2 text-sm sm:flex-row sm:items-center sm:justify-between"
                    >
                      <span>{agentId}</span>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void onDeleteAgentMapping(agentId)}
                        disabled={Boolean(mappingBusy)}
                      >
                        {t('actions.remove')}
                      </Button>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="space-y-3 rounded-lg border p-3">
              <h3 className="text-sm font-semibold">{t('mapping.camerasTitle')}</h3>
              <Input
                placeholder={t('mapping.cameraPlaceholder')}
                value={cameraDraft}
                onChange={(e) => setCameraDraft(e.target.value)}
              />
              <div className="grid gap-2 md:grid-cols-2">
                <Input
                  placeholder={t('mapping.cameraFloorPlaceholder')}
                  value={cameraAgentDraft}
                  onChange={(e) => setCameraAgentDraft(e.target.value)}
                />
                <Input
                  placeholder={t('mapping.cameraSitePlaceholder')}
                  value={cameraSiteDraft}
                  onChange={(e) => setCameraSiteDraft(e.target.value)}
                />
              </div>
              <Button
                onClick={() => void onAddCameraMapping()}
                disabled={!selectedDeviceId || mappingBusy === 'add-camera'}
                className="w-full sm:w-auto"
              >
                {mappingBusy === 'add-camera' ? t('mapping.addingCamera') : t('mapping.addCamera')}
              </Button>
              <div className="space-y-2">
                {mappingCameras.length === 0 ? (
                  <p className="text-muted-foreground text-xs">{t('mapping.noCameras')}</p>
                ) : (
                  mappingCameras.map((row) => (
                    <div key={row.cameraId} className="space-y-1 rounded-md border p-2 text-sm">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <span>{row.cameraId}</span>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void onDeleteCameraMapping(row.cameraId)}
                          disabled={Boolean(mappingBusy)}
                        >
                          {t('actions.remove')}
                        </Button>
                      </div>
                      <div className="text-muted-foreground text-xs">
                        {t('mapping.cameraDetail', {
                          floor: row.agentId || t('list.notSet'),
                          site: row.siteId || t('list.notSet'),
                        })}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="bg-card space-y-3 rounded-xl border p-4">
        <h2 className="font-semibold">{t('check.title')}</h2>
        <p className="text-muted-foreground text-sm">{t('check.description')}</p>
        <div className="grid gap-2 md:grid-cols-3">
          <Input
            placeholder={t('check.floorPlaceholder')}
            value={resolveAgentId}
            disabled={resolveLoading}
            onChange={(e) => {
              resolveRequest.current += 1;
              setResolveAgentId(e.target.value);
              setResolveResult(null);
              setResolveLoading(false);
            }}
          />
          <Input
            placeholder={t('check.cameraPlaceholder')}
            value={resolveCameraId}
            disabled={resolveLoading}
            onChange={(e) => {
              resolveRequest.current += 1;
              setResolveCameraId(e.target.value);
              setResolveResult(null);
              setResolveLoading(false);
            }}
          />
          <Button
            onClick={() => void onResolve()}
            disabled={resolveLoading}
            className="w-full md:w-auto"
          >
            {resolveLoading ? t('check.running') : t('check.run')}
          </Button>
        </div>
        {resolveResult &&
          (resolveResult.length === 0 ? (
            <p className="text-muted-foreground text-sm">{t('check.none')}</p>
          ) : (
            <div className="space-y-1 text-sm">
              <p className="font-medium">{t('check.allowed')}</p>
              <ul className="text-muted-foreground list-disc space-y-1 pl-5">
                {resolveResult.map((row) => (
                  <li key={row.deviceId}>
                    {row.deviceId} · {t('list.statusLabel')}: {row.status || t('list.notSet')}
                  </li>
                ))}
              </ul>
            </div>
          ))}
      </div>

      <div className="bg-card space-y-3 rounded-xl border p-4">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">{t('attempts.title')}</h2>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void loadViolations()}
            disabled={violationsLoading}
          >
            {violationsLoading ? t('attempts.refreshing') : t('attempts.refresh')}
          </Button>
        </div>
        <div className="space-y-2">
          {violationRows.length === 0 ? (
            <p className="text-muted-foreground text-sm">{t('attempts.empty')}</p>
          ) : (
            violationRows.map((row, index) => (
              <div
                key={`${row.createdAt || 'na'}-${index}`}
                className="rounded-md border p-3 text-sm"
              >
                <div className="font-medium">
                  {row.decision === 'deny' ? t('attempts.blocked') : t('attempts.allowed')}
                </div>
                <div className="text-muted-foreground text-xs">
                  {t('attempts.detail', {
                    time: row.createdAt
                      ? new Date(row.createdAt).toLocaleString()
                      : t('attempts.timeUnknown'),
                    connector: t('attempts.connectorUnknown'),
                  })}
                </div>
                <div className="text-muted-foreground mt-1 text-xs">
                  {t('attempts.reason', {
                    reason: deviceReasonMessage(row.reason, locale),
                  })}
                </div>
                <details className="text-muted-foreground mt-2 text-xs">
                  <summary>{locale.startsWith('ar') ? 'تفاصيل استكشاف الأخطاء' : 'Troubleshooting details'}</summary>
                  <dl className="mt-1 break-all">
                    <dt>{locale.startsWith('ar') ? 'مرجع الموصل' : 'Connector reference'}</dt><dd>{row.actorId || '—'}</dd>
                    <dt>{locale.startsWith('ar') ? 'رمز السبب' : 'Reason code'}</dt><dd>{row.reason || '—'}</dd>
                  </dl>
                </details>
              </div>
            ))
          )}
        </div>
      </div>
    </section>
  );
}
