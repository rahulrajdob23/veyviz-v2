import {CameraMeasurementWorkSnapshotBatchRequestSchema,CameraMeasurementWorkSnapshotBatchSchema} from '@veyviz/contracts/dist/ai-measurement-work-v1';
import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ClientProxy, ClientProxyFactory, Transport } from '@nestjs/microservices';
import {
  DEVICE_IDENTITY_COMMANDS,
  AI_CLIENT_MQTT_TARGETS,
  AiClientDeliveryRouteSchema,
  AiWakeRuntimeSnapshotSchema,
  type AiWakeRuntimeAssociation,
} from '@veyviz/contracts';
import { existsSync, readFileSync } from 'fs';
import type { ConnectionOptions } from 'tls';
import { firstValueFrom, timeout } from 'rxjs';

type RuntimeConfigDeviceRow = {
  tenantId?: string;
  deviceId?: string;
  status?: string;
  mqttIdentityEnabled?: boolean;
  agents?: unknown[];
  cameras?: unknown[];
};

// These three are built entirely by `buildRuntimeConfigDeviceSnapshot` below, so
// the shape is ours and is stated exactly. They were `Record<string, unknown> &
// { tenantId: string }`, which handed every consumer `unknown` for fields this
// file always writes. The wire envelope they are packed into
// (`RuntimeConfigTopologySnapshotEnvelope`) stays open on purpose - that is a
// boundary, this is not.
export type RuntimeConfigDeviceRecord = {
  tenantId: string;
  deviceId: string;
  mqttIdentityEnabled: boolean;
};

export type RuntimeConfigAgentBinding = {
  tenantId: string;
  deviceId: string;
  agentId: string;
};

export type RuntimeConfigCameraBinding = {
  tenantId: string;
  deviceId: string;
  cameraId: string;
  agentId?: string;
  siteId?: string;
};

