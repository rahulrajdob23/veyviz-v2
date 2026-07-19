import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { LiveTranscoderInternalGuard } from '../../auth/live-transcoder-internal.guard';
import { RtspAuthService } from '../../services/rtsp-auth.service';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { LiveHdLeaseService } from '../live/live-hd-lease.service';
import { LiveSdTranscodeLeaseService } from '../live/live-sd-transcode-lease.service';
import { LiveControlClient } from '../live/live-control.client';

const ReadySourceEntrySchema = z.object({
  tenantId: z.string().trim().min(1),
  agentId: z.string().trim().min(1),
  cameraId: z.string().trim().min(1),
  sourcePath: z
    .string()
    .trim()
    .min(1)
    .regex(/\/(?:hd_source|sd)$/),
  targetPath: z
    .string()
    .trim()
    .min(1)
    .regex(/\/(?:hd_hevc|sd_h264)$/)
    .optional(),
});
const ReadySourcesSchema = z
  .object({
    paths: z
      .array(
        z
          .string()
          .trim()
          .min(1)
          .regex(/\/(?:hd_source|sd)$/),
      )
      .min(1)
      .max(1000)
      .optional(),
    entries: z.array(ReadySourceEntrySchema).max(1000).optional(),
  })
  .refine((value) => Boolean(value.paths?.length || value.entries?.length), {
    message: 'paths or entries are required',
  });

const PublishTicketSchema = z.object({
  tenantId: z.string().trim().min(1),
  agentId: z.string().trim().min(1),
  cameraId: z.string().trim().min(1),
  sourcePath: z
    .string()
    .trim()
    .min(1)
    .regex(/\/(?:hd_source|sd)$/)
    .optional(),
  targetPath: z
    .string()
    .trim()
    .min(1)
    .regex(/\/(?:hd_hevc|sd_h264)$/)
    .optional(),
});
const ReadTicketSchema = z.object({
  tenantId: z.string().trim().min(1),
  agentId: z.string().trim().min(1),
  cameraId: z.string().trim().min(1),
  sourcePath: z
    .string()
    .trim()
    .min(1)
    .regex(/\/(?:hd_source|sd)$/),
  targetPath: z
    .string()
    .trim()
    .min(1)
    .regex(/\/(?:hd_hevc|sd_h264)$/),
});

type ReadySourcesInput = z.infer<typeof ReadySourcesSchema>;
type PublishTicketInput = z.infer<typeof PublishTicketSchema>;
type ReadTicketInput = z.infer<typeof ReadTicketSchema>;

function cameraStreamPath(
  body: Pick<ReadTicketInput, 'tenantId' | 'agentId' | 'cameraId'>,
  variant: 'sd' | 'sd_h264' | 'hd_source' | 'hd_hevc',
): string {
  return `tenants/${body.tenantId.trim()}/agents/${body.agentId.trim()}/${body.cameraId.trim()}/${variant}`;
}

function normalizePath(path: string): string {
  return path.trim().replace(/^\/+/, '');
}

@ApiTags('internal')
@Controller('/api/internal/live-transcoder')
export class LiveTranscoderInternalController {
  constructor(
    private readonly rtspAuth: RtspAuthService,
    private readonly hdLeases: LiveHdLeaseService,
    private readonly sdH264Leases: LiveSdTranscodeLeaseService,
    private readonly liveControl: LiveControlClient,
  ) {}

  @Post('ready-sources')
  @UseGuards(LiveTranscoderInternalGuard)
  async readySources(
    @Body(new ZodValidationPipe(ReadySourcesSchema))
    body: ReadySourcesInput,
  ) {
    const normalizedEntries = (body.entries ?? []).map((entry) => ({
      tenantId: entry.tenantId.trim(),
      agentId: entry.agentId.trim(),
      cameraId: entry.cameraId.trim(),
      sourcePath: entry.sourcePath.replace(/^\/+/, ''),
      targetPath: entry.targetPath?.replace(/^\/+/, ''),
    }));
    const requestedPaths = normalizedEntries.length
      ? normalizedEntries.map((entry) => entry.sourcePath)
      : (body.paths ?? []).map((path) => path.replace(/^\/+/, ''));
    const readiness = await this.liveControl.readiness(requestedPaths);
    const readyPaths = new Set(readiness.readyPaths);
    let demandPaths = new Set<string>();
    if (normalizedEntries.length) {
      const hdEntries = normalizedEntries.filter((entry) =>
        entry.sourcePath.endsWith('/hd_source'),
      );
      const sdEntries = normalizedEntries.filter((entry) =>
        entry.sourcePath.endsWith('/sd'),
      );
      demandPaths = new Set([
        ...(await this.hdLeases.transcoderDemandSourcePaths(hdEntries)),
        ...(await this.sdH264Leases.transcoderDemandSourcePaths(sdEntries)),
      ]);
    } else {
      demandPaths = new Set(requestedPaths);
    }
    return {
      data: {
        readyPaths: requestedPaths.filter((path) => readyPaths.has(path)),
        demandPaths: requestedPaths.filter((path) => demandPaths.has(path)),
        tracksByPath: Object.fromEntries(
          requestedPaths
            .filter((path) => readyPaths.has(path))
            .map((path) => [path, readiness.detailsByPath[path]?.tracks ?? []]),
        ),
        controlUnavailable: false,
      },
    };
  }

