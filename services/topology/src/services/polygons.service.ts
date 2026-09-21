import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import Redis from 'ioredis';
import {
  CameraCalibrationEntranceLineSchema,
  CameraCalibrationPerimeterPolygonSchema,
  CameraCalibrationLprGateRuleMetadataSchema,
  CameraCalibrationLineRuleScheduleSchema,
  CameraCalibrationRuleIntentSchema,
  CameraCalibrationRuleObjectClassSchema,
  CameraCalibrationRuleCountBehaviorSchema,
} from '@veyviz/shared';

// The legacy drawing mirror retains calibration fields; published calibration owns activation.
const RoiMeasurementMetadataSchema = CameraCalibrationEntranceLineSchema.pick({
  enabled: true,
  lineType: true,
  enterFrom: true,
  isMallEntry: true,
  isFloorEntry: true,
  isPassage: true,
  isStallEntry: true,
  priority: true,
  measurementTarget: true,
})
  .partial()
  .extend({
    ...CameraCalibrationPerimeterPolygonSchema.innerType()
      .pick({
        areaType: true,
        isStall: true,
        isCommonArea: true,
        crowd: true,
        dwellThresholdSeconds: true,
      })
      .partial().shape,
    ruleId: CameraCalibrationLprGateRuleMetadataSchema.shape.ruleId.optional(),
    intent: CameraCalibrationRuleIntentSchema.optional(),
    objectClass: CameraCalibrationRuleObjectClassSchema.optional(),
    countBehavior: CameraCalibrationRuleCountBehaviorSchema.optional(),
    lineSchedule: CameraCalibrationLineRuleScheduleSchema.optional(),
    gateDirection: CameraCalibrationLprGateRuleMetadataSchema.shape.gateDirection.optional(),
  })
  .strip();
import { randomUUID } from 'node:crypto';
import { isAlertsDomainEnabled } from '../domains/runtime-domain';
import { resolveTopologyRedisUrl } from './topology-redis-url';

/**
 * A zone coordinate as the drawing canvas draws it and as every consumer reads it:
 * `apps/web/components/drawing/VideoCanvasOverlay.tsx:803-813` keeps only
 * `{ x: number, y: number }` and silently drops anything else, and the calibration
 * services read the same shape. Nothing on the wire has ever carried a coordinate
 * pair as a tuple.
 */
export type RoiPoint = { x: number; y: number };

export type Roi = ReturnType<typeof RoiMeasurementMetadataSchema.parse> & {
  id: string;
  type: string;
  featureId: string;
  name: string;
  color: string;
  points: RoiPoint[];
  updatedAt: string;
};

const isRoiPoint = (value: unknown): value is RoiPoint => {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const { x, y } = value as { x?: unknown; y?: unknown };
  // Number.isFinite, not typeof number: JSON round-trips NaN as null but a hand-written
  // or partially-written entry can carry Infinity, and a NaN coordinate draws nothing.
  return Number.isFinite(x) && Number.isFinite(y);
};

/**
 * One rule for both directions. The read path and the write path used to disagree —
 * `parseRoi` accepted any array as `points` and cast the result `as Roi`, so a zone whose
 * coordinates were corrupt was reported as a confident valid zone. The canvas then dropped
 * the unreadable coordinates, regenerated the id, and saved the whole camera back through
 * `replace`, which deletes the key first. A zone that survives validation but is wrong is
 * therefore destructive on the very next save, so "wrong" has to be refused, not accepted.
 */
const findRoiShapeProblem = (id: unknown, points: unknown): string | null => {
  if (typeof id !== 'string' || !id.trim()) {
    return 'id must be a non-empty string';
  }
  if (!Array.isArray(points) || !points.length) {
    return 'points[] is required';
  }
  const badIndex = points.findIndex((point) => !isRoiPoint(point));
  return badIndex === -1
    ? null
    : `points[${badIndex}] must be { x: number, y: number } with finite coordinates`;
};

@Injectable()
export class PolygonsService implements OnModuleInit, OnModuleDestroy {
  private redis: Redis | null = null;
  private readonly loggerPrefix = 'polygons';
  private readonly redisUrl = resolveTopologyRedisUrl();

