import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { RecordingIngestInput } from '../../dto/media.dto';
import { RecordingsService } from '../../services/recordings.service';
import { requireInternalServiceToken, type InternalMessage } from '../internal-auth';

type RecordingsListMessage = InternalMessage & {
  query: {
    page: number;
    limit: number;
    camera?: string;
    cameraId?: string;
    cameraResourceId?: string;
    siteId?: string;
    order?: 'startedAt_desc' | 'startedAt_asc';
    cameraIds?: string[];
    from?: number;
    to?: number;
  };
};

type RecordingsSignedUrlMessage = InternalMessage & {
  id: string;
  ttl?: number;
  allowedCameraIds?: string[];
};

type RecordingsGetMessage = InternalMessage & {
  id: string;
  allowedCameraIds?: string[];
};

type RecordingsMediaMetadataMessage = InternalMessage & {
  id: string;
  allowedCameraIds?: string[];
};

type RecordingsDeleteMessage = InternalMessage & {
  id: string;
  allowedCameraIds?: string[];
};

type IngestMessage<TBody> = InternalMessage & {
  body: TBody;
};

@Injectable()
export class RecordingsDomainService {
  constructor(private readonly recordings: RecordingsService) {}

  async list(payload: RecordingsListMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.recordings.list(
      {
        page: Number(payload.query?.page ?? 1),
        limit: Number(payload.query?.limit ?? 50),
        camera: payload.query?.camera,
        cameraId: payload.query?.cameraId,
        cameraResourceId: payload.query?.cameraResourceId,
        siteId: payload.query?.siteId,
        order: payload.query?.order,
        cameraIds: Array.isArray(payload.query?.cameraIds) ? payload.query.cameraIds : undefined,
        from: payload.query?.from,
        to: payload.query?.to,
      },
      tenantId,
      payload.correlationId,
    );
  }

  async signedUrl(payload: RecordingsSignedUrlMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.id) {
      throw new BadRequestException('id is required');
    }
    return this.recordings.getSignedUrl(
      payload.id,
      payload.ttl,
      tenantId,
      Array.isArray(payload.allowedCameraIds) ? payload.allowedCameraIds : undefined,
    );
  }

  async get(payload: RecordingsGetMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.id) {
      throw new BadRequestException('id is required');
    }
    return this.recordings.get(
      payload.id,
      tenantId,
      Array.isArray(payload.allowedCameraIds) ? payload.allowedCameraIds : undefined,
    );
  }

  async mediaMetadata(payload: RecordingsMediaMetadataMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.id) {
      throw new BadRequestException('id is required');
    }
    return this.recordings.getMediaMetadata(
      payload.id,
      tenantId,
      Array.isArray(payload.allowedCameraIds) ? payload.allowedCameraIds : undefined,
    );
  }

  async thumbnailMetadata(payload: RecordingsMediaMetadataMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.id) {
      throw new BadRequestException('id is required');
    }
    try {
      return await this.recordings.getThumbnailMetadata(
        payload.id,
        tenantId,
        Array.isArray(payload.allowedCameraIds) ? payload.allowedCameraIds : undefined,
      );
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw new RpcException({
          statusCode: 404,
          message: error.message || `Recording ${payload.id} thumbnail unavailable`,
        });
      }
      throw error;
    }
  }
  async delete(payload: RecordingsDeleteMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.id) {
      throw new BadRequestException('id is required');
    }
    return this.recordings.delete(
      payload.id,
      tenantId,
      Array.isArray(payload.allowedCameraIds) ? payload.allowedCameraIds : undefined,
    );
  }

  async ingest(payload: IngestMessage<RecordingIngestInput>) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload.body) {
      throw new BadRequestException('body is required');
    }
    return this.recordings.ingest(payload.body, tenantId);
  }

  private requireTenant(payload: InternalMessage): string {
    const tenantId = payload?.tenantId?.trim();
    if (!tenantId) {
      throw new BadRequestException('tenantId is required');
    }
    return tenantId;
  }
}
