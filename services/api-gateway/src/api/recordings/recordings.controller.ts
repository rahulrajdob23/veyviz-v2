import {
  Body,
  Put,
  Controller,
  Delete,
  Get,
  GoneException,
  Param,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { RecordingListQuery, RecordingListQuerySchema } from '../../dto/common';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { RecordingsService } from './recordings.service';
import {
  RecordingListResponseDto,
  RecordingSignedUrlParams,
  RecordingSignedUrlParamsSchema,
} from '../../dto/recordings.dto';
import { Tenant } from '../../auth/tenant.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RequirePermission } from '../../auth/permissions.decorator';
import type { Request } from 'express';
import type { RequestUser } from '../../auth/types';
import { RecordingRetentionConfigureInputSchema } from '@veyviz/contracts';

@ApiTags('recordings')
@Controller('api/recordings')
export class RecordingsController {
  constructor(private readonly recordingsService: RecordingsService) {}

  @Get()
  @Roles('admin', 'viewer')
  @RequirePermission('recording.files.read')
  @ApiOperation({
    summary: 'List recordings',
    description:
      'Returns recording metadata only. Use the authenticated media proxy route to stream recording clips.',
  })
  @ApiOkResponse({ type: RecordingListResponseDto })
  list(
    @Query(new ZodValidationPipe(RecordingListQuerySchema))
    query: RecordingListQuery,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.recordingsService.list(query, tenantId, req.user, sourceIp);
  }

  @Get(':id/signed-url')
  @Roles('admin', 'viewer')
  @RequirePermission('recording.signed_urls.export')
  @ApiOperation({
    summary: 'Legacy direct playback URL endpoint',
    description:
      'Disabled for human HTTP traffic. Use /web-api/media/recordings/:id/clip so private media stays behind authenticated proxy streaming.',
  })
  @ApiParam({
    name: 'id',
    description: 'Recording identifier (id field or MongoDB ObjectId).',
  })
  signedUrl(
    @Param(new ZodValidationPipe(RecordingSignedUrlParamsSchema))
    params: RecordingSignedUrlParams,
  ) {
    throw new GoneException({
      error: 'RECORDING_SIGNED_READ_URL_DISABLED',
      mediaProxyPath: `/web-api/media/recordings/${encodeURIComponent(params.id)}/clip`,
    });
  }

  @Put('cameras/:id/retention')
  @Roles('admin')
  @RequirePermission('recording.retention.configure')
  @ApiOperation({ summary: 'Configure future-capture retention without changing existing footage' })
  configureRetention(
    @Param(new ZodValidationPipe(RecordingSignedUrlParamsSchema)) params: RecordingSignedUrlParams,
    @Tenant() tenantId: string,
    @Body(new ZodValidationPipe(RecordingRetentionConfigureInputSchema)) input: unknown,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.recordingsService.configureRetention(params.id, input, tenantId, req.user,
      req.ip ?? req.socket?.remoteAddress,
      typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'] : undefined);
  }

  @Delete(':id')
  @Roles('admin')
  @RequirePermission('recording.files.delete')
  @ApiOperation({
    summary: 'Delete an authorized recording after confirmed physical disposition',
  })
  @ApiParam({
    name: 'id',
    description: 'Recording identifier (id field or MongoDB ObjectId).',
  })
  delete(
    @Param(new ZodValidationPipe(RecordingSignedUrlParamsSchema))
    params: RecordingSignedUrlParams,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.recordingsService.delete(
      params.id,
      tenantId,
      req.user,
      sourceIp,
      typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'] : undefined,
    );
  }

  @Get(':id')
  @Roles('admin', 'viewer')
  @RequirePermission('recording.files.read')
  @ApiOperation({ summary: 'Read authorized recording metadata' })
  get(
    @Param(new ZodValidationPipe(RecordingSignedUrlParamsSchema))
    params: RecordingSignedUrlParams,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.recordingsService.getMetadataForForensics(
      params.id,
      tenantId,
      req.user,
      req.ip ?? req.socket?.remoteAddress,
    );
  }
}
