import type { LiveControlIdentity } from './live-control-types.js';
import type { MediaReadinessService } from './media-readiness.js';

type CameraInventoryRow = Record<string, unknown> & {
  agentId?: unknown;
  cameraId?: unknown;
  status?: unknown;
  streams?: unknown;
  streamCapabilities?: unknown;
};

export class LiveProjectionError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, message: string, code: string) {
    super(message);
    this.name = 'LiveProjectionError';
    this.status = status;
    this.code = code;
  }
}

export class LiveProjectionService {
  private readonly mediaReadiness: MediaReadinessService;

  constructor(mediaReadiness: MediaReadinessService) {
    this.mediaReadiness = mediaReadiness;
  }

  async project(identity: LiveControlIdentity, inventory: unknown): Promise<CameraInventoryRow[]> {
    const tenantId = requiredIdentityPart(identity?.tenantId, 'tenantId');
    requiredIdentityPart(identity?.ownerSubject, 'ownerSubject');
    if (!['user', 'client', 'device'].includes(identity?.principalType)) {
      throw new LiveProjectionError(400, 'principalType is invalid', 'principal_type_invalid');
    }
    const cameras = parseInventory(inventory);
    if (cameras.length === 0) return cameras;

    const paths = cameras.flatMap((camera) => candidatePaths(tenantId, camera));
    const readiness = await this.mediaReadiness.readiness(paths, 'validated-inventory');
    if (readiness.controlUnavailable) {
      return cameras.map((camera) => ({ ...camera, readinessStatus: 'unavailable' }));
    }

    const readyPaths = new Set(readiness.readyPaths);
    return cameras.map((camera) => {
      const agentId = optionalString(camera.agentId);
      const cameraId = optionalString(camera.cameraId);
      if (!agentId || !cameraId) return camera;

      const sdPath = mediaPath(tenantId, agentId, cameraId, 'sd');
      const sdH264Path = mediaPath(tenantId, agentId, cameraId, 'sd_h264');
      const hdPath = mediaPath(tenantId, agentId, cameraId, 'hd_hevc');
      const sdReady = readyPaths.has(sdPath);
      const sdH264Ready = readyPaths.has(sdH264Path);
      const hdReady = readyPaths.has(hdPath);
      const streams = record(camera.streams);
      const existingCapabilities = record(camera.streamCapabilities);
      const sdDetail = sdReady ? readiness.detailsByPath[sdPath] : undefined;
      const sdCapability = sdDetail?.codec
        ? {
            codec: sdDetail.codec,
            ready: true,
            browserPlayable: sdDetail.browserPlayable,
            preferredPlayback: 'whep',
            fallbackPlayback: 'mqtt_jpeg',
            requiresPlaybackProbe: !sdDetail.browserPlayable,
          }
        : null;
      const streamCapabilities = sdCapability
        ? {
            ...existingCapabilities,
            sd: sdCapability,
            ...(sdH264Ready
              ? {
                  sdH264: {
                    codec: 'h264',
                    ready: true,
                    browserPlayable: true,
                    preferredPlayback: 'whep',
                  },
                }
              : {}),
          }
        : camera.streamCapabilities;

      return {
        ...camera,
        status: sdReady || hdReady ? 'online' : camera.status,
        streams: {
          sd: sdReady ? sdPath : optionalString(streams.sd),
          hd: hdReady ? hdPath : '',
          ...(sdH264Ready ? { sdH264: sdH264Path } : {}),
        },
        ...(streamCapabilities ? { streamCapabilities } : {}),
      };
    });
  }
}

function parseInventory(value: unknown): CameraInventoryRow[] {
  if (!Array.isArray(value) || value.length > 1000 || value.some((row) => !isRecord(row))) {
    throw new LiveProjectionError(400, 'inventory is invalid', 'inventory_invalid');
  }
  return value as CameraInventoryRow[];
}

function candidatePaths(tenantId: string, camera: CameraInventoryRow): string[] {
  const agentId = optionalString(camera.agentId);
  const cameraId = optionalString(camera.cameraId);
  if (!agentId || !cameraId) return [];
  return [
    mediaPath(tenantId, agentId, cameraId, 'sd'),
    mediaPath(tenantId, agentId, cameraId, 'sd_h264'),
    mediaPath(tenantId, agentId, cameraId, 'hd_hevc'),
  ];
}

function mediaPath(tenantId: string, agentId: string, cameraId: string, variant: string) {
  return `tenants/${tenantId}/agents/${agentId}/${cameraId}/${variant}`;
}

function requiredIdentityPart(value: unknown, field: string) {
  const normalized = optionalString(value);
  if (
    !normalized ||
    normalized.length > 255 ||
    (field === 'tenantId' && !/^[A-Za-z0-9._:-]+$/.test(normalized))
  ) {
    throw new LiveProjectionError(400, `${field} is invalid`, `${field}_invalid`);
  }
  return normalized;
}

function optionalString(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function record(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}
