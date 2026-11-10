import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Req,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Tenant } from '../../auth/tenant.decorator';
import { RequirePermission } from '../../auth/permissions.decorator';
import { ZodValidationPipe } from '../../common/zod.pipe';
import {
  ForensicsCallbackInput,
  ForensicsCallbackSchema,
  ForensicsCancelRequestInput,
  ForensicsCancelRequestSchema,
  ForensicsRetryRequestInput,
  ForensicsRetryRequestSchema,
  ForensicsSearchParams,
  ForensicsSearchParamsSchema,
  ForensicsSearchRequestSchema,
  ForensicsSearchRequestInput,
  ForensicsSearchStatusDto,
  ForensicsPhotoSubjectReserveSchema,
  type ForensicsPhotoSubjectReserveInput,
  ForensicsPhotoPolicyRevisionSchema,
  type ForensicsPhotoPolicyRevisionInput,
} from '../../dto/forensics.dto';
import { ForensicsClientPrincipalGuard } from './client-principal.guard';
import { ForensicsService } from './forensics.service';
import type { Request } from 'express';
import type { RequestUser } from '../../auth/types';
import { resolveAiServiceDeploymentMode, ForensicsEvidenceUploadRequestSchema, ForensicsEvidenceUploadLookupSchema,
  type ForensicsEvidenceUploadRequest, type ForensicsEvidenceUploadLookup } from '@veyviz/contracts';

@ApiTags('forensics')
@Controller('api/forensics')
export class ForensicsController {
  constructor(private readonly forensicsService: ForensicsService) {}

