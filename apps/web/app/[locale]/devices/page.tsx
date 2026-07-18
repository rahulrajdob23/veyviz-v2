'use client';

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { useSession } from 'next-auth/react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { AccessDeniedState } from '@/components/access-denied-state';
import { DEVICES_NAV_ACCESS, hasAccess } from '@/lib/access-control';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { useTranslations } from 'next-intl';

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
  data?: {
    query?: {
      agentId?: string;
      cameraId?: string;
    };
    allowedDeviceIds?: string[];
    agentBindings?: Array<{ deviceId: string; agentId: string }>;
    cameraBindings?: Array<{
      deviceId: string;
      cameraId: string;
      agentId?: string;
      siteId?: string;
    }>;
  };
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

function pretty(value: unknown) {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

async function parseResponseJson(res: Response) {
  const text = await res.text();
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

export default function DevicesPage() {
  const { status } = useSession();
  const { access, loading: accessLoading } = useEffectiveAccess();
  const canAccessDevices = hasAccess(access, DEVICES_NAV_ACCESS);

  if (status === 'loading' || accessLoading) {
    return null;
  }

  if (status === 'authenticated' && !canAccessDevices) {
    return (
      <AccessDeniedState
        title="Devices Access Denied"
        message="Your account does not have the permissions required to manage device identity or certificates."
        actionLabel="Return to dashboard"
        actionHref="/"
      />
    );
  }

  return <AuthorizedDevicesPage />;
}

function AuthorizedDevicesPage() {
  const t = useTranslations('settings.devices');
  const [rows, setRows] = useState<DeviceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string>('');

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

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${DEVICE_API_BASE}?limit=200`, { cache: 'no-store' });
      if (!res.ok) {
        throw new Error(`Device list failed (${res.status})`);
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
      setError(err instanceof Error ? err.message : 'Failed to load devices');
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
        throw new Error(pretty(parsed));
      }
      setMappings(parsed.data ?? { deviceId, agents: [], cameras: [] });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load mappings');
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
        throw new Error(pretty(parsed));
      }
      setViolationRows(Array.isArray(parsed.data) ? parsed.data : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load mapping violations');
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
        lastSeenLabel: row.lastSeen ? new Date(row.lastSeen).toLocaleString() : '-',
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
  ) => {
    setSubmitting(mode);
    setError(null);
    try {
      const res = await fetch(`${DEVICE_API_BASE}/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const parsed = await parseResponseJson(res);
      if (!res.ok) {
        throw new Error(pretty(parsed));
      }
      setResult(pretty(parsed));
      await load();
      await loadMappings(selectedDeviceId || enrollDraft.deviceId.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setSubmitting(null);
    }
  };

  const submitMapping = async (mode: string, request: () => Promise<void>) => {
    if (!selectedDeviceId) {
      setError('Select a device first');
      return;
    }
    setMappingBusy(mode);
    setError(null);
    try {
      await request();
      await loadMappings(selectedDeviceId);
      await loadViolations();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Mapping request failed');
    } finally {
      setMappingBusy(null);
    }
  };

  const onEnroll = async (e: FormEvent) => {
    e.preventDefault();
    if (!enrollDraft.deviceId.trim()) {
      setError('deviceId is required for enroll');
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
    );
    setEnrollDraft((prev) => ({ ...prev, fingerprint: '' }));
  };

  const onCsr = async (e: FormEvent) => {
    e.preventDefault();
    if (!csrDraft.deviceId.trim() || !csrDraft.csr.trim()) {
      setError('deviceId and csr are required for CSR submit');
      return;
    }
    await submitJson(
      'csr',
      {
        deviceId: csrDraft.deviceId.trim(),
        csr: csrDraft.csr.trim(),
      },
      'csr',
    );
  };

  const onRotate = async (e: FormEvent) => {
    e.preventDefault();
    if (!rotateDraft.deviceId.trim() || !rotateDraft.csr.trim()) {
      setError('deviceId and csr are required for cert rotation');
      return;
    }
    await submitJson(
      'rotate-cert',
      {
        deviceId: rotateDraft.deviceId.trim(),
        csr: rotateDraft.csr.trim(),
      },
      'rotate',
    );
  };

  const onBootstrapToken = async (e: FormEvent) => {
    e.preventDefault();
    const deviceId = bootstrapDraft.deviceId.trim() || selectedDeviceId.trim();
    if (!deviceId) {
      setError('deviceId is required to create enrollment package');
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
        throw new Error(pretty(parsed));
      }
      setBootstrapPackage(parsed.data ?? null);
      setBootstrapDraft((prev) => ({ ...prev, deviceId }));
      setResult(pretty(parsed));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate enrollment package');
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

  const downloadTextFile = (
    filename: string,
    content: string,
    mime = 'text/plain;charset=utf-8',
  ) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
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
        throw new Error(pretty(parsed));
      }
      const cert = parsed.data?.certificatePem?.trim() ?? '';
      if (!cert) {
        throw new Error('Active certificate PEM is missing in response');
      }
      const chain = parsed.data?.certificateChainPem ?? [];
      downloadTextFile(`${deviceId}-certificate.pem`, `${cert}\n`);
      if (chain.length) {
        downloadTextFile(`${deviceId}-chain.pem`, `${chain.join('\n')}\n`);
      }
      setResult(pretty(parsed));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to download certificate');
    } finally {
      setDownloadingDeviceId(null);
    }
  };

  const onRevokeActiveCertificate = async () => {
    if (!selectedDeviceId) {
      setError('Select a device first');
      return;
    }
    if (!window.confirm(`Revoke the active certificate for ${selectedDeviceId}?`)) {
      return;
    }
    setDeviceActionBusy('revoke-cert');
    setError(null);
    try {
      const res = await fetch(
        `${DEVICE_API_BASE}/${encodeURIComponent(selectedDeviceId)}/revoke-active-certificate`,
        { method: 'POST' },
      );
      const parsed = await parseResponseJson(res);
      if (!res.ok) {
        throw new Error(pretty(parsed));
      }
      setResult(pretty(parsed));
      setBootstrapPackage(null);
      await load();
      await loadMappings(selectedDeviceId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke active certificate');
    } finally {
      setDeviceActionBusy(null);
    }
  };

  const onDeleteDevice = async () => {
    if (!selectedDeviceId) {
      setError('Select a device first');
      return;
    }
    const confirmation = window.prompt(
      `Type ${selectedDeviceId} to permanently delete this device and its certificates, bootstrap tokens, mappings, and runtime IAM bindings.`,
      '',
    );
    if (confirmation !== selectedDeviceId) {
      return;
    }
    setDeviceActionBusy('delete-device');
    setError(null);
    try {
      const res = await fetch(`${DEVICE_API_BASE}/${encodeURIComponent(selectedDeviceId)}`, {
        method: 'DELETE',
      });
      const parsed = await parseResponseJson(res);
      if (!res.ok) {
        throw new Error(pretty(parsed));
      }
      setResult(pretty(parsed));
      setBootstrapPackage(null);
      setMappings(null);
      await load();
      await loadViolations();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete device');
    } finally {
      setDeviceActionBusy(null);
    }
  };

  const onAddAgentMapping = async () => {
    const nextAgent = agentDraft.trim();
    if (!nextAgent) {
      setError('agentId is required');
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
      const parsed = await parseResponseJson(res);
      if (!res.ok) throw new Error(pretty(parsed));
      setResult(pretty(parsed));
      setAgentDraft('');
    });
  };

  const onAddCameraMapping = async () => {
    const nextCamera = cameraDraft.trim();
    const nextAgent = cameraAgentDraft.trim();
    if (!nextCamera) {
      setError('cameraId is required');
      return;
    }
    if (!nextAgent) {
      setError('agentId is required for camera mapping');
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
      const parsed = await parseResponseJson(res);
      if (!res.ok) throw new Error(pretty(parsed));
      setResult(pretty(parsed));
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
      const parsed = await parseResponseJson(res);
      if (!res.ok) throw new Error(pretty(parsed));
      setResult(pretty(parsed));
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
      const parsed = await parseResponseJson(res);
      if (!res.ok) throw new Error(pretty(parsed));
      setResult(pretty(parsed));
    });
  };

  const onResolve = async () => {
    if (!resolveAgentId.trim() && !resolveCameraId.trim()) {
      setError('Enter agentId or cameraId for resolve');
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
      if (!res.ok) throw new Error(pretty(parsed));
      setResolveResult(parsed.data ?? null);
      setResult(pretty(parsed));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Resolve failed');
    } finally {
      setResolveLoading(false);
    }
  };

  return (
    <section className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6 sm:py-16">
      <header>
        <h1 className="text-3xl font-bold tracking-tight">Devices</h1>
        <p className="text-muted-foreground">
          Manage device identity lifecycle, ownership mapping, and ingest policy audit.
        </p>
      </header>

      <div className="bg-card rounded-xl border p-4">
        <h2 className="font-semibold">First-run bootstrap and manual fallback</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          Preferred path: enroll the device, generate one enrollment package below, embed that
          package into a locked connector build, and let the connector create its own key, CSR, and
          first certificate on startup. Manual CSR submission remains available only as an advanced
          recovery path.
        </p>
        <pre className="bg-muted/30 mt-3 overflow-auto rounded-md p-3 text-xs">
          {`# Manual fallback only: generate a CSR on the device machine
openssl genrsa -out cam-gw-01.key 2048
openssl req -new -key cam-gw-01.key -out cam-gw-01.csr \\
  -subj "/CN=cam-gw-01/O=Veyviz"
cat cam-gw-01.csr`}
        </pre>
      </div>

      {error && (
        <div className="rounded-md border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          {error}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-4">
        <form onSubmit={onEnroll} className="bg-card space-y-3 rounded-xl border p-4">
          <h2 className="font-semibold">Enroll Device</h2>
          <Input
            placeholder="deviceId (required)"
            value={enrollDraft.deviceId}
            onChange={(e) => setEnrollDraft((prev) => ({ ...prev, deviceId: e.target.value }))}
          />
          <Input
            placeholder="siteId (optional)"
            value={enrollDraft.siteId}
            onChange={(e) => setEnrollDraft((prev) => ({ ...prev, siteId: e.target.value }))}
          />
          <Input
            placeholder="cameraId (optional)"
            value={enrollDraft.cameraId}
            onChange={(e) => setEnrollDraft((prev) => ({ ...prev, cameraId: e.target.value }))}
          />
          <Input
            placeholder="status (default active)"
            value={enrollDraft.status}
            onChange={(e) => setEnrollDraft((prev) => ({ ...prev, status: e.target.value }))}
          />
          <Input
            placeholder="fingerprint (optional)"
            value={enrollDraft.fingerprint}
            onChange={(e) => setEnrollDraft((prev) => ({ ...prev, fingerprint: e.target.value }))}
          />
          <Input
            placeholder="mqtt username (optional; must match deviceId for mTLS)"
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
            Enable MQTT identity controls for this device
          </label>
          <p className="text-muted-foreground text-xs">
            MQTT broker identity is derived from the device certificate and must match{' '}
            <code>deviceId</code>.
          </p>
          <Button type="submit" disabled={submitting === 'enroll'}>
            {submitting === 'enroll' ? 'Saving...' : 'Enroll'}
          </Button>
        </form>

        <form onSubmit={onCsr} className="bg-card space-y-3 rounded-xl border p-4">
          <h2 className="font-semibold">Submit CSR</h2>
          <Input
            placeholder="deviceId (required)"
            value={csrDraft.deviceId}
            onChange={(e) => setCsrDraft((prev) => ({ ...prev, deviceId: e.target.value }))}
          />
          <textarea
            className="border-border/60 bg-background h-36 w-full rounded-md border p-2 text-sm"
            placeholder="CSR content (required)"
            value={csrDraft.csr}
            onChange={(e) => setCsrDraft((prev) => ({ ...prev, csr: e.target.value }))}
          />
          <Button type="submit" disabled={submitting === 'csr'}>
            {submitting === 'csr' ? 'Submitting...' : 'Submit CSR'}
          </Button>
        </form>

        <form onSubmit={onRotate} className="bg-card space-y-3 rounded-xl border p-4">
          <h2 className="font-semibold">Rotate Certificate</h2>
          <Input
            placeholder="deviceId (required)"
            value={rotateDraft.deviceId}
            onChange={(e) => setRotateDraft((prev) => ({ ...prev, deviceId: e.target.value }))}
          />
          <textarea
            className="border-border/60 bg-background h-36 w-full rounded-md border p-2 text-sm"
            placeholder="New CSR content (required)"
            value={rotateDraft.csr}
            onChange={(e) => setRotateDraft((prev) => ({ ...prev, csr: e.target.value }))}
          />
          <Button type="submit" disabled={submitting === 'rotate'}>
            {submitting === 'rotate' ? 'Rotating...' : 'Rotate'}
          </Button>
        </form>

        <form
          id="device-enrollment-package"
          onSubmit={onBootstrapToken}
          className="bg-card space-y-3 rounded-xl border p-4"
        >
          <h2 className="font-semibold">Generate Enrollment Package</h2>
          <Input
            placeholder="deviceId (defaults to selected device)"
            value={bootstrapDraft.deviceId}
            onChange={(e) => setBootstrapDraft((prev) => ({ ...prev, deviceId: e.target.value }))}
          />
          <Input
            placeholder="ttlMinutes (default 10)"
            value={bootstrapDraft.ttlMinutes}
            onChange={(e) => setBootstrapDraft((prev) => ({ ...prev, ttlMinutes: e.target.value }))}
          />
          <p className="text-muted-foreground text-xs">{t('enrollment.recoveryDescription')}</p>
          <Button type="submit" disabled={submitting === 'bootstrap'}>
            {submitting === 'bootstrap' ? 'Generating...' : 'Generate Package'}
          </Button>
        </form>
      </div>

      {bootstrapPackage && (
        <div className="bg-card space-y-3 rounded-xl border p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h2 className="font-semibold">Latest Enrollment Package</h2>
              <p className="text-muted-foreground mt-1 text-sm">
                Save this JSON once. The bootstrap token is not re-readable later.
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
              Download JSON
            </Button>
          </div>
          <div className="text-muted-foreground grid gap-2 text-sm sm:grid-cols-2">
            <div>Device: {bootstrapPackage.deviceId ?? '-'}</div>
            <div>
              Expires:{' '}
              {bootstrapPackage.expiresAt
                ? new Date(bootstrapPackage.expiresAt).toLocaleString()
                : '-'}
            </div>
            <div>Bootstrap endpoint: {bootstrapPackage.bootstrapEndpoint ?? '-'}</div>
            <div>Publish-ticket endpoint: {bootstrapPackage.publishTicketEndpoint ?? '-'}</div>
            <div>
              Mapped cameras:{' '}
              {Array.isArray(bootstrapPackage.mappedCameras)
                ? bootstrapPackage.mappedCameras.length
                : 0}
            </div>
          </div>
          <pre className="bg-muted/30 overflow-auto rounded-md p-3 text-xs">
            {JSON.stringify(bootstrapPackage, null, 2)}
          </pre>
        </div>
      )}

      <div className="bg-card rounded-xl border">
        <div className="flex flex-col gap-3 border-b px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="font-semibold">Enrolled Devices</h2>
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
            {loading ? 'Refreshing...' : 'Refresh'}
          </Button>
        </div>
        <div className="space-y-3 p-4 sm:hidden">
          {tableRows.length === 0 ? (
            <div className="text-muted-foreground rounded-lg border border-dashed px-4 py-6 text-sm">
              {loading ? 'Loading devices...' : 'No devices enrolled yet.'}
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
                      Status: <span className="capitalize">{row.status ?? '-'}</span>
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
                      {downloadingDeviceId === row.deviceId ? 'Downloading...' : 'Cert'}
                    </Button>
                  </div>
                </div>
                <div className="text-muted-foreground mt-3 grid grid-cols-1 gap-2 text-sm">
                  <div>Site: {row.siteId ?? '-'}</div>
                  <div>Camera: {row.cameraId ?? '-'}</div>
                  <div>Last seen: {row.lastSeenLabel}</div>
                  <div>
                    MQTT identity: {row.mqttIdentityEnabled === false ? 'disabled' : row.deviceId}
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
                  Device
                </th>
                <th className="text-muted-foreground px-4 py-3 text-left text-sm font-semibold">
                  Status
                </th>
                <th className="text-muted-foreground px-4 py-3 text-left text-sm font-semibold">
                  Site
                </th>
                <th className="text-muted-foreground px-4 py-3 text-left text-sm font-semibold">
                  Camera
                </th>
                <th className="text-muted-foreground px-4 py-3 text-left text-sm font-semibold">
                  Last Seen
                </th>
                <th className="text-muted-foreground px-4 py-3 text-left text-sm font-semibold">
                  MQTT Identity
                </th>
                <th className="text-muted-foreground px-4 py-3 text-left text-sm font-semibold">
                  Certificate
                </th>
              </tr>
            </thead>
            <tbody className="divide-border divide-y">
              {tableRows.length === 0 ? (
                <tr>
                  <td className="text-muted-foreground px-4 py-4 text-sm" colSpan={7}>
                    {loading ? 'Loading devices...' : 'No devices enrolled yet.'}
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
                    <td className="px-4 py-3 text-sm capitalize">{row.status ?? '-'}</td>
                    <td className="px-4 py-3 text-sm">{row.siteId ?? '-'}</td>
                    <td className="px-4 py-3 text-sm">{row.cameraId ?? '-'}</td>
                    <td className="text-muted-foreground px-4 py-3 text-sm">{row.lastSeenLabel}</td>
                    <td className="px-4 py-3 text-xs">
                      {row.mqttIdentityEnabled === false ? 'disabled' : row.deviceId}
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
                            ? 'Downloading...'
                            : 'Download active cert'}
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
          <h2 className="font-semibold">Ownership Mapping</h2>
          <div className="flex flex-col gap-2 sm:items-end">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <label className="text-muted-foreground text-xs" htmlFor="device-action-target">
                Action target
              </label>
              <select
                id="device-action-target"
                className="border-input bg-background ring-offset-background focus-visible:ring-ring h-10 min-w-[220px] rounded-md border px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2"
                value={selectedDeviceId}
                onChange={(event) => setSelectedDeviceId(event.target.value)}
              >
                <option value="">Select a device</option>
                {rows.map((row) => (
                  <option key={row.deviceId} value={row.deviceId}>
                    {row.deviceId}
                  </option>
                ))}
              </select>
            </div>
            <div className="text-muted-foreground text-xs">
              {selectedDeviceId
                ? `Selected device: ${selectedDeviceId}`
                : 'Choose a device above or from the table'}
            </div>
            {selectedDeviceId ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void onRevokeActiveCertificate()}
                  disabled={Boolean(deviceActionBusy)}
                >
                  {deviceActionBusy === 'revoke-cert' ? 'Revoking...' : 'Revoke Active Cert'}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void onDeleteDevice()}
                  disabled={Boolean(deviceActionBusy)}
                >
                  {deviceActionBusy === 'delete-device' ? 'Deleting...' : 'Delete Device'}
                </Button>
              </div>
            ) : null}
          </div>
        </div>
        {mappingsLoading ? (
          <p className="text-muted-foreground text-sm">Loading mappings...</p>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-3 rounded-lg border p-3">
              <h3 className="text-sm font-semibold">Allowed Agents</h3>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  placeholder="agentId (example: veyviz_mall_floor1)"
                  value={agentDraft}
                  onChange={(e) => setAgentDraft(e.target.value)}
                />
                <Button
                  onClick={() => void onAddAgentMapping()}
                  disabled={!selectedDeviceId || mappingBusy === 'add-agent'}
                  className="sm:self-start"
                >
                  {mappingBusy === 'add-agent' ? 'Adding...' : 'Add'}
                </Button>
              </div>
              <div className="space-y-2">
                {mappingAgents.length === 0 ? (
                  <p className="text-muted-foreground text-xs">No agent mappings</p>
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
                        Remove
                      </Button>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="space-y-3 rounded-lg border p-3">
              <h3 className="text-sm font-semibold">Allowed Cameras</h3>
              <Input
                placeholder="cameraId (example: cam-f2-escalator)"
                value={cameraDraft}
                onChange={(e) => setCameraDraft(e.target.value)}
              />
              <div className="grid gap-2 md:grid-cols-2">
                <Input
                  placeholder="agentId (required)"
                  value={cameraAgentDraft}
                  onChange={(e) => setCameraAgentDraft(e.target.value)}
                />
                <Input
                  placeholder="siteId (optional)"
                  value={cameraSiteDraft}
                  onChange={(e) => setCameraSiteDraft(e.target.value)}
                />
              </div>
              <Button
                onClick={() => void onAddCameraMapping()}
                disabled={!selectedDeviceId || mappingBusy === 'add-camera'}
                className="w-full sm:w-auto"
              >
                {mappingBusy === 'add-camera' ? 'Adding...' : 'Add Camera'}
              </Button>
              <div className="space-y-2">
                {mappingCameras.length === 0 ? (
                  <p className="text-muted-foreground text-xs">No camera mappings</p>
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
                          Remove
                        </Button>
                      </div>
                      <div className="text-muted-foreground text-xs">
                        agent: {row.agentId || '-'} | site: {row.siteId || '-'}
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
        <h2 className="font-semibold">Mapping Resolve (Debug)</h2>
        <p className="text-muted-foreground text-sm">
          Test if a given agentId/cameraId pair has mapped devices.
        </p>
        <div className="grid gap-2 md:grid-cols-3">
          <Input
            placeholder="agentId"
            value={resolveAgentId}
            onChange={(e) => setResolveAgentId(e.target.value)}
          />
          <Input
            placeholder="cameraId"
            value={resolveCameraId}
            onChange={(e) => setResolveCameraId(e.target.value)}
          />
          <Button
            onClick={() => void onResolve()}
            disabled={resolveLoading}
            className="w-full md:w-auto"
          >
            {resolveLoading ? 'Resolving...' : 'Resolve'}
          </Button>
        </div>
        {resolveResult && (
          <pre className="bg-muted/30 max-h-72 overflow-auto rounded-md p-3 text-xs">
            {pretty(resolveResult)}
          </pre>
        )}
      </div>

      <div className="bg-card space-y-3 rounded-xl border p-4">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">Violation Audit</h2>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void loadViolations()}
            disabled={violationsLoading}
          >
            {violationsLoading ? 'Refreshing...' : 'Refresh'}
          </Button>
        </div>
        <div className="space-y-2">
          {violationRows.length === 0 ? (
            <p className="text-muted-foreground text-sm">No device mapping violations logged.</p>
          ) : (
            violationRows.map((row, index) => (
              <div
                key={`${row.createdAt || 'na'}-${index}`}
                className="rounded-md border p-3 text-sm"
              >
                <div className="font-medium">
                  {row.reason || 'unknown_reason'} ({row.decision || 'allow'})
                </div>
                <div className="text-muted-foreground text-xs">
                  {row.createdAt ? new Date(row.createdAt).toLocaleString() : '-'} | actor:{' '}
                  {row.actorId || '-'}
                </div>
                <pre className="bg-muted/30 mt-2 overflow-auto rounded p-2 text-xs">
                  {pretty(row.context ?? {})}
                </pre>
              </div>
            ))
          )}
        </div>
      </div>

      {result && (
        <div className="bg-card rounded-xl border p-4">
          <h2 className="mb-2 font-semibold">Last API Response</h2>
          <pre className="bg-muted/30 max-h-80 overflow-auto rounded-md p-3 text-xs">{result}</pre>
        </div>
      )}
    </section>
  );
}
