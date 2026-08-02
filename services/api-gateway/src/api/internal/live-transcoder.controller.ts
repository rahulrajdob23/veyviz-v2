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

const ClaimRefSchema = z.object({
  targetPath: z
    .string()
    .trim()
    .min(1)
    .regex(/\/(?:hd_hevc|sd_h264)$/),
  claimId: z.string().uuid(),
});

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
  claimEligible: z.boolean().default(true),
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
    ownerId: z
      .string()
      .trim()
      .min(1)
      .max(180)
      .regex(/^[A-Za-z0-9._-]+$/)
      .optional(),
    claimTtlMs: z.number().int().min(5_000).max(60_000).default(15_000),
    totalLimit: z.number().int().min(1).max(100).default(1),
    sdH264Limit: z.number().int().min(1).max(100).default(1),
    previousClaims: z.array(ClaimRefSchema).max(100).default([]),
    entries: z.array(ReadySourceEntrySchema).max(1000).optional(),
  })
  .refine((value) => Boolean(value.paths?.length || value.entries?.length), {
    message: 'paths or entries are required',
  })
  .refine((value) => !value.previousClaims.length || Boolean(value.ownerId), {
    message: 'ownerId is required with previousClaims',
  });

const PublishTicketSchema = z
  .object({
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
    ownerId: z
      .string()
      .trim()
      .min(1)
      .max(180)
      .regex(/^[A-Za-z0-9._-]+$/)
      .optional(),
    claimId: z.string().uuid().optional(),
    fence: z.number().int().min(1).optional(),
    takeover: z.boolean().default(false),
  })
  .refine(
    (value) =>
      [value.ownerId, value.claimId, value.fence].every(
        (entry) => entry === undefined,
      ) ||
      [value.ownerId, value.claimId, value.fence].every(
        (entry) => entry !== undefined,
      ),
    { message: 'ownerId, claimId and fence must be provided together' },
  );
const ReleaseClaimsSchema = z.object({
  ownerId: z
    .string()
    .trim()
    .min(1)
    .max(180)
    .regex(/^[A-Za-z0-9._-]+$/),
  claims: z.array(ClaimRefSchema).max(100),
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
      claimEligible: entry.claimEligible,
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
    const claimEntries = normalizedEntries.filter(
      (entry) =>
        body.ownerId &&
        entry.claimEligible &&
        entry.targetPath &&
        readyPaths.has(entry.sourcePath) &&
        demandPaths.has(entry.sourcePath) &&
        this.isCanonicalTranscodePair(entry),
    );
    const ownership = body.ownerId
      ? await this.liveControl.claimTranscoderTargets({
          ownerId: body.ownerId,
          targetPaths: claimEntries.map((entry) => entry.targetPath as string),
          previousClaims: body.previousClaims.map((claim) => ({
            targetPath: normalizePath(claim.targetPath),
            claimId: claim.claimId,
          })),
          ttlMs: body.claimTtlMs,
          totalLimit: body.totalLimit,
          sdH264Limit: Math.min(body.sdH264Limit, body.totalLimit),
        })
      : undefined;
    const sourceByTarget = new Map(
      claimEntries.map((entry) => [
        entry.targetPath as string,
        entry.sourcePath,
      ]),
    );
    const claims = (ownership?.claims ?? [])
      .map((claim) => ({
        ...claim,
        sourcePath: sourceByTarget.get(claim.targetPath),
      }))
      .filter((claim) => Boolean(claim.sourcePath));
    return {
      data: {
        readyPaths: requestedPaths.filter((path) => readyPaths.has(path)),
        demandPaths: requestedPaths.filter((path) => demandPaths.has(path)),
        ...(body.ownerId
          ? {
              ownershipMode: 'coordinated',
              ownedPaths: claims.map((claim) => claim.sourcePath),
              claims,
            }
          : { ownershipMode: 'legacy' }),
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
    const ownershipRequired =
      process.env.LIVE_TRANSCODER_OWNERSHIP_REQUIRED?.trim().toLowerCase() ===
      'true';
    if (body.ownerId && body.claimId && body.fence) {
      await this.liveControl.assertTranscoderTargetClaim({
        ownerId: body.ownerId,
        targetPath: target.path,
        claimId: body.claimId,
        fence: body.fence,
      });
      if (ownershipRequired && body.takeover) {
        await this.rtspAuth.kickPublishersForPaths([target.path]);
      }
    } else if (ownershipRequired) {
      throw new ForbiddenException(
        'current transcoder target ownership is required',
      );
    }
    const issued = await this.rtspAuth.issuePublishTicket({
      tenantId: body.tenantId,
      subject: 'veyviz-live-transcoder',
      agentId: body.agentId,
      cameraId: body.cameraId,
      variant: target.variant,
      path: target.path,
      workloadKind: 'live-transcoder',
      workloadSourceVariant: target.sourceVariant,
      transcoderOwnerId: body.ownerId,
      transcoderClaimId: body.claimId,
      transcoderFence: body.fence,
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

  @Post('release-claims')
  @UseGuards(LiveTranscoderInternalGuard)
  async releaseClaims(
    @Body(new ZodValidationPipe(ReleaseClaimsSchema))
    body: z.infer<typeof ReleaseClaimsSchema>,
  ) {
    return {
      data: await this.liveControl.releaseTranscoderTargets({
        ownerId: body.ownerId,
        claims: body.claims.map((claim) => ({
          targetPath: normalizePath(claim.targetPath),
          claimId: claim.claimId,
        })),
      }),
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

  private isCanonicalTranscodePair(entry: {
    tenantId: string;
    agentId: string;
    cameraId: string;
    sourcePath: string;
    targetPath?: string;
  }) {
    const identity = {
      tenantId: entry.tenantId,
      agentId: entry.agentId,
      cameraId: entry.cameraId,
    };
    return (
      (entry.sourcePath === cameraStreamPath(identity, 'sd') &&
        entry.targetPath === cameraStreamPath(identity, 'sd_h264')) ||
      (entry.sourcePath === cameraStreamPath(identity, 'hd_source') &&
        entry.targetPath === cameraStreamPath(identity, 'hd_hevc'))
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