  @Post('photo-subjects')
  @RequirePermission('forensics.searches.execute')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  createPhotoSubject(@Body(new ZodValidationPipe(ForensicsPhotoSubjectReserveSchema)) body: ForensicsPhotoSubjectReserveInput,
    @Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser }) {
    return this.forensicsService.createPhotoSubject(body, tenantId, req.user, req.ip);
  }
  @Get('photo-subjects/:id')
  @RequirePermission('forensics.searches.execute')
  getPhotoSubject(@Param(new ZodValidationPipe(ForensicsSearchParamsSchema)) params: ForensicsSearchParams,
    @Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser }) {
    return this.forensicsService.getPhotoSubject(params.id, tenantId, req.user, req.ip);
  }

  @Post('photo-subjects/:id/complete')
  @RequirePermission('forensics.searches.execute')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  completePhotoSubject(@Param(new ZodValidationPipe(ForensicsSearchParamsSchema)) params: ForensicsSearchParams,
    @Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser }) {
    return this.forensicsService.completePhotoSubject(params.id, tenantId, req.user, req.ip);
  }

  @Post('photo-subjects/:id/revoke')
  @RequirePermission('forensics.searches.execute')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  revokePhotoSubject(@Param(new ZodValidationPipe(ForensicsSearchParamsSchema)) params: ForensicsSearchParams,
    @Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser }) {
    return this.forensicsService.revokePhotoSubject(params.id, tenantId, req.user, req.ip);
  }

  @Post('photo-policy')
  @RequirePermission('forensics.photo_policy.configure')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  revisePhotoPolicy(@Body(new ZodValidationPipe(ForensicsPhotoPolicyRevisionSchema)) body: ForensicsPhotoPolicyRevisionInput,
    @Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser }) {
    return this.forensicsService.revisePhotoPolicy(body, tenantId, req.user);
  }

  @Post('searches')
  @RequirePermission('forensics.searches.execute')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Start a tenant-scoped forensics search' })
  @ApiOkResponse({ type: ForensicsSearchStatusDto })
  async startSearch(
    @Body(new ZodValidationPipe(ForensicsSearchRequestSchema))
    body: ForensicsSearchRequestInput,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.forensicsService.startSearch(
      body,
      tenantId,
      req.user,
      sourceIp,
    );
  }

  @Get('searches/:id')
  @RequirePermission('forensics.searches.read')
  @ApiOperation({ summary: 'Fetch forensics search status and results' })
  @ApiOkResponse({ type: ForensicsSearchStatusDto })
  getStatus(
    @Param(new ZodValidationPipe(ForensicsSearchParamsSchema))
    params: ForensicsSearchParams,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.forensicsService.getStatus(
      params.id,
      tenantId,
      req.user,
      sourceIp,
    );
  }

  @Post('searches/:id/cancel')
  @RequirePermission('forensics.searches.execute')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Cancel active tasks in an owned forensics search' })
  @ApiOkResponse({ type: ForensicsSearchStatusDto })
  cancelSearch(
    @Param(new ZodValidationPipe(ForensicsSearchParamsSchema))
    params: ForensicsSearchParams,
    @Body(new ZodValidationPipe(ForensicsCancelRequestSchema))
    body: ForensicsCancelRequestInput,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.forensicsService.cancelSearch(
      params.id,
      body,
      tenantId,
      req.user,
      req.ip ?? req.socket?.remoteAddress,
    );
  }

  @Post('searches/:id/retry')
  @RequirePermission('forensics.searches.execute')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Retry unsuccessful tasks with fresh owner authority',
  })
  @ApiOkResponse({ type: ForensicsSearchStatusDto })
  retrySearch(
    @Param(new ZodValidationPipe(ForensicsSearchParamsSchema))
    params: ForensicsSearchParams,
    @Body(new ZodValidationPipe(ForensicsRetryRequestSchema))
    body: ForensicsRetryRequestInput,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.forensicsService.retrySearch(
      params.id,
      body,
      tenantId,
      req.user,
      req.ip ?? req.socket?.remoteAddress,
    );
  }

  @Post('webhook')
  @RequirePermission('forensics.callbacks.write')
  @UseGuards(ForensicsClientPrincipalGuard)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @ApiOperation({ summary: 'Accept processor callbacks forensics search jobs' })
  async handleWebhook(
    @Body(new ZodValidationPipe(ForensicsCallbackSchema))
    body: ForensicsCallbackInput,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    this.assertCloudCallbackMode();
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.forensicsService.handleCallback(
      body,
      tenantId,
      req.user,
      sourceIp,
    );
  }

  @Post('evidence/upload-url')
  @RequirePermission('forensics.callbacks.write')
  @UseGuards(ForensicsClientPrincipalGuard)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @ApiOperation({ summary: 'Reserve private evidence for an assigned active Forensics task' })
  createEvidenceUpload(@Body(new ZodValidationPipe(ForensicsEvidenceUploadRequestSchema)) body: ForensicsEvidenceUploadRequest,
    @Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser }) {
    this.assertCloudCallbackMode();
    return this.forensicsService.createEvidenceUpload(body, tenantId, req.user);
  }

  @Post('evidence/upload-complete')
  @RequirePermission('forensics.callbacks.write')
  @UseGuards(ForensicsClientPrincipalGuard)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @ApiOperation({ summary: 'Verify uploaded private evidence before a Forensics result callback' })
  completeEvidenceUpload(@Body(new ZodValidationPipe(ForensicsEvidenceUploadLookupSchema)) body: ForensicsEvidenceUploadLookup,
    @Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser }) {
    this.assertCloudCallbackMode();
    return this.forensicsService.completeEvidenceUpload(body, tenantId, req.user);
  }

  @Post('callbacks/search-results')
  @RequirePermission('forensics.callbacks.write')
  @UseGuards(ForensicsClientPrincipalGuard)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Accept processor callbacks for forensics search jobs',
  })
  async handleCallback(
    @Body(new ZodValidationPipe(ForensicsCallbackSchema))
    body: ForensicsCallbackInput,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    this.assertCloudCallbackMode();
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.forensicsService.handleCallback(
      body,
      tenantId,
      req.user,
      sourceIp,
    );
  }

  private assertCloudCallbackMode() {
    try {
      if (resolveAiServiceDeploymentMode(process.env.AI_SERVICE_DEPLOYMENT_MODE) !== 'cloud')
        throw new ServiceUnavailableException('Processor callbacks are disabled in on-premise mode');
    } catch (error) {
      if (error instanceof ServiceUnavailableException) throw error;
      throw new ServiceUnavailableException('AI service deployment mode is invalid');
    }
  }
}
