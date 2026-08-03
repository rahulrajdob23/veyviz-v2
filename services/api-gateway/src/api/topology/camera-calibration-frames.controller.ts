import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  CameraCalibrationFrameCreateInputSchema,
  type CameraCalibrationFrameCreateInput,
} from '@veyviz/shared/dist/domain/camera-calibration';
import type { Request, Response } from 'express';
import { RequirePermission } from '../../auth/permissions.decorator';
import { Roles } from '../../auth/roles.decorator';
import { Tenant } from '../../auth/tenant.decorator';
import type { RequestUser } from '../../auth/types';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { CameraCalibrationFramesService } from './camera-calibration-frames.service';

/**
 * Reads the three string fields the image response actually uses out of an
 * `unknown` RPC result.
 *
 * This used to be `(await this.frames.image(...)) as ImageResponse`. That
 * typechecked but proved nothing: topology returns `unknown`, so a non-string
 * `imageBase64` reached `Buffer.from(value, 'base64')` and threw a TypeError
 * from inside the response path. Every field is checked here instead, so a
 * malformed upstream payload now behaves exactly like an absent one rather than
 * crashing the request.
 *
 * The `?? ''` fallback at the call site — an empty image returned with 200 —
 * is pre-existing behaviour and is an error-handling question, not a typing one.
 */
function readCalibrationFrameImage(payload: unknown): {
  frameId?: string;
  mimeType?: string;
  imageBase64?: string;
} {
  if (!payload || typeof payload !== 'object') return {};
  const data = (payload as { data?: unknown }).data;
  if (!data || typeof data !== 'object') return {};
  const record = data as Record<string, unknown>;
  const readString = (key: string): string | undefined => {
    const value = record[key];
    return typeof value === 'string' ? value : undefined;
  };
  return {
    frameId: readString('frameId'),
    mimeType: readString('mimeType'),
    imageBase64: readString('imageBase64'),
  };
}

@ApiTags('camera-calibration-frames')
@Controller('api/topology/cameras')
export class CameraCalibrationFramesController {
  constructor(private readonly frames: CameraCalibrationFramesService) {}

  @Get(':registryId/calibration-frame')
  @Roles('admin', 'viewer')
  @RequirePermission('topology.polygons.read')
  get(
    @Param('registryId') registryId: string,
    @Query('frameId') frameId: string | undefined,
    @Tenant() tenantId: string,
  ) {
    return this.frames.get(tenantId, registryId, frameId);
  }

  @Post(':registryId/calibration-frame')
  @Roles('admin')
  @RequirePermission('topology.polygons.write')
  create(
    @Param('registryId') registryId: string,
    @Body(new ZodValidationPipe(CameraCalibrationFrameCreateInputSchema))
    body: CameraCalibrationFrameCreateInput,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.frames.create(tenantId, registryId, body, req.user?.sub);
  }

  @Get(':registryId/calibration-frame/image')
  @Roles('admin', 'viewer')
  @RequirePermission('topology.polygons.read')
  async image(
    @Param('registryId') registryId: string,
    @Query('frameId') frameId: string | undefined,
    @Tenant() tenantId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const data = readCalibrationFrameImage(
      await this.frames.image(tenantId, registryId, frameId),
    );
    const image = Buffer.from(data.imageBase64 ?? '', 'base64');
    res.setHeader('content-type', data.mimeType ?? 'application/octet-stream');
    res.setHeader('content-length', String(image.length));
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-calibration-frame-id', data.frameId ?? '');
    return image;
  }
}