  async onModuleInit() {
    if (!isAlertsDomainEnabled('topology')) {
      return;
    }
    try {
      this.redis = new Redis(this.redisUrl, { lazyConnect: true });
      await this.redis.connect();
    } catch (error) {
      // Failing hard here is right — every polygon read and write needs Redis —
      // but the cause was being thrown away, so the one line an operator gets
      // for a dead service could not tell a wrong password from a wrong host
      // from a refused TLS handshake. Its sibling in `features.service.ts` logs
      // the underlying error before rethrowing; this one had nothing at all.
      throw new Error(
        `CRITICAL FATAL: REDIS_URL connection failed for polygon storage: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  async onModuleDestroy() {
    await this.redis?.quit();
  }

  async list(tenantId: string, cameraId: string) {
    if (!cameraId) {
      throw new BadRequestException('cameraId is required');
    }
    const raw = await this.requireRedis().hgetall(this.cameraKey(tenantId, cameraId));
    const stored = Object.entries(raw);
    if (!stored.length) {
      return [];
    }

    const rois: Roi[] = [];
    const unreadable: string[] = [];
    for (const [field, entry] of stored) {
      const roi = this.parseRoi(entry);
      if (roi) {
        rois.push(roi);
      } else {
        unreadable.push(field);
      }
    }

    // An unreadable zone and a camera with no zones must not be the same answer.
    // Dropping the corrupt entries would return HTTP 200 with a short list, and
    // the drawing canvas saves back whatever list it was given as a whole-list
    // PUT (`replace` below deletes the key first) — so a silent drop here turns
    // one unparseable field into deletion of every zone the operator still has.
    // Refuse the read instead, and name the fields so it can be acted on. The
    // recovery path does not need this endpoint: DELETE /api/polygons?cameraId=
    // with no `id` clears the camera's stored zones outright.
    if (unreadable.length) {
      throw new InternalServerErrorException(
        `Stored zones for camera ${cameraId} are unreadable (${unreadable.length} of ${stored.length}: ${unreadable.join(', ')}); refusing to report a partial list`,
      );
    }

    return rois;
  }

  async replace(tenantId: string, cameraId: string, rois: unknown[]) {
    if (!cameraId) {
      throw new BadRequestException('cameraId is required');
    }
    if (!Array.isArray(rois)) {
      throw new BadRequestException('rois must be an array');
    }

    const key = this.cameraKey(tenantId, cameraId);
    const redis = this.requireRedis();

    // Validate the whole list before touching Redis. This is a whole-camera replace and the
    // delete used to run first, so one rejected zone in the submitted list wiped every zone
    // the camera had and then answered 400 — the operator lost the lot for a bad payload.
    const payload: Record<string, string> = {};
    for (const roi of rois) {
      const parsed = this.coerceRoi(roi, cameraId);
      payload[parsed.id] = JSON.stringify(parsed);
    }

    await redis.del(key);
    if (rois.length > 0) {
      await redis.hset(key, payload);
    }

    return { saved: rois.length };
  }

  async saveOne(tenantId: string, cameraId: string, body: Record<string, unknown>) {
    if (!cameraId) {
      throw new BadRequestException('cameraId is required');
    }
    const roi = this.coerceRoi(body, cameraId);
    await this.requireRedis().hset(this.cameraKey(tenantId, cameraId), roi.id, JSON.stringify(roi));
    return roi;
  }

  async remove(tenantId: string, cameraId: string, id?: string) {
    if (!cameraId) {
      throw new BadRequestException('cameraId is required');
    }
    const redis = this.requireRedis();
    const key = this.cameraKey(tenantId, cameraId);

    if (id) {
      const removed = await redis.hdel(key, id);
      if (!removed) {
        throw new NotFoundException(`ROI ${id} not found`);
      }
      return { success: true };
    }

    await redis.del(key);
    return { success: true };
  }

  private cameraKey(tenantId: string, cameraId: string) {
    const tenant = tenantId.trim();
    if (!tenant) {
      throw new BadRequestException('tenantId is required');
    }
    return `${this.loggerPrefix}:tenant:${tenant}:camera:${cameraId}:rois`;
  }

  private coerceRoi(payload: unknown, _cameraId: string): Roi {
    const payloadObj: Record<string, unknown> =
      typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>) : {};

    // A missing id is a zone the operator has just drawn, so mint one. An id that is present
    // as some other type is corruption, and minting over it orphans whatever rule referenced
    // the original — refuse it instead of quietly renaming the zone.
    const suppliedId = payloadObj.id;
    const roiId =
      suppliedId === undefined || suppliedId === null || suppliedId === ''
        ? randomUUID()
        : suppliedId;
    const problem = findRoiShapeProblem(roiId, payloadObj.points);
    if (problem) {
      throw new BadRequestException(problem);
    }

    const metadata = RoiMeasurementMetadataSchema.safeParse(payloadObj);
    if (!metadata.success) throw new BadRequestException('Invalid measurement metadata');
    return {
      ...metadata.data,
      id: roiId as string,
      type: this.toString(payloadObj.type) || 'polygon',
      featureId: this.toString(payloadObj.featureId) || '',
      name: this.toString(payloadObj.name) || '',
      color: this.toString(payloadObj.color) || '#00bcd4',
      points: (payloadObj.points as RoiPoint[]).map(({ x, y }) => ({ x, y })),
      updatedAt: new Date().toISOString(),
    };
  }

  private parseRoi(raw: string): Roi | null {
    try {
      const parsed = JSON.parse(raw);
      if (typeof parsed !== 'object' || parsed === null) {
        return null;
      }
      // Same rule as the write path. Anything that fails it is reported by `list` as an
      // unreadable field, never as a valid zone.
      return findRoiShapeProblem(parsed.id, parsed.points) ||
        !RoiMeasurementMetadataSchema.safeParse(parsed).success
        ? null
        : (parsed as Roi);
    } catch {
      return null;
    }
  }

  private toString(value: unknown) {
    return typeof value === 'string' ? value.trim() : undefined;
  }

  private requireRedis() {
    if (!this.redis) {
      throw new Error('CRITICAL FATAL: polygon Redis client not initialized.');
    }
    return this.redis;
  }
}
