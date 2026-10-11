import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  CameraCalibrationFrameCreateInputSchema,
  type CameraCalibrationFrameCreateInput,
  type CameraCalibrationFrameRecord,
} from '@veyviz/shared/dist/domain/camera-calibration';
import { createHash, randomUUID } from 'crypto';
import type { Model } from 'mongoose';
import { CameraCalibrationFrameEntity } from '../models/camera-calibration-frame.model';
import { CameraEntity } from '../models/camera.model';
import { resolveCameraByRegistryId } from './camera-registry-lookup';
import { SitesService } from './sites.service';
import { TopologySyncOutboxService } from './topology-sync-outbox.service';

export const MAX_CALIBRATION_FRAME_IMAGE_BYTES = 2 * 1024 * 1024;

type Actor = {
  actorId?: string;
};

type CalibrationFrameImage = {
  frameId: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  sizeBytes: number;
  imageBase64: string;
};

@Injectable()
export class CameraCalibrationFramesService {
  constructor(
    @InjectModel(CameraCalibrationFrameEntity.name)
    private readonly frameModel: Model<CameraCalibrationFrameEntity>,
    @InjectModel(CameraEntity.name)
    private readonly cameraModel: Model<CameraEntity>,
    private readonly sites: SitesService = undefined!,
    private readonly outbox: TopologySyncOutboxService = undefined!,
  ) {}

  async create(
    tenantId: string,
    registryId: string,
    input: unknown,
    actor: Actor = {},
  ): Promise<{ data: CameraCalibrationFrameRecord }> {
    const camera = await this.resolveCamera(tenantId, registryId);
    const body = this.parseCreateInput(input);
    const image = this.decodeAndValidateImage(body);
    const now = new Date();
    const frameId = `${camera.id}:calibration-frame:${randomUUID()}`;
    const frameHash = `sha256:${createHash('sha256').update(image).digest('hex')}`;

    return this.outbox.withTransaction('calibration frame create', async (session) => {
    await this.sites.assertActive(camera.siteId, tenantId, session);
    await this.frameModel
      .updateMany({ tenantId, registryId: camera.id, status: 'active' }, { status: 'superseded' })
      .session(session)
      .exec();

    const [saved] = await this.frameModel.create([{
      frameId,
      tenantId,
      siteId: camera.siteId,
      agentId: camera.agentId,
      cameraId: camera.cameraId,
      registryId: camera.id,
      streamVariant: body.streamVariant,
      width: body.width,
      height: body.height,
      rotationDegrees: body.rotationDegrees ?? 0,
      mirrored: body.mirrored ?? false,
      crop: body.crop,
      letterbox: body.letterbox,
      capturedAt: body.capturedAt ? new Date(body.capturedAt) : now,
      frameHash,
      mimeType: body.mimeType,
      sizeBytes: image.length,
      imageBase64: image.toString('base64'),
      createdAt: now,
      createdBy: actor.actorId,
      source: 'hub-ui',
      status: 'active',
    }], session ? { session } : undefined);

    return { data: this.toRecord(saved) };
    });
  }

  async get(
    tenantId: string,
    registryId: string,
    frameId?: string,
  ): Promise<{ data: CameraCalibrationFrameRecord | null }> {
    const camera = await this.resolveCamera(tenantId, registryId);
    const query = frameId?.trim()
      ? { tenantId, registryId: camera.id, frameId: frameId.trim() }
      : { tenantId, registryId: camera.id, status: 'active' };
    const row = await this.frameModel
      .findOne(query)
      .sort({ capturedAt: -1, createdAt: -1 })
      .lean<CameraCalibrationFrameEntity>()
      .exec();
    return { data: row ? this.toRecord(row) : null };
  }

  async getImage(
    tenantId: string,
    registryId: string,
    frameId?: string,
  ): Promise<{ data: CalibrationFrameImage }> {
    const camera = await this.resolveCamera(tenantId, registryId);
    const query = frameId?.trim()
      ? { tenantId, registryId: camera.id, frameId: frameId.trim() }
      : { tenantId, registryId: camera.id, status: 'active' };
    const row = await this.frameModel
      .findOne(query)
      .sort({ capturedAt: -1, createdAt: -1 })
      .lean<CameraCalibrationFrameEntity>()
      .exec();
    if (!row || row.status === 'deleted') {
      throw new NotFoundException('calibration frame not found');
    }
    return {
      data: {
        frameId: row.frameId,
        mimeType: row.mimeType,
        sizeBytes: row.sizeBytes,
        imageBase64: row.imageBase64,
      },
    };
  }

