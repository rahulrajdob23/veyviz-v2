import { Injectable } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { AgentsService } from './agents.service';
import { CamerasService } from './cameras.service';
import { DevicesService } from './devices.service';
import { LiveStateService } from './live-state.service';
import { RuntimeConfigRefreshService } from './runtime-config-refresh.service';
import { SitesService } from './sites.service';
import { ZonesService } from './zones.service';

export type DayOneTopologySiteSeed = {
  id: string;
  name: string;
  groupId?: string;
};

export type DayOneTopologyAgentSeed = {
  id: string;
  name: string;
  siteId: string;
  lastSeen: number;
  version?: string;
  capacity?: number;
  capabilities?: {
    codecs?: string[];
    webrtc?: {
      stun: boolean;
      turn: boolean;
    };
  };
};

export type DayOneTopologyZoneSeed = {
  id: string;
  floorId: string;
  name: string;
  bounds: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
};

export type DayOneTopologyCameraSeed = {
  id: string;
  agentId: string;
  cameraId: string;
  siteId: string;
  zoneId?: string;
  name: string;
  labels: string[];
  permitted: boolean;
  floorLabel?: string;
  zoneLabel?: string;
  health: {
    status: 'healthy' | 'warning' | 'critical';
    lastStreamUp?: number;
  };
  rtspUrl: string;
  lnprEnabled: boolean;
  gateControlEnabled: boolean;
  lprFlowRole: 'entry' | 'exit' | 'bidirectional';
  streamPolicy: {
    sdEnabled: boolean;
    aiHdEnabled: boolean;
    version: number;
    updatedAt: number;
    updatedBy: string;
  };
};

export type DayOneTopologyDeviceSeed = {
  deviceId: string;
  status: string;
  siteId: string;
};

export type DayOneTopologyLiveStateSeed = {
  agentId: string;
  cameraId: string;
  status: 'online' | 'degraded' | 'offline';
  fps: number;
  alertsInLastMin: number;
  deviceId: string;
  streamRuntime: {
    sdRunning: boolean;
    aiHdRunning: boolean;
    viewerHdRunning: boolean;
    lastAppliedVersion: number;
    lastPolicyAckAt: number;
  };
};

export type DayOneTopologySeed = {
  tenantId: string;
  site: DayOneTopologySiteSeed;
  agent: DayOneTopologyAgentSeed;
  zones: DayOneTopologyZoneSeed[];
  cameras: DayOneTopologyCameraSeed[];
  device: DayOneTopologyDeviceSeed;
  deviceAgentMappings: string[];
  deviceCameraMappings: Array<{
    agentId: string;
    cameraId: string;
    siteId: string;
  }>;
  liveStates: DayOneTopologyLiveStateSeed[];
};

type RawSeed = Record<string, unknown>;

const DEFAULT_SITE_ID = 'full_screen_cinemas';
const DEFAULT_AGENT_ID = 'full_screen_cinemas_ground';
const DEFAULT_DEVICE_ID = 'rpi-studio';
const DEFAULT_TENANT_ID = 'veyviz-prod';
const BOOTSTRAP_ACTOR = 'helm-day-one-topology-bootstrap';

export function buildDefaultPremiumCellTopologySeed(
  tenantId = DEFAULT_TENANT_ID,
): DayOneTopologySeed {
  return normalizeDayOneTopologySeed({ tenantId });
}

export function parseDayOneTopologySeed(raw: string | undefined): DayOneTopologySeed {
  if (!raw?.trim()) {
    return buildDefaultPremiumCellTopologySeed();
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`DAY_ONE_TOPOLOGY_BOOTSTRAP_SPEC is not valid JSON: ${message}`);
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('DAY_ONE_TOPOLOGY_BOOTSTRAP_SPEC must be a JSON object');
  }

  return normalizeDayOneTopologySeed(parsed as RawSeed);
}