  @Post('publish-ticket')
  @UseGuards(LiveTranscoderInternalGuard)
  async publishTicket(
    @Body(new ZodValidationPipe(PublishTicketSchema))
    body: PublishTicketInput,
  ) {
    const target = this.resolveTarget(body);
    await this.requireActiveDemand(body, target.sourcePath, target.demandKind);
    const issued = await this.rtspAuth.issuePublishTicket({
      tenantId: body.tenantId,
      subject: 'veyviz-live-transcoder',
      agentId: body.agentId,
      cameraId: body.cameraId,
      variant: target.variant,
      path: target.path,
      workloadKind: 'live-transcoder',
      workloadSourceVariant: target.sourceVariant,
    });

    return {
      data: {
        agentId: body.agentId,
        cameraId: body.cameraId,
        variant: target.variant,
        path: target.path,
        token: issued.token,
        expiresAt: issued.expiresAt,
        refreshAt: issued.refreshAt,
      },
    };
  }

  @Post('read-ticket')
  @UseGuards(LiveTranscoderInternalGuard)
  async readTicket(
    @Body(new ZodValidationPipe(ReadTicketSchema))
    body: ReadTicketInput,
  ) {
    const source = this.resolveSource(body);
    await this.requireActiveDemand(body, source.path, source.demandKind);
    const issued = await this.rtspAuth.issueReadTicket({
      tenantId: body.tenantId,
      subject: 'veyviz-live-transcoder',
      principalType: 'client',
      clientSurface: 'machine',
      workloadKind: 'live-transcoder',
      workloadTargetVariant: source.targetVariant,
      agentId: body.agentId,
      cameraId: body.cameraId,
      variant: source.variant,
      path: source.path,
    });

    return {
      data: {
        agentId: body.agentId,
        cameraId: body.cameraId,
        variant: source.variant,
        path: source.path,
        token: issued.token,
        expiresAt: issued.expiresAt,
        expiresInSec: issued.expiresInSec,
      },
    };
  }

  private resolveTarget(body: PublishTicketInput) {
    const sourcePath =
      body.sourcePath !== undefined
        ? normalizePath(body.sourcePath)
        : cameraStreamPath(body, 'hd_source');
    const targetPath =
      body.targetPath !== undefined
        ? normalizePath(body.targetPath)
        : cameraStreamPath(body, 'hd_hevc');

    if (
      sourcePath === cameraStreamPath(body, 'sd') &&
      targetPath === cameraStreamPath(body, 'sd_h264')
    ) {
      return {
        variant: 'sd_h264' as const,
        path: targetPath,
        sourcePath,
        sourceVariant: 'sd' as const,
        demandKind: 'sd_h264' as const,
      };
    }
    if (
      sourcePath === cameraStreamPath(body, 'hd_source') &&
      targetPath === cameraStreamPath(body, 'hd_hevc')
    ) {
      return {
        variant: 'hd_hevc' as const,
        path: targetPath,
        sourcePath,
        sourceVariant: 'hd_source' as const,
        demandKind: 'hd' as const,
      };
    }
    throw new BadRequestException(
      'sourcePath and targetPath must be sd->sd_h264 or hd_source->hd_hevc',
    );
  }

  private resolveSource(body: ReadTicketInput) {
    const sourcePath = normalizePath(body.sourcePath);
    const targetPath = normalizePath(body.targetPath);

    if (
      sourcePath === cameraStreamPath(body, 'sd') &&
      targetPath === cameraStreamPath(body, 'sd_h264')
    ) {
      return {
        variant: 'sd' as const,
        path: sourcePath,
        targetVariant: 'sd_h264' as const,
        demandKind: 'sd_h264' as const,
      };
    }
    if (
      sourcePath === cameraStreamPath(body, 'hd_source') &&
      targetPath === cameraStreamPath(body, 'hd_hevc')
    ) {
      return {
        variant: 'hd_source' as const,
        path: sourcePath,
        targetVariant: 'hd_hevc' as const,
        demandKind: 'hd' as const,
      };
    }
    throw new BadRequestException(
      'sourcePath and targetPath must be sd->sd_h264 or hd_source->hd_hevc',
    );
  }

  private async requireActiveDemand(
    body: Pick<ReadTicketInput, 'tenantId' | 'agentId' | 'cameraId'>,
    sourcePath: string,
    demandKind: 'hd' | 'sd_h264',
  ) {
    const entries = [
      {
        tenantId: body.tenantId.trim(),
        agentId: body.agentId.trim(),
        cameraId: body.cameraId.trim(),
        sourcePath,
      },
    ];
    const paths =
      demandKind === 'hd'
        ? await this.hdLeases.transcoderDemandSourcePaths(entries)
        : await this.sdH264Leases.transcoderDemandSourcePaths(entries);
    if (!paths.has(sourcePath)) {
      throw new ForbiddenException(
        'transcoder demand is not active for this camera',
      );
    }
  }
}