export type RuntimeConfigDeviceSnapshot = {
  aiWakeAssociations?: AiWakeRuntimeAssociation[];
  devices: RuntimeConfigDeviceRecord[];
  agentBindings: RuntimeConfigAgentBinding[];
  cameraBindings: RuntimeConfigCameraBinding[];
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
    if (!internalToken) throw new Error('DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN is required');
    const rows = await loadAllRuntimeConfigDeviceRows(async (limit, offset) => {
      return (await firstValueFrom(
        this.client.send(
          { cmd: DEVICE_IDENTITY_COMMANDS.list },
          { tenantId, query: { limit, offset }, internalToken },
        ),
      )) as { data?: RuntimeConfigDeviceRow[]; page?: { hasMore?: boolean } };
    });
    let aiWakeAssociations: AiWakeRuntimeAssociation[] = [];
    if (['1', 'true'].includes(process.env.FORENSICS_AI_INBOX_ENABLED ?? '')) {
      aiWakeAssociations = await this.loadAiWakeAssociations(tenantId);
    }
    if (['1', 'true'].includes(process.env.TOPOLOGY_SYNC_MQTT_ENABLED ?? '')) {
      aiWakeAssociations.push(...await this.loadAiWakeAssociations(tenantId, 'topology'));
    }
    return { ...buildRuntimeConfigDeviceSnapshot(tenantId, rows), aiWakeAssociations };
  }

  async loadAiWakeAssociations(tenantId: string, family?: 'topology'): Promise<AiWakeRuntimeAssociation[]> {
    const tokenFile = process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE?.trim();
    const internalToken = tokenFile
      ? existsSync(tokenFile)
        ? readFileSync(tokenFile, 'utf8').trim()
        : ''
      : process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN?.trim();
    if (!tenantId.trim() || !internalToken)
      throw new Error('AI association identity credential is unavailable');
    const response = (await firstValueFrom(
      this.client
        .send(
          { cmd: DEVICE_IDENTITY_COMMANDS.aiAssociationsRuntimeSnapshot },
          { tenantId, internalToken, ...(family ? { family } : {}) },
        )
        .pipe(timeout(10000)),
    )) as { data?: unknown };
    const associations = readAiWakeRuntimeAssociations(tenantId, response?.data);
    if (associations.some((row) => row.family !== family))
      throw new Error('runtime_config_ai_snapshot_family_mismatch');
    return associations;
  }

  async loadDirectAiTopologyRoutes(tenantId: string, scopeRef: string) {
    const tokenFile = process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE?.trim();
    const internalToken = tokenFile ? readFileSync(tokenFile, 'utf8').trim() : process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN?.trim();
    if (!internalToken) throw new Error('AI MQTT route owner credential unavailable');
    const response = await firstValueFrom(this.client.send<{ data: unknown }>(
      { cmd: AI_CLIENT_MQTT_TARGETS }, { tenantId, family: 'topology', scopeRef, internalToken },
    ).pipe(timeout(5000)));
    const routes = AiClientDeliveryRouteSchema.array().parse(response.data);
    if (routes.some((route) => route.tenantId !== tenantId || route.family !== 'topology' || route.scopeRef !== scopeRef))
      throw new Error('AI MQTT topology route scope mismatch');
    return routes;
  }

  async loadMeasurementWorkSnapshots(tenantId:string,scopes:{registryId:string;measurementBindingIds:string[]}[]){
    const request=CameraMeasurementWorkSnapshotBatchRequestSchema.parse({tenantId,scopes});
    const tokenFile=process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE?.trim();
    const internalToken=(tokenFile&&existsSync(tokenFile)?readFileSync(tokenFile,'utf8').trim():'')||process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN?.trim();
    if(!internalToken)throw new Error('Measurement assignment owner credential unavailable');
    const result=CameraMeasurementWorkSnapshotBatchSchema.parse(await firstValueFrom(this.client.send({cmd:'device_identity.ai-work.camera-snapshot.v1'},
      {...request,internalToken}).pipe(timeout(10000))));
    if(result.data.tenantId!==tenantId||result.data.snapshots.length!==scopes.length||result.data.snapshots.some((snapshot,index)=>
      snapshot.registryId!==scopes[index].registryId||JSON.stringify(snapshot.measurementBindingIds)!==JSON.stringify(scopes[index].measurementBindingIds)))
      throw new Error('Current measurement assignment snapshot coverage mismatch');
    return result;
  }

  async loadMeasurementWorkSnapshot(tenantId:string,registryId:string,measurementBindingIds:string[]){
    const result=await this.loadMeasurementWorkSnapshots(tenantId,[{registryId,measurementBindingIds}]);
    return {data:result.data.snapshots[0]};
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

export function readAiWakeRuntimeAssociations(
  tenantId: string,
  raw: unknown,
): AiWakeRuntimeAssociation[] {
  const snapshot = AiWakeRuntimeSnapshotSchema.parse(raw);
  if (snapshot.aiWakeAssociations.some((row) => row.tenantId !== tenantId))
    throw new Error('runtime_config_ai_snapshot_tenant_mismatch');
  return snapshot.aiWakeAssociations;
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

  // Narrow once, here, instead of filtering and then asserting the filter held.
  // `deviceId` is a plain `string` from this point on, so the four `!`
  // assertions this loop used to carry are gone rather than merely hidden.
  const active = rows.flatMap((row) => {
    const deviceId = row.deviceId?.trim();
    if (!deviceId || String(row.status ?? 'active').toLowerCase() === 'revoked') return [];
    return [{ row, deviceId }];
  });
  return {
    devices: active.map(({ row, deviceId }) => ({
      tenantId,
      deviceId,
      mqttIdentityEnabled: row.mqttIdentityEnabled !== false,
    })),
    agentBindings: active.flatMap(({ row, deviceId }) =>
      strings(row.agents).map((agentId) => ({
        tenantId,
        deviceId,
        agentId,
      })),
    ),
    cameraBindings: active.flatMap(({ row, deviceId }) =>
      records(row.cameras).flatMap((camera) => {
        const cameraId = clean(camera.cameraId);
        if (!cameraId) return [];
        return [
          {
            tenantId,
            deviceId,
            cameraId,
            agentId: clean(camera.agentId),
            siteId: clean(camera.siteId),
          },
        ];
      }),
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