export function readDayOneTopologySeedFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  readFile: (path: string) => string = (path) => readFileSync(path, 'utf8'),
): DayOneTopologySeed {
  const specFile = env.DAY_ONE_TOPOLOGY_BOOTSTRAP_SPEC_FILE?.trim();
  const raw = specFile ? readFile(specFile) : env.DAY_ONE_TOPOLOGY_BOOTSTRAP_SPEC;
  const seed = parseDayOneTopologySeed(raw);
  const tenantId = env.DAY_ONE_TOPOLOGY_TENANT_ID?.trim();
  if (!tenantId) {
    return seed;
  }
  return normalizeDayOneTopologySeed({ ...seed, tenantId });
}

@Injectable()
export class DayOneTopologyBootstrapService {
  constructor(
    private readonly sites: SitesService,
    private readonly agents: AgentsService,
    private readonly zones: ZonesService,
    private readonly cameras: CamerasService,
    private readonly devices: DevicesService,
    private readonly liveState: LiveStateService,
    private readonly runtimeConfigRefresh: RuntimeConfigRefreshService,
  ) {}

  async applySeed(seed: DayOneTopologySeed) {
    const tenantId = seed.tenantId;

    await this.sites.upsert(seed.site, tenantId);
    await this.agents.create(seed.agent, tenantId);

    for (const zone of seed.zones) {
      await this.zones.upsert(zone, tenantId);
    }

    for (const camera of seed.cameras) {
      await this.cameras.upsert(camera, tenantId, BOOTSTRAP_ACTOR, {
        writeSource: 'helm-day-one-topology-bootstrap',
      });
      await this.cameras.setStreamPolicy(
        tenantId,
        camera.id,
        { aiHdEnabled: camera.streamPolicy.aiHdEnabled },
        BOOTSTRAP_ACTOR,
      );
    }

    await this.devices.enroll(tenantId, seed.device, BOOTSTRAP_ACTOR);

    if (seed.deviceAgentMappings.length) {
      await this.devices.addAgentMappings(
        tenantId,
        seed.device.deviceId,
        { agentIds: seed.deviceAgentMappings },
        BOOTSTRAP_ACTOR,
      );
    }

    if (seed.deviceCameraMappings.length) {
      await this.devices.addCameraMappings(
        tenantId,
        seed.device.deviceId,
        { cameras: seed.deviceCameraMappings },
        BOOTSTRAP_ACTOR,
      );
    }

    for (const state of seed.liveStates) {
      await this.liveState.upsert({
        ...state,
        tenantId,
        originProducerPrincipal: seed.device.deviceId,
      });
    }

    const refresh = await this.runtimeConfigRefresh.requestRefresh(
      ['acl', 'processor', 'transcoder'],
      'day-one.topology.bootstrap',
    );
    await this.runtimeConfigRefresh.waitForAppliedGeneration(
      ['acl', 'processor', 'transcoder'],
      refresh.generation,
      120_000,
    );

    return {
      tenantId,
      siteId: seed.site.id,
      agentId: seed.agent.id,
      deviceId: seed.device.deviceId,
      cameras: seed.cameras.map((camera) => camera.cameraId),
    };
  }
}

