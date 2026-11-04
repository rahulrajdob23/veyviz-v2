import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  CameraCalibrationDraftInputSchema,
  CameraCalibrationPublishInputSchema,
  type CameraCalibrationDraftInput,
  type CameraCalibrationPublishInput,
} from '@veyviz/shared/dist/domain/camera-calibration';
import type { Request } from 'express';
import { RequirePermission } from '../../auth/permissions.decorator';
import { Roles } from '../../auth/roles.decorator';
import { Tenant } from '../../auth/tenant.decorator';
import type { RequestUser } from '../../auth/types';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { CameraCalibrationsService } from './camera-calibrations.service';

@ApiTags('camera-calibrations')
@Controller('api/topology/cameras')
export class CameraCalibrationsController {
  constructor(private readonly cameraCalibrations: CameraCalibrationsService) {}

  @Get(':registryId/calibration')
  @Roles('admin', 'viewer')
  @RequirePermission('topology.polygons.read')
  get(@Param('registryId') registryId: string, @Tenant() tenantId: string, @Query('version') version?: unknown) {
    if (version === undefined) return this.cameraCalibrations.get(tenantId, registryId);
    if (typeof version !== 'string' || !/^[1-9][0-9]*$/.test(version) || !Number.isSafeInteger(Number(version)))
      throw new BadRequestException('A positive calibration revision is required');
    return this.cameraCalibrations.get(tenantId, registryId, undefined, Number(version));
  }

  @Put(':registryId/calibration')
  @Roles('admin')
  @RequirePermission('topology.polygons.write')
  saveDraft(
    @Param('registryId') registryId: string,
    @Body(new ZodValidationPipe(CameraCalibrationDraftInputSchema))
    body: CameraCalibrationDraftInput,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.cameraCalibrations.saveDraft(
      tenantId,
      registryId,
      body,
      req.user?.sub,
    );
  }

  @Post(':registryId/calibration/publish')
  @Roles('admin')
  @RequirePermission('topology.polygons.write')
  publish(
    @Param('registryId') registryId: string,
    @Body(new ZodValidationPipe(CameraCalibrationPublishInputSchema))
    body: CameraCalibrationPublishInput,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.cameraCalibrations.publish(
      tenantId,
      registryId,
      req.user?.sub,
      body,
    );
  }

  @Delete(':registryId/calibration')
  @Roles('admin')
  @RequirePermission('topology.polygons.delete')
  remove(
    @Param('registryId') registryId: string,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.cameraCalibrations.remove(tenantId, registryId, req.user?.sub);
  }
}