  async assertFrameReference(
    tenantId: string,
    registryId: string,
    sourceFrameId?: string,
    frameHash?: string,
  ) {
    const normalizedFrameId = sourceFrameId?.trim();
    if (!normalizedFrameId) return;

    const camera = await this.resolveCamera(tenantId, registryId);
    const frame = await this.frameModel
      .findOne({ tenantId, registryId: camera.id, frameId: normalizedFrameId })
      .lean<CameraCalibrationFrameEntity>()
      .exec();
    if (!frame || frame.status === 'deleted') {
      throw new UnprocessableEntityException('calibration frame does not belong to camera');
    }
    if (frameHash?.trim() && frameHash.trim() !== frame.frameHash) {
      throw new UnprocessableEntityException('calibration frame hash mismatch');
    }
  }

  private parseCreateInput(input: unknown): CameraCalibrationFrameCreateInput {
    const parsed = CameraCalibrationFrameCreateInputSchema.safeParse(input);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'invalid calibration frame',
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      });
    }
    return parsed.data;
  }

  private decodeAndValidateImage(input: CameraCalibrationFrameCreateInput) {
    const encoded = input.imageBase64.includes(',')
      ? (input.imageBase64.split(',').pop() ?? '')
      : input.imageBase64;
    const compact = encoded.replace(/\s+/g, '');
    if (!compact || /[^A-Za-z0-9+/=]/.test(compact)) {
      throw new BadRequestException('calibration frame image must be base64');
    }

    const image = Buffer.from(compact, 'base64');
    if (image.length === 0) {
      throw new BadRequestException('calibration frame image is empty');
    }
    if (image.length > MAX_CALIBRATION_FRAME_IMAGE_BYTES) {
      throw new BadRequestException('calibration frame image exceeds 2 MB');
    }
    if (!matchesMimeMagic(input.mimeType, image)) {
      throw new BadRequestException('calibration frame image type mismatch');
    }
    return image;
  }

  private async resolveCamera(tenantId: string, registryId: string): Promise<CameraEntity> {
    return resolveCameraByRegistryId(this.cameraModel, tenantId, registryId);
  }

  private toRecord(frame: CameraCalibrationFrameEntity): CameraCalibrationFrameRecord {
    return {
      frameId: frame.frameId,
      tenantId: frame.tenantId,
      siteId: frame.siteId,
      agentId: frame.agentId,
      cameraId: frame.cameraId,
      registryId: frame.registryId,
      streamVariant: frame.streamVariant,
      width: frame.width,
      height: frame.height,
      rotationDegrees: frame.rotationDegrees ?? 0,
      mirrored: frame.mirrored ?? false,
      crop: frame.crop,
      letterbox: frame.letterbox,
      capturedAt: toIso(frame.capturedAt) ?? new Date(0).toISOString(),
      frameHash: frame.frameHash,
      mimeType: frame.mimeType,
      sizeBytes: frame.sizeBytes,
      createdAt: toIso(frame.createdAt) ?? new Date(0).toISOString(),
      createdBy: frame.createdBy,
      source: frame.source ?? 'hub-ui',
      status: frame.status,
    };
  }
}

function toIso(value?: Date | string) {
  if (!value) return undefined;
  if (value instanceof Date) return value.toISOString();
  return value;
}

function matchesMimeMagic(mimeType: CameraCalibrationFrameCreateInput['mimeType'], image: Buffer) {
  if (mimeType === 'image/png') {
    return (
      image.length >= 8 &&
      image[0] === 0x89 &&
      image[1] === 0x50 &&
      image[2] === 0x4e &&
      image[3] === 0x47 &&
      image[4] === 0x0d &&
      image[5] === 0x0a &&
      image[6] === 0x1a &&
      image[7] === 0x0a
    );
  }
  if (mimeType === 'image/jpeg') {
    return image.length >= 3 && image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff;
  }
  if (mimeType === 'image/webp') {
    return (
      image.length >= 12 &&
      image.subarray(0, 4).toString('ascii') === 'RIFF' &&
      image.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}