function normalizeDayOneTopologySeed(input: RawSeed): DayOneTopologySeed {
  const now = Date.now();
  const tenantId = readString(input.tenantId, DEFAULT_TENANT_ID);
  const siteInput = readRecord(input.site);
  const agentInput = readRecord(input.agent);
  const deviceInput = readRecord(input.device);
  const siteId = readString(siteInput.id, DEFAULT_SITE_ID);
  const agentId = readString(agentInput.id, DEFAULT_AGENT_ID);
  const deviceId = readString(deviceInput.deviceId, DEFAULT_DEVICE_ID);
  const site: DayOneTopologySiteSeed = {
    id: siteId,
    name: readString(siteInput.name, 'Veyviz Mall'),
    groupId: readOptionalString(siteInput.groupId),
  };
  const agent: DayOneTopologyAgentSeed = {
    id: agentId,
    name: readString(agentInput.name, 'Ground Floor Connector'),
    siteId: readString(agentInput.siteId, siteId),
    lastSeen: readPositiveNumber(agentInput.lastSeen, now),
    version: readOptionalString(agentInput.version) ?? 'prod-day-one',
    capacity: readOptionalNumber(agentInput.capacity) ?? 4,
    capabilities: readCapabilities(agentInput.capabilities),
  };
  const rawZones = Array.isArray(input.zones) ? input.zones : defaultZones(agent.id);
  const zones = rawZones.map((zone, index) => normalizeZone(zone, agent.id, index));
  const rawCameras = Array.isArray(input.cameras) ? input.cameras : defaultCameras();
  const cameras = rawCameras.map((camera, index) =>
    normalizeCamera(camera, {
      tenantId,
      agentId: agent.id,
      siteId: site.id,
      zoneId: zones[index % zones.length]?.id,
      now,
    }),
  );
  const device: DayOneTopologyDeviceSeed = {
    deviceId,
    status: readString(deviceInput.status, 'active'),
    siteId,
  };
  const deviceAgentMappings = readStringArray(input.deviceAgentMappings, [agent.id]);
  const deviceCameraMappings = cameras.map((camera) => ({
    agentId: camera.agentId,
    cameraId: camera.cameraId,
    siteId: camera.siteId,
  }));
  const liveStates = cameras.map((camera) => ({
    agentId: camera.agentId,
    cameraId: camera.cameraId,
    status: 'online' as const,
    fps: 15,
    alertsInLastMin: 0,
    deviceId,
    streamRuntime: {
      sdRunning: true,
      aiHdRunning: camera.streamPolicy.aiHdEnabled,
      viewerHdRunning: false,
      lastAppliedVersion: camera.streamPolicy.version,
      lastPolicyAckAt: now,
    },
  }));

  return {
    tenantId,
    site,
    agent,
    zones,
    cameras,
    device,
    deviceAgentMappings,
    deviceCameraMappings,
    liveStates,
  };
}

function normalizeZone(value: unknown, floorId: string, index: number): DayOneTopologyZoneSeed {
  const input = readRecord(value);
  const fallback = defaultZones(floorId)[index] ?? defaultZones(floorId)[0];
  return {
    id: readString(input.id, fallback.id),
    floorId: readString(input.floorId, floorId),
    name: readString(input.name, fallback.name),
    bounds: readBounds(input.bounds, fallback.bounds),
  };
}

function normalizeCamera(
  value: unknown,
  context: { tenantId: string; agentId: string; siteId: string; zoneId?: string; now: number },
): DayOneTopologyCameraSeed {
  const input = readRecord(value);
  const cameraId = readString(input.cameraId, readString(input.id, 'Gate-cam-01'));
  const agentId = readString(input.agentId, context.agentId);
  const id = readString(input.id, `${agentId}-${cameraId}`);
  const siteId = readString(input.siteId, context.siteId);
  const zoneId = readOptionalString(input.zoneId) ?? context.zoneId;
  const streamPolicy = readRecord(input.streamPolicy);
  const aiHdEnabled = readBoolean(streamPolicy.aiHdEnabled, false);
  return {
    id,
    agentId,
    cameraId,
    siteId,
    zoneId,
    name: readString(input.name, cameraId),
    labels: readStringArray(input.labels, ['day-one', 'mall', 'lnpr']),
    permitted: readBoolean(input.permitted, true),
    floorLabel: readOptionalString(input.floorLabel) ?? 'Ground Floor',
    zoneLabel: readOptionalString(input.zoneLabel),
    health: {
      status: readHealthStatus(readRecord(input.health).status),
      lastStreamUp: readOptionalNumber(readRecord(input.health).lastStreamUp) ?? context.now,
    },
    rtspUrl: readString(
      input.rtspUrl,
      `rtsp://mediamtx:8554/tenants/${context.tenantId}/agents/${agentId}/${cameraId}/sd`,
    ),
    lnprEnabled: readBoolean(input.lnprEnabled, true),
    gateControlEnabled: readBoolean(input.gateControlEnabled, true),
    lprFlowRole: readFlowRole(input.lprFlowRole),
    streamPolicy: {
      sdEnabled: readBoolean(streamPolicy.sdEnabled, true),
      aiHdEnabled,
      version: readPositiveNumber(streamPolicy.version, 1),
      updatedAt: readPositiveNumber(streamPolicy.updatedAt, context.now),
      updatedBy: readString(streamPolicy.updatedBy, BOOTSTRAP_ACTOR),
    },
  };
}

