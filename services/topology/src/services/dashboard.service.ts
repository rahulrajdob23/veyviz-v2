import { Injectable, MessageEvent } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { DashboardConfig, DashboardHistory, MallOccupancySnapshot } from '@veyviz/shared';
import { resolveTenantWorkspaceName, timelineConfig } from '@veyviz/shared';
import { Model } from 'mongoose';
import { dashboardConfig } from '../config/dashboard.config';
import { CameraEntity } from '../models/camera.model';
import { LiveStateEntity } from '../models/livestate.model';
import { OccupancyCameraRollupEntity } from '../models/occupancy-camera-rollup.model';
import { OccupancyService } from './occupancy.service';
import type { Observable } from 'rxjs';
import { from } from 'rxjs';
import { map, mergeMap } from 'rxjs/operators';
import { buildDashboardHistory } from './occupancy-history.util';

type HistoryCacheEntry = {
  refreshedAt: number;
  value?: DashboardHistory;
  promise?: Promise<DashboardHistory>;
};

function readNonNegativeNumberEnv(name: string, fallback: number) {
  const parsed = Number(process.env[name] ?? fallback);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function readBooleanEnv(name: string, fallback = false) {
  const value = process.env[name]?.trim().toLowerCase();
  if (!value) return fallback;
  return value === '1' || value === 'true' || value === 'yes' || value === 'on';
}

@Injectable()
export class DashboardService {
  private readonly config: DashboardConfig;

  /**
   * Per-tenant camera/liveState cache.
   * Keyed by tenantId. TTL = DASHBOARD_CACHE_TTL_MS (default 30 s).
   * Eliminates repeated Mongo queries on every snapshot event from the SSE stream.
   */
  private readonly tenantDataCache = new Map<
    string,
    {
      cameras: CameraEntity[];
      liveStates: LiveStateEntity[];
      refreshedAt: number;
    }
  >();

  private readonly TENANT_CACHE_TTL_MS = Number(process.env.DASHBOARD_CACHE_TTL_MS ?? 30_000);
  private readonly HISTORY_CACHE_TTL_MS = readNonNegativeNumberEnv(
    'DASHBOARD_HISTORY_CACHE_TTL_MS',
    30_000,
  );
  private readonly HISTORY_MAX_ROLLUPS = Math.floor(
    readNonNegativeNumberEnv('DASHBOARD_HISTORY_MAX_ROLLUPS', 200_000),
  );
  private readonly historyCache = new Map<string, HistoryCacheEntry>();

  constructor(
    @InjectModel(CameraEntity.name)
    private readonly cameraModel: Model<CameraEntity>,
    @InjectModel(LiveStateEntity.name)
    private readonly liveStateModel: Model<LiveStateEntity>,
    @InjectModel(OccupancyCameraRollupEntity.name)
    private readonly occupancyCameraRollupModel: Model<OccupancyCameraRollupEntity>,
    private readonly occupancyService: OccupancyService,
  ) {
    this.config = dashboardConfig;
  }

  async getSnapshot(
    tenantId: string,
    allowedCameraIds?: Set<string>,
  ): Promise<MallOccupancySnapshot> {
    return this.decorateSnapshot(
      this.occupancyService.getSnapshot(tenantId),
      tenantId,
      allowedCameraIds,
    );
  }

  async getHistory(tenantId: string, allowedCameraIds?: Set<string>): Promise<DashboardHistory> {
    if (allowedCameraIds && allowedCameraIds.size === 0) {
      return { mall: [], floors: {}, zones: {}, cameras: {} };
    }

    const now = Date.now();
    const cacheKey = this.historyCacheKey(tenantId, allowedCameraIds);
    const cached = this.historyCache.get(cacheKey);
    if (this.HISTORY_CACHE_TTL_MS > 0 && cached) {
      const ageMs = now - cached.refreshedAt;
      if (ageMs >= 0 && ageMs <= this.HISTORY_CACHE_TTL_MS) {
        if (cached.value) {
          return cached.value;
        }
        if (cached.promise) {
          return cached.promise;
        }
      }
    }

    const promise = this.loadHistory(tenantId, allowedCameraIds, now);
    if (this.HISTORY_CACHE_TTL_MS > 0) {
      this.historyCache.set(cacheKey, { refreshedAt: now, promise });
    }

    try {
      const value = await promise;
      if (this.HISTORY_CACHE_TTL_MS > 0) {
        this.historyCache.set(cacheKey, { refreshedAt: Date.now(), value });
      }
      return value;
    } catch (error) {
      if (this.HISTORY_CACHE_TTL_MS > 0) {
        this.historyCache.delete(cacheKey);
      }
      throw error;
    }
  }

  private async loadHistory(
    tenantId: string,
    allowedCameraIds: Set<string> | undefined,
    now: number,
  ): Promise<DashboardHistory> {
    const maxWindow = Math.max(
      timelineConfig.mallWindowMs,
      timelineConfig.floorWindowMs,
      timelineConfig.zoneWindowMs,
      timelineConfig.cameraWindowMs,
    );
    const cutoff = await this.resolveHistoryCutoff(tenantId, allowedCameraIds, now, maxWindow);
    const query: Record<string, unknown> = {
      tenantId,
      bucketMs: timelineConfig.bucketMs.camera,
      bucketTs: { $gte: cutoff },
    };
    if (allowedCameraIds && allowedCameraIds.size > 0) {
      query.cameraId = { $in: [...allowedCameraIds] };
    }
    const events = await this.occupancyCameraRollupModel
      .find(query)
      .sort({ bucketTs: 1, sampleTs: 1 })
      .lean()
      .exec();

    return buildDashboardHistory(
      events.map((event) => ({
        cameraId: event.cameraId,
        floorId: event.floorId,
        zoneId: event.zoneId,
        peopleCount: event.peopleCount,
        ts: event.sampleTs ?? event.bucketTs,
      })),
    );
  }

  private async resolveHistoryCutoff(
    tenantId: string,
    allowedCameraIds: Set<string> | undefined,
    now: number,
    maxWindow: number,
  ) {
    if (this.HISTORY_MAX_ROLLUPS <= 0) {
      return now - maxWindow;
    }

    const cameraCount = Math.max(
      1,
      await this.resolveHistoryCameraCount(tenantId, allowedCameraIds),
    );
    const cappedWindowMs =
      Math.floor(this.HISTORY_MAX_ROLLUPS / cameraCount) * timelineConfig.bucketMs.camera;
    const effectiveWindowMs = Math.min(
      maxWindow,
      Math.max(timelineConfig.bucketMs.camera, cappedWindowMs),
    );
    return now - effectiveWindowMs;
  }

  private async resolveHistoryCameraCount(tenantId: string, allowedCameraIds?: Set<string>) {
    if (allowedCameraIds && allowedCameraIds.size > 0) {
      return allowedCameraIds.size;
    }

    const now = Date.now();
    const cached = this.tenantDataCache.get(tenantId);
    if (cached && now - cached.refreshedAt <= this.TENANT_CACHE_TTL_MS) {
      return cached.cameras.length;
    }

    try {
      const cameras = await this.cameraModel.find({ tenantId }).lean().exec();
      return Array.isArray(cameras) ? cameras.length : 1;
    } catch {
      return 1;
    }
  }

  private historyCacheKey(tenantId: string, allowedCameraIds?: Set<string>) {
    if (!allowedCameraIds) {
      return `${tenantId}::all`;
    }
    return `${tenantId}::${[...allowedCameraIds].sort().join(',')}`;
  }

  snapshotStream(tenantId: string, allowedCameraIds?: Set<string>): Observable<MessageEvent> {
    return this.occupancyService.getSnapshotStream(tenantId).pipe(
      mergeMap((snapshot) => from(this.decorateSnapshot(snapshot, tenantId, allowedCameraIds))),
      map((snapshot) => ({ data: snapshot })),
    );
  }

  private async decorateSnapshot(
    occupancySnapshot: MallOccupancySnapshot,
    tenantId: string,
    allowedCameraIds?: Set<string>,
  ): Promise<MallOccupancySnapshot> {
    const now = Date.now();
    const cameraOnlineThresholdMs = Number(
      process.env.CAMERA_ONLINE_THRESHOLD_MS ??
        process.env.CAMERA_STALE_MS ??
        process.env.CAMERA_STALE_TIMEOUT_MS ??
        60000,
    );

    // Cache-backed lookup — refreshes at most once per TENANT_CACHE_TTL_MS
    let entry = this.tenantDataCache.get(tenantId);
    if (!entry || now - entry.refreshedAt > this.TENANT_CACHE_TTL_MS) {
      const [cameras, liveStates] = await Promise.all([
        this.cameraModel.find({ tenantId }).lean().exec(),
        this.liveStateModel.find({ tenantId }).lean().exec(),
      ]);
      entry = { cameras, liveStates, refreshedAt: now };
      this.tenantDataCache.set(tenantId, entry);
    }

    const allCameras = entry.cameras;
    const allowed = allowedCameraIds
      ? new Set(
          [...allowedCameraIds]
            .map((id) => normalizeId(id))
            .filter((id): id is string => Boolean(id)),
        )
      : undefined;
    const cameras = allowed
      ? allCameras.filter((camera) => {
          const id = normalizeId(camera.id);
          return Boolean(id) && allowed.has(id);
        })
      : allCameras;
    const allowedLiveCameraIds = new Set(
      cameras.map((camera) => normalizeId(camera.id)).filter((id): id is string => Boolean(id)),
    );
    const liveStates = allowed
      ? entry.liveStates.filter((state) => allowedLiveCameraIds.has(normalizeId(state.cameraId)))
      : entry.liveStates;
    const snapshot = pruneSnapshotToAllowedCameras(
      occupancySnapshot,
      allowed === undefined ? undefined : allowedLiveCameraIds,
    );

    const cameraIds = new Set(
      cameras.map((camera) => camera.id).filter((id): id is string => Boolean(id)),
    );
    const cameraById = new Map(
      cameras.filter((camera) => Boolean(camera.id)).map((camera) => [camera.id, camera] as const),
    );
    const onlineCameraIds = new Set(
      liveStates
        .filter((state) => {
          const updatedAt = typeof state.updatedAt === 'number' ? state.updatedAt : 0;
          if (!updatedAt) return false;
          if (now - updatedAt > cameraOnlineThresholdMs) return false;
          return state.status !== 'offline';
        })
        .map((state) => state.cameraId)
        .filter((cameraId) => cameraIds.has(cameraId)),
    );
    if (readBooleanEnv('DASHBOARD_COUNT_STREAM_RUNTIME_AS_ONLINE')) {
      for (const camera of cameras) {
        if (!camera.id || onlineCameraIds.has(camera.id)) {
          continue;
        }
        if (this.hasRegistryAvailabilityFallback(cameraById.get(camera.id))) {
          onlineCameraIds.add(camera.id);
        }
      }
    }

    const floors = this.mergeSnapshotFloorsWithRegistry(snapshot, cameras, onlineCameraIds);

    const camerasOnline = Array.from(onlineCameraIds).length;
    const mallPeople = floors.reduce((acc, floor) => acc + floor.peopleCount, 0);
    const workspaceName = resolveTenantWorkspaceName(
      tenantId,
      process.env.TENANT_WORKSPACE_CATALOG_JSON,
      this.config.mallName,
    );

    return {
      ...snapshot,
      workspaceName,
      mallName: workspaceName,
      peopleCount: mallPeople,
      camerasOnline,
      camerasTotal: cameras.length,
      floors,
    };
  }

  private hasRegistryAvailabilityFallback(camera: CameraEntity | undefined): boolean {
    if (!camera) {
      return false;
    }
    return (
      camera.streamRuntime?.sdRunning === true ||
      camera.streamRuntime?.aiHdRunning === true ||
      camera.streamRuntime?.viewerHdRunning === true
    );
  }

  private mergeSnapshotFloorsWithRegistry(
    snapshot: MallOccupancySnapshot,
    cameras: CameraEntity[],
    onlineCameraIds: Set<string>,
  ): MallOccupancySnapshot['floors'] {
    const floorMap = new Map(
      snapshot.floors.map((floor) => [normalizeId(floor.floorId), floor] as const),
    );
    const floorOrder = new Map<string, number>();
    snapshot.floors.forEach((floor, index) => floorOrder.set(normalizeId(floor.floorId), index));

    const cameraFloorIds = Array.from(
      new Set(cameras.map((camera) => normalizeId(camera.agentId)).filter(Boolean)),
    );

    return cameraFloorIds
      .map((floorId, fallbackIndex) => {
        const floorCameras = cameras.filter((camera) => normalizeId(camera.agentId) === floorId);
        const source = floorMap.get(floorId);
        const firstCamera = floorCameras[0];
        const zones = this.mergeSnapshotZonesWithRegistry(
          source?.zones ?? [],
          floorId,
          floorCameras,
        );
        const peopleCount =
          source?.peopleCount ?? zones.reduce((acc, zone) => acc + zone.peopleCount, 0);
        const camerasTotal = floorCameras.length;
        const camerasLive = floorCameras.reduce(
          (acc, camera) => (camera.id && onlineCameraIds.has(camera.id) ? acc + 1 : acc),
          0,
        );

        return {
          floor: {
            floorId: source?.floorId ?? firstCamera?.agentId ?? floorId,
            name: source?.name ?? firstCamera?.floorLabel ?? firstCamera?.agentId ?? floorId,
            capacity: source?.capacity ?? 0,
            peopleCount,
            camerasLive,
            camerasTotal,
            zones,
            series: source?.series ?? [],
          },
          order: floorOrder.get(floorId) ?? snapshot.floors.length + fallbackIndex,
        };
      })
      .sort((left, right) => left.order - right.order)
      .map((entry) => entry.floor);
  }

  private mergeSnapshotZonesWithRegistry(
    sourceZones: MallOccupancySnapshot['floors'][number]['zones'],
    floorId: string,
    cameras: CameraEntity[],
  ): MallOccupancySnapshot['floors'][number]['zones'] {
    const zoneMap = new Map(sourceZones.map((zone) => [normalizeId(zone.zoneId), zone] as const));
    const zoneOrder = new Map<string, number>();
    sourceZones.forEach((zone, index) => zoneOrder.set(normalizeId(zone.zoneId), index));

    const defaultZoneId = sourceZones.length === 1 ? normalizeId(sourceZones[0]?.zoneId) : '';
    const zoneKeyForCamera = (camera: CameraEntity) =>
      normalizeId(camera.zoneId) || defaultZoneId || 'unassigned';
    const cameraZoneIds = Array.from(new Set(cameras.map(zoneKeyForCamera)));

    return cameraZoneIds
      .map((zoneId, fallbackIndex) => {
        const zoneCameras = cameras.filter((camera) => zoneKeyForCamera(camera) === zoneId);
        const source = zoneMap.get(zoneId);
        const sourceCameraIds = new Set(
          (source?.cameras ?? []).map((camera) => normalizeId(camera.cameraId)),
        );
        const missingCameras = zoneCameras
          .filter((camera) => camera.id && !sourceCameraIds.has(normalizeId(camera.id)))
          .map((camera) => ({
            cameraId: camera.id,
            agentId: camera.agentId,
            floorId: camera.agentId || floorId,
            zoneId: camera.zoneId || source?.zoneId || zoneId,
            name: camera.name,
            peopleCount: 0,
            series: [],
          }));
        const mergedCameras = [...(source?.cameras ?? []), ...missingCameras];
        const peopleCount =
          source?.peopleCount ??
          mergedCameras.reduce((acc, camera) => acc + Number(camera.peopleCount ?? 0), 0);
        const firstCamera = zoneCameras[0];

        return {
          zone: {
            zoneId: source?.zoneId ?? firstCamera?.zoneId ?? zoneId,
            floorId: source?.floorId ?? firstCamera?.agentId ?? floorId,
            name: source?.name ?? firstCamera?.zoneLabel ?? firstCamera?.zoneId ?? zoneId,
            bounds: source?.bounds,
            peopleCount,
            cameras: mergedCameras,
            series: source?.series ?? [],
          },
          order: zoneOrder.get(zoneId) ?? sourceZones.length + fallbackIndex,
        };
      })
      .sort((left, right) => left.order - right.order)
      .map((entry) => entry.zone);
  }
}

function pruneSnapshotToAllowedCameras(
  snapshot: MallOccupancySnapshot,
  allowedCameraIds?: Set<string>,
): MallOccupancySnapshot {
  if (!allowedCameraIds) {
    return snapshot;
  }

  const floors = snapshot.floors
    .map((floor) => {
      const zones = floor.zones
        .map((zone) => {
          const cameras = zone.cameras.filter((camera) =>
            allowedCameraIds.has(normalizeId(camera.cameraId)),
          );
          if (!cameras.length) {
            return undefined;
          }
          const peopleCount = cameras.reduce(
            (acc, camera) => acc + Number(camera.peopleCount ?? 0),
            0,
          );
          return {
            ...zone,
            peopleCount,
            cameras,
          };
        })
        .filter((zone): zone is NonNullable<typeof zone> => Boolean(zone));
      if (!zones.length) {
        return undefined;
      }

      const peopleCount = zones.reduce((acc, zone) => acc + zone.peopleCount, 0);
      const camerasTotal = zones.reduce((acc, zone) => acc + zone.cameras.length, 0);
      return {
        ...floor,
        peopleCount,
        camerasTotal,
        camerasLive: Math.min(floor.camerasLive, camerasTotal),
        zones,
      };
    })
    .filter((floor): floor is NonNullable<typeof floor> => Boolean(floor));

  const peopleCount = floors.reduce((acc, floor) => acc + floor.peopleCount, 0);
  const camerasTotal = floors.reduce((acc, floor) => acc + floor.camerasTotal, 0);

  return {
    ...snapshot,
    floors,
    peopleCount,
    camerasTotal,
    camerasOnline: Math.min(snapshot.camerasOnline, camerasTotal),
  };
}

function normalizeId(value?: string | null) {
  if (!value) return '';
  return value.trim().toLowerCase();
}
