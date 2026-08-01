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

type ImageResponse = {
  data?: {
    frameId?: string;
    mimeType?: string;
    sizeBytes?: number;
    imageBase64?: string;
  };
};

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
    const payload = (await this.frames.image(
      tenantId,
      registryId,
      frameId,
    )) as ImageResponse;
    const data = payload.data;
    const image = Buffer.from(data?.imageBase64 ?? '', 'base64');
    res.setHeader('content-type', data?.mimeType ?? 'application/octet-stream');
    res.setHeader('content-length', String(image.length));
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-calibration-frame-id', data?.frameId ?? '');
    return image;
  }
}
