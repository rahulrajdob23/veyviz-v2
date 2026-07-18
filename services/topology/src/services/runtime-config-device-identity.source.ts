import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ClientProxy, ClientProxyFactory, Transport } from '@nestjs/microservices';
import { DEVICE_IDENTITY_COMMANDS } from '@veyviz/contracts';
import { existsSync, readFileSync } from 'fs';
import type { ConnectionOptions } from 'tls';
import { firstValueFrom } from 'rxjs';

type RuntimeConfigDeviceRow = {
  tenantId?: string;
  deviceId?: string;
  status?: string;
  mqttIdentityEnabled?: boolean;
  agents?: unknown[];
  cameras?: unknown[];
};

export type RuntimeConfigDeviceSnapshot = {
  devices: Array<Record<string, unknown> & { tenantId: string }>;
  agentBindings: Array<Record<string, unknown> & { tenantId: string }>;
  cameraBindings: Array<Record<string, unknown> & { tenantId: string }>;
};

@Injectable()
export class RuntimeConfigDeviceIdentitySource implements OnModuleDestroy {
  private readonly client: ClientProxy;

  constructor() {
    const host = process.env.DEVICE_IDENTITY_SERVICE_HOST?.trim() || 'device-identity-service';
    const port = Number(process.env.DEVICE_IDENTITY_SERVICE_PORT ?? 7012);
    this.client = ClientProxyFactory.create({
      transport: Transport.TCP,
      options: {
        host,
        port: Number.isFinite(port) && port > 0 ? port : 7012,
        tlsOptions: this.tlsOptions(host),
      },
    });
  }

  async loadTenantSnapshot(tenantIdRaw: string): Promise<RuntimeConfigDeviceSnapshot> {
    const tenantId = tenantIdRaw.trim();
    if (!tenantId) throw new Error('tenantId is required for runtime-config device snapshot');
    const tokenFile = process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE?.trim();
    const internalToken = tokenFile
      ? existsSync(tokenFile)
        ? readFileSync(tokenFile, 'utf8').trim()
        : ''
      : process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN?.trim();
    if (!internalToken)
      throw new Error('DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN is required');
    const rows = await loadAllRuntimeConfigDeviceRows(async (limit, offset) => {
      return (await firstValueFrom(
        this.client.send(
          { cmd: DEVICE_IDENTITY_COMMANDS.list },
          { tenantId, query: { limit, offset }, internalToken },
        ),
      )) as { data?: RuntimeConfigDeviceRow[]; page?: { hasMore?: boolean } };
    });
    return buildRuntimeConfigDeviceSnapshot(tenantId, rows);
  }

  async onModuleDestroy() {
    await this.client.close();
  }

  private tlsOptions(servername: string): ConnectionOptions | undefined {
    const enabled = (
      process.env.DEVICE_IDENTITY_SERVICE_TLS_ENABLED ??
      process.env.INTERNAL_SERVICE_TLS_ENABLED ??
      'true'
    )
      .trim()
      .toLowerCase();
    if (['false', '0', 'off'].includes(enabled)) return undefined;
    const caPath =
      process.env.INTERNAL_SERVICE_CA_CERT_FILE?.trim() ||
      '/run/internal-http-pki/internal-http-ca.crt';
    if (!existsSync(caPath)) {
      if (process.env.NODE_ENV === 'test') return undefined;
      throw new Error(`INTERNAL_SERVICE_CA_CERT_FILE is missing: ${caPath}`);
    }
    return {
      ca: [readFileSync(caPath)],
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true,
      servername,
    };
  }
}

export async function loadAllRuntimeConfigDeviceRows(
  fetchPage: (
    limit: number,
    offset: number,
  ) => Promise<{ data?: RuntimeConfigDeviceRow[]; page?: { hasMore?: boolean } }>,
) {
  const rows: RuntimeConfigDeviceRow[] = [];
  const pageSize = 500;
  const maximumRows = 100_000;
  for (let offset = 0; offset < maximumRows; offset += pageSize) {
    const response = await fetchPage(pageSize, offset);
    const page = Array.isArray(response?.data) ? response.data : [];
    rows.push(...page);
    if (page.length < pageSize || response.page?.hasMore === false) return rows;
  }
  throw new Error('runtime_config_device_snapshot_limit_exceeded');
}

export function buildRuntimeConfigDeviceSnapshot(
  tenantId: string,
  rows: RuntimeConfigDeviceRow[],
): RuntimeConfigDeviceSnapshot {
  if (rows.some((row) => row.tenantId && row.tenantId !== tenantId)) {
    throw new Error('runtime_config_device_snapshot_tenant_mismatch');
  }

  const active = rows.filter(
    (row) => row.deviceId?.trim() && String(row.status ?? 'active').toLowerCase() !== 'revoked',
  );
  return {
    devices: active.map((row) => ({
      tenantId,
      deviceId: row.deviceId!.trim(),
      mqttIdentityEnabled: row.mqttIdentityEnabled !== false,
    })),
    agentBindings: active.flatMap((row) =>
      strings(row.agents).map((agentId) => ({
        tenantId,
        deviceId: row.deviceId!.trim(),
        agentId,
      })),
    ),
    cameraBindings: active.flatMap((row) =>
      records(row.cameras)
        .filter((camera) => clean(camera.cameraId))
        .map((camera) => ({
          tenantId,
          deviceId: row.deviceId!.trim(),
          cameraId: clean(camera.cameraId)!,
          agentId: clean(camera.agentId),
          siteId: clean(camera.siteId),
        })),
    ),
  };
}

function strings(values: unknown): string[] {
  return Array.isArray(values)
    ? Array.from(
        new Set(
          values.map((value) => clean(value)).filter((value): value is string => Boolean(value)),
        ),
      )
    : [];
}

function records(values: unknown): Array<Record<string, unknown>> {
  return Array.isArray(values)
    ? values.filter(
        (value): value is Record<string, unknown> => Boolean(value) && typeof value === 'object',
      )
    : [];
}

function clean(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}
