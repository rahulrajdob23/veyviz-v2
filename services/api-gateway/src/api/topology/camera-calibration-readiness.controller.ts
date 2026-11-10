import {
  Body,
  Controller,
  Headers,
  Query,
  Get,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type { RequestUser } from '../../auth/types';
import { ApiTags } from '@nestjs/swagger';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  CameraCalibrationReadinessIngestSchema,
  type CameraCalibrationReadinessIngestInput,
} from '@veyviz/shared/dist/domain/camera-calibration';
import { RequirePermission } from '../../auth/permissions.decorator';
import { Roles } from '../../auth/roles.decorator';
import { ServiceClientPrincipalGuard } from '../../auth/service-client-principal.guard';
import { Tenant } from '../../auth/tenant.decorator';
import { asRpcBody } from '../../common/internal-payload';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { CameraCalibrationReadinessService } from './camera-calibration-readiness.service';

@ApiTags('camera-calibration-readiness')
@Controller('api/topology')
export class CameraCalibrationReadinessController {
  constructor(private readonly readiness: CameraCalibrationReadinessService) {}

  @Post('calibration-readiness')
  @UseGuards(ServiceClientPrincipalGuard)
  @RequirePermission('topology.calibration_readiness.write')
  ingest(
    @Tenant() tenantId: string,
    @Body(new ZodValidationPipe(CameraCalibrationReadinessIngestSchema))
    body: CameraCalibrationReadinessIngestInput,
    @Req() request: Request & { user: RequestUser },
    @Headers('x-veyviz-measurement-work') workHeader?:unknown,
  ) {
    return this.readiness.ingest(
      tenantId,
      asRpcBody({ ...body, workerId: request.user.sub }),
      request.user,
      workHeader,
    );
  }

  @Get('cameras/:registryId/calibration-readiness')
  @Roles('admin', 'viewer')
  @RequirePermission('topology.polygons.read')
  get(@Tenant() tenantId: string, @Param('registryId') registryId: string, @Query('view') view?:string, @Req() request?: Request & {user: RequestUser}) {
    return view==='output-v1'?this.readiness.get(tenantId, registryId,view,request?.user,request?.ip):this.readiness.get(tenantId, registryId,view);
  }
}
