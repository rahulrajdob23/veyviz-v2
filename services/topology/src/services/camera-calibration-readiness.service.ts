import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  CameraCalibrationReadinessIngestSchema,
  type CameraCalibrationReadiness,
  type CameraCalibrationReadinessIngestInput,
} from '@veyviz/shared/dist/domain/camera-calibration';
import type { Model } from 'mongoose';
import { CameraCalibrationEntity } from '../models/camera-calibration.model';
import { CameraCalibrationReadinessEntity } from '../models/camera-calibration-readiness.model';
import { CameraEntity } from '../models/camera.model';

const FORBIDDEN_READINESS_KEY_PATTERN =
  /(url|uri|credential|secret|password|token|api[_-]?key|private[_-]?key|webhook|callback)/i;
const URL_LIKE_PATTERN = /(^|\s)(https?|wss?|s3|gs|rtsp|rtsps|data):/i;

@Injectable()
export class CameraCalibrationReadinessService {
  constructor(
    @InjectModel(CameraCalibrationReadinessEntity.name)
    private readonly readinessModel: Model<CameraCalibrationReadinessEntity>,
    @InjectModel(CameraEntity.name)
    private readonly cameraModel: Model<CameraEntity>,
    @InjectModel(CameraCalibrationEntity.name)
    private readonly calibrationModel: Model<CameraCalibrationEntity>,
  ) {}

  async ingest(tenantId: string, input: unknown) {
    const body = this.parseInput(input);
    const camera = await this.resolveCamera(tenantId, body.registryId);
    const published = await this.findLatestPublished(tenantId, camera.id);
    this.assertReadinessReport(body, published);

    const receivedAt = new Date();
    const record = {
      tenantId,
      siteId: camera.siteId,
      agentId: camera.agentId,
      cameraId: camera.cameraId,
      registryId: camera.id,
      status: body.status,
      calibrationVersion: body.calibrationVersion,
      topologyCursor: body.topologyCursor,
      streamVariant: body.streamVariant,
      checkedAt: new Date(body.checkedAt),
      receivedAt,
      errors: body.errors ?? [],
      warnings: body.warnings ?? [],
      ruleReadiness: body.ruleReadiness ?? [],
      workerId: body.workerId,
      sourceSystem: body.sourceSystem,
      modelVersion: body.modelVersion,
    };

    const saved = await this.readinessModel
      .findOneAndUpdate(
        {
          tenantId,
          registryId: camera.id,
          calibrationVersion: body.calibrationVersion,
          streamVariant: body.streamVariant,
        },
        { $set: record },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      )
      .lean<CameraCalibrationReadinessEntity>()
      .exec();

    return { data: this.toReadiness(saved) };
  }

  async getForCamera(tenantId: string, registryId: string) {
    const camera = await this.resolveCamera(tenantId, registryId);
    const [published, rows] = await Promise.all([
      this.findLatestPublished(tenantId, camera.id),
      this.readinessModel
        .find({ tenantId, registryId: camera.id })
        .sort({ receivedAt: -1 })
        .limit(20)
        .lean<CameraCalibrationReadinessEntity[]>()
        .exec(),
    ]);
    const items = rows.map((row) => this.toReadiness(row));
    const latest = items[0] ?? null;
    const publishedVersion = published?.calibrationVersion ?? null;
    const latestForPublished =
      publishedVersion == null
        ? null
        : (items.find((item) => item.calibrationVersion === publishedVersion) ?? null);

    return {
      data: {
        latest,
        latestForPublished,
        publishedCalibrationVersion: publishedVersion,
        items,
      },
    };
  }

  private parseInput(input: unknown): CameraCalibrationReadinessIngestInput {
    const parsed = CameraCalibrationReadinessIngestSchema.safeParse(input);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'invalid camera calibration readiness report',
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      });
    }
    this.rejectForbiddenReadinessContent(parsed.data);
    return parsed.data;
  }

  private assertReadinessReport(
    body: CameraCalibrationReadinessIngestInput,
    published: CameraCalibrationEntity | null,
  ) {
    if (body.status === 'ready') {
      if (body.calibrationVersion == null) {
        throw new BadRequestException('calibrationVersion is required when readiness is ready');
      }
      if (
        !published?.calibrationVersion ||
        body.calibrationVersion !== published.calibrationVersion
      ) {
        throw new BadRequestException('calibrationVersion does not match published calibration');
      }
    }

    if (
      body.status === 'blocked' &&
      body.calibrationVersion == null &&
      (!body.topologyCursor || !body.errors?.length)
    ) {
      throw new BadRequestException(
        'blocked readiness without calibrationVersion requires topologyCursor and errors',
      );
    }
  }

  private async resolveCamera(tenantId: string, registryId: string): Promise<CameraEntity> {
    const normalized = registryId?.trim();
    if (!normalized) {
      throw new BadRequestException('registryId is required');
    }

    const byId = (await this.cameraModel
      .findOne({ tenantId, id: normalized })
      .lean()
      .exec()) as CameraEntity | null;
    if (byId) return byId;

    const byCameraId = (await this.cameraModel
      .findOne({ tenantId, cameraId: normalized })
      .lean()
      .exec()) as CameraEntity | null;
    if (byCameraId) return byCameraId;

    throw new NotFoundException('camera not found');
  }

  private async findLatestPublished(tenantId: string, registryId: string) {
    return this.calibrationModel
      .findOne({ tenantId, registryId, status: 'published' })
      .sort({ calibrationVersion: -1 })
      .lean<CameraCalibrationEntity>()
      .exec();
  }

  private toReadiness(row: CameraCalibrationReadinessEntity): CameraCalibrationReadiness {
    return {
      tenantId: row.tenantId,
      siteId: row.siteId,
      agentId: row.agentId,
      cameraId: row.cameraId,
      registryId: row.registryId,
      status: row.status,
      calibrationVersion: row.calibrationVersion ?? null,
      topologyCursor: row.topologyCursor,
      streamVariant: row.streamVariant,
      checkedAt: this.toIsoString(row.checkedAt),
      receivedAt: this.toIsoString(row.receivedAt),
      errors: row.errors ?? [],
      warnings: row.warnings ?? [],
      ruleReadiness: row.ruleReadiness ?? [],
      workerId: row.workerId,
      sourceSystem: row.sourceSystem,
      modelVersion: row.modelVersion,
    };
  }

  private toIsoString(value: Date | string): string {
    if (value instanceof Date) return value.toISOString();
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString();
  }

  private rejectForbiddenReadinessContent(value: unknown, path: string[] = []) {
    if (Array.isArray(value)) {
      value.forEach((item, index) =>
        this.rejectForbiddenReadinessContent(item, [...path, String(index)]),
      );
      return;
    }
    if (!value || typeof value !== 'object') {
      if (typeof value === 'string' && URL_LIKE_PATTERN.test(value.trim())) {
        throw new BadRequestException(`forbidden URL-like value at ${path.join('.')}`);
      }
      return;
    }

    for (const [key, item] of Object.entries(value)) {
      if (FORBIDDEN_READINESS_KEY_PATTERN.test(key)) {
        throw new BadRequestException(`forbidden readiness field: ${[...path, key].join('.')}`);
      }
      this.rejectForbiddenReadinessContent(item, [...path, key]);
    }
  }
}
