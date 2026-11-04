import { Body, Controller, Headers, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  AiRuleMeasurementEventSchema,
  type AiRuleMeasurementEvent,
} from '@veyviz/shared/dist/domain/ai-rule-measurements';
import {
  CanonicalCameraMeasurementFrameV2Schema,
  type CanonicalCameraMeasurementFrameV2,
} from '@veyviz/shared/dist/domain/measurement-v2';
import {
  ExactCrossingObservationV1Schema,
  type ExactCrossingObservationV1,
} from '@veyviz/shared/dist/domain/exact-crossing-observation';
import { InternalOrServiceClientMediaIngestGuard } from '../../auth/internal-or-service-client-media-ingest.guard';
import { Tenant } from '../../auth/tenant.decorator';
import type { RequestUser } from '../../auth/types';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { AiRuleMeasurementsService } from './ai-rule-measurements.service';
import { MeasurementFrameBatchSchema, type MeasurementFrameBatch } from './measurement-frame-batch';
import {CaptureClockChallengeRequestSchema,FreshAssignedFrameSchema} from '@veyviz/contracts/dist/measurement-capture-clock-v1';

@ApiTags('ai-rule-measurements')
@Controller('api/topology')
export class AiRuleMeasurementsController {
  constructor(private readonly measurements: AiRuleMeasurementsService) {}

  @Post('ai-rule-measurements')
  @ApiOperation({
    summary: 'Ingest topology-validated AI rule measurement events',
  })
  @UseGuards(InternalOrServiceClientMediaIngestGuard)
  ingest(
    @Tenant() tenantId: string,
    @Body(new ZodValidationPipe(AiRuleMeasurementEventSchema))
    body: AiRuleMeasurementEvent,
  ) {
    return this.measurements.ingest(tenantId, body);
  }

  @Post('measurement-frames/v2')
  @ApiOperation({ summary: 'Durably ingest one canonical camera measurement frame' })
  @UseGuards(InternalOrServiceClientMediaIngestGuard)
  ingestFrame(
    @Tenant() tenantId: string,
    @Body(new ZodValidationPipe(CanonicalCameraMeasurementFrameV2Schema))
    body: CanonicalCameraMeasurementFrameV2,
    @Req() request: Request & { user?: RequestUser },
    @Headers('x-veyviz-measurement-work') workHeader?:unknown,
  ) {
    return this.measurements.ingestFrame(tenantId, body, request.user, workHeader);
  }

  @Post('measurement-frames/v2/batch')
  @HttpCode(200)
  @ApiOperation({ summary: 'Report durable outcomes for a bounded batch of canonical frames' })
  @UseGuards(InternalOrServiceClientMediaIngestGuard)
  ingestFrameBatch(
    @Tenant() tenantId: string,
    @Body(new ZodValidationPipe(MeasurementFrameBatchSchema)) body: MeasurementFrameBatch,
    @Req() request: Request & { user?: RequestUser },
    @Headers('x-veyviz-measurement-work') workHeader?: unknown,
  ) {
    return this.measurements.ingestFrameBatch(tenantId, body, request.user, workHeader);
  }

  @Post('crossing-observations/v1')
  @ApiOperation({ summary: 'Durably ingest a published line crossing and its processing progress' })
  @UseGuards(InternalOrServiceClientMediaIngestGuard)
  ingestCrossingObservation(
    @Tenant() tenantId: string,
    @Body(new ZodValidationPipe(ExactCrossingObservationV1Schema)) body: ExactCrossingObservationV1,
    @Req() request: Request & { user?: RequestUser },
  ) {
    return this.measurements.ingestCrossingObservation(tenantId, body, request.user);
  }

  @Post('measurement-frames/v2/capture-challenge')
  @UseGuards(InternalOrServiceClientMediaIngestGuard)
  issueCaptureChallenge(@Tenant() tenantId:string,
    @Body(new ZodValidationPipe(CaptureClockChallengeRequestSchema)) body:unknown,
    @Req() request:Request&{user?:RequestUser},
    @Headers('x-veyviz-measurement-work') workHeader?:unknown){
    return this.measurements.issueCaptureChallenge(tenantId,body,request.user,workHeader);
  }
  @Post('measurement-frames/v2/assigned/fresh')
  @UseGuards(InternalOrServiceClientMediaIngestGuard)
  ingestFreshAssignedFrame(@Tenant() tenantId:string,
    @Body(new ZodValidationPipe(FreshAssignedFrameSchema)) body:unknown,
    @Req() request:Request&{user?:RequestUser},
    @Headers('x-veyviz-measurement-work') workHeader?:unknown){
    return this.measurements.ingestFreshAssignedFrame(tenantId,body,request.user,workHeader);
  }

  @Post('measurement-frames/v2/assigned')
  @ApiOperation({ summary: 'Ingest one assigned frame and return per-binding outcomes' })
  @UseGuards(InternalOrServiceClientMediaIngestGuard)
  ingestAssignedFrame(
    @Tenant() tenantId: string,
    @Body(new ZodValidationPipe(CanonicalCameraMeasurementFrameV2Schema)) body: CanonicalCameraMeasurementFrameV2,
    @Req() request: Request & { user?: RequestUser },
    @Headers('x-veyviz-measurement-work') workHeader?: unknown,
  ) {
    return this.measurements.ingestAssignedFrame(tenantId, body, request.user, workHeader);
  }
}
