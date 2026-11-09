import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { AgentsService } from './agents.service';
import { CamerasService } from './cameras.service';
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
  rtspUrl: string;
  lnprEnabled: boolean;
  gateControlEnabled: boolean;
  lprFlowRole: 'entry' | 'exit' | 'bidirectional';
  streamPolicy: {
    sdEnabled: boolean;
    aiHdEnabled: boolean;
    sdMode: 'always' | 'on_demand';
    version: number;
    updatedAt: number;
    updatedBy: string;
  };
};

export type DayOneTopologySeed = {
  tenantId: string;
  site: DayOneTopologySiteSeed;
  agent: DayOneTopologyAgentSeed;
  zones: DayOneTopologyZoneSeed[];
  cameras: DayOneTopologyCameraSeed[];
};

type RawSeed = Record<string, unknown>;

const DEFAULT_SITE_ID = 'full_screen_cinemas';
const DEFAULT_AGENT_ID = 'full_screen_cinemas_ground';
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
    private readonly runtimeConfigRefresh: RuntimeConfigRefreshService,
  ) {}

  /** Read-only compatibility: never treat an audit label as machine authority. */
  private async existingSeedMatches(seed:DayOneTopologySeed):Promise<boolean>{
    try{
      const [sites,agents,zones,cameras]=await Promise.all([
        this.sites.list(seed.tenantId),this.agents.list({limit:5001},seed.tenantId),
        this.zones.list(seed.tenantId),this.cameras.list({limit:5001},seed.tenantId),
      ]);
      if(sites.data.length>5000||agents.data.length>5000||agents.meta.count>5000||zones.length>5000||cameras.data.length>5000)return false;
      // Runtime timestamps and audit labels are not desired topology configuration.
      const same=(actual:unknown,expected:unknown):boolean=>{
        if(Array.isArray(expected))return Array.isArray(actual)&&actual.length===expected.length&&expected.every((item,i)=>same(actual[i],item));
        if(expected&&typeof expected==='object'){
          if(!actual||typeof actual!=='object'||Array.isArray(actual))return false;
          return Object.entries(expected).filter(([key])=>!['lastSeen','updatedAt','updatedBy'].includes(key))
            .every(([key,value])=>same((actual as Record<string,unknown>)[key],value));
        }
        return actual===expected;
      };
      const unique=<T extends {id:string}>(rows:T[],id:string)=>{const found=rows.filter(row=>row.id===id);return found.length===1?found[0]:null;};
      const site=unique(sites.data,seed.site.id),agent=unique(agents.data,seed.agent.id);
      if(!site||site.status==='archived'||!same(site,seed.site)||!agent||!same(agent,seed.agent))return false;
      if(new Set(seed.zones.map(row=>row.id)).size!==seed.zones.length||new Set(seed.cameras.map(row=>row.id)).size!==seed.cameras.length)return false;
      return seed.zones.every(row=>{const actual=unique(zones,row.id);return !!actual&&same(actual,row);})&&
        seed.cameras.every(row=>{const actual=unique(cameras.data,row.id);return !!actual&&same(actual,row);});
    }catch{return false;}
  }

  async applySeed(seed: DayOneTopologySeed) {
    if(!await this.existingSeedMatches(seed))throw new ServiceUnavailableException('Day-one topology bootstrap requires verified machine authority');
    return {tenantId:seed.tenantId,siteId:seed.site.id,agentId:seed.agent.id,cameras:seed.cameras.map(camera=>camera.cameraId),verification:'existing_read_only' as const};
  }

}

function normalizeDayOneTopologySeed(input: RawSeed): DayOneTopologySeed {
  const now = Date.now();
  const tenantId = readString(input.tenantId, DEFAULT_TENANT_ID);
  const siteInput = readRecord(input.site);
  const agentInput = readRecord(input.agent);
  const siteId = readString(siteInput.id, DEFAULT_SITE_ID);
  const agentId = readString(agentInput.id, DEFAULT_AGENT_ID);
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
  return {
    tenantId,
    site,
    agent,
    zones,
    cameras,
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
      sdMode: streamPolicy.sdMode === 'always' ? 'always' : 'on_demand',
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

function readFlowRole(value: unknown): 'entry' | 'exit' | 'bidirectional' {
  return value === 'entry' || value === 'exit' || value === 'bidirectional'
    ? value
    : 'bidirectional';
}