function defaultZones(floorId: string): DayOneTopologyZoneSeed[] {
  return [
    {
      id: `${floorId}-entrance`,
      floorId,
      name: 'Entrance',
      bounds: { x: 0, y: 0, width: 25, height: 50 },
    },
    {
      id: `${floorId}-lobby`,
      floorId,
      name: 'Lobby',
      bounds: { x: 25, y: 0, width: 25, height: 50 },
    },
    {
      id: `${floorId}-corridor`,
      floorId,
      name: 'Corridor',
      bounds: { x: 50, y: 0, width: 25, height: 50 },
    },
    {
      id: `${floorId}-exit`,
      floorId,
      name: 'Exit',
      bounds: { x: 75, y: 0, width: 25, height: 50 },
    },
  ];
}

function defaultCameras() {
  return [
    { cameraId: 'Gate-cam-01', name: 'Gate Entrance camera', lprFlowRole: 'entry' },
    { cameraId: 'Gate-cam-02', name: 'Gate Exit camera', lprFlowRole: 'exit' },
    { cameraId: 'Gate-cam-03', name: 'Mall Lobby camera', lprFlowRole: 'bidirectional' },
    { cameraId: 'Gate-cam-04', name: 'Service Corridor camera', lprFlowRole: 'bidirectional' },
  ];
}

function readRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function readString(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function readOptionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function readStringArray(value: unknown, fallback: string[]): string[] {
  if (!Array.isArray(value)) {
    return fallback;
  }
  const normalized = value
    .map((entry) => (typeof entry === 'string' ? entry.trim() : ''))
    .filter(Boolean);
  return normalized.length ? Array.from(new Set(normalized)) : fallback;
}

function readBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function readOptionalNumber(value: unknown): number | undefined {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function readPositiveNumber(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function readBounds(
  value: unknown,
  fallback: DayOneTopologyZoneSeed['bounds'],
): DayOneTopologyZoneSeed['bounds'] {
  const input = readRecord(value);
  return {
    x: readPositiveOrZero(input.x, fallback.x),
    y: readPositiveOrZero(input.y, fallback.y),
    width: readPositiveNumber(input.width, fallback.width),
    height: readPositiveNumber(input.height, fallback.height),
  };
}

function readPositiveOrZero(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : fallback;
}

function readCapabilities(value: unknown): DayOneTopologyAgentSeed['capabilities'] {
  const input = readRecord(value);
  const webrtc = readRecord(input.webrtc);
  return {
    codecs: readStringArray(input.codecs, ['h264', 'h265', 'mjpeg']),
    webrtc: {
      stun: readBoolean(webrtc.stun, true),
      turn: readBoolean(webrtc.turn, true),
    },
  };
}

function readHealthStatus(value: unknown): 'healthy' | 'warning' | 'critical' {
  return value === 'warning' || value === 'critical' ? value : 'healthy';
}

function readFlowRole(value: unknown): 'entry' | 'exit' | 'bidirectional' {
  return value === 'entry' || value === 'exit' || value === 'bidirectional'
    ? value
    : 'bidirectional';
}
