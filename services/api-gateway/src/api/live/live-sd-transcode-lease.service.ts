import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { RequestUser } from '../../auth/types';
import { LiveControlClient } from './live-control.client';
import { LiveService } from './live.service';
import type {
  LiveSdTranscodeLeaseCreateInput,
  LiveSdTranscodeLeaseResponse,
  LiveSdTranscodeLeaseReleaseInput,
  LiveSdTranscodeLeaseRenewInput,
} from './live-sd-transcode-lease.types';

@Injectable()
export class LiveSdTranscodeLeaseService {
  constructor(
    private readonly liveService: LiveService,
    private readonly owner: LiveControlClient,
  ) {}

  async createLease(
    input: LiveSdTranscodeLeaseCreateInput,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ): Promise<LiveSdTranscodeLeaseResponse>;
  async createLease(
    input: LiveSdTranscodeLeaseCreateInput,
    tenantId: string,
    user: RequestUser | undefined,
    sourceIp: string | undefined,
    viewerDemand: boolean,
    requestId?: string,
  ): Promise<Omit<LiveSdTranscodeLeaseResponse, 'playback'>>;
  async createLease(
    input: LiveSdTranscodeLeaseCreateInput,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
    viewerDemand = false,
    requestId?: string,
  ) {
    const identity = this.owner.identity(tenantId, user);
    const startedAt = performance.now();
    await this.liveService.authorizeStreamAccess(
      identity.tenantId,
      user,
      sourceIp,
      { agentId: input.agentId, cameraId: input.cameraId },
      viewerDemand ? 'registry' : 'live',
    );
    const authorizedAt = performance.now();
    const result = viewerDemand
      ? await this.owner.createSd({ ...input, ...identity }, true)
      : await this.owner.createSd({ ...input, ...identity });
    this.logViewerLeaseTiming(requestId, 'create', startedAt, startedAt, authorizedAt);
    return result;
  }

  async renewLease(
    leaseId: string,
    input: LiveSdTranscodeLeaseRenewInput,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
    viewerDemand = false,
    requestId?: string,
  ) {
    const identity = this.owner.identity(tenantId, user);
    const startedAt = performance.now();
    const context = await this.owner.leaseContext(
      viewerDemand ? 'sd_viewer' : 'sd_h264',
      identity.tenantId,
      leaseId,
      identity.ownerSubject,
    );
    const contextAt = performance.now();
    if (context.state === 'active') {
      await this.liveService.authorizeStreamAccess(
        identity.tenantId,
        user,
        sourceIp,
        { agentId: context.agentId, cameraId: context.cameraId },
        viewerDemand ? 'registry' : 'live',
      );
    }
    const authorizedAt = performance.now();
    const result = viewerDemand
      ? await this.owner.renewSd(leaseId, { ...input, ...identity }, true)
      : await this.owner.renewSd(leaseId, { ...input, ...identity });
    this.logViewerLeaseTiming(requestId, 'renew', startedAt, contextAt, authorizedAt);
    return result;
  }

  async releaseLease(
    leaseId: string,
    input: LiveSdTranscodeLeaseReleaseInput,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
    viewerDemand = false,
  ) {
    const identity = this.owner.identity(tenantId, user);
    const context = await this.owner.leaseContext(
      viewerDemand ? 'sd_viewer' : 'sd_h264',
      identity.tenantId,
      leaseId,
      identity.ownerSubject,
    );
    if (context.state === 'active') {
      await this.liveService.authorizeStreamAccess(
        identity.tenantId,
        user,
        sourceIp,
        { agentId: context.agentId, cameraId: context.cameraId },
        viewerDemand ? 'registry' : 'live',
      );
    }
    return viewerDemand
      ? await this.owner.releaseSd(leaseId, { ...input, ...identity }, true)
      : await this.owner.releaseSd(leaseId, { ...input, ...identity });
  }

  async transcoderDemandSourcePaths(
    entries: Array<{
      tenantId: string;
      agentId: string;
      cameraId: string;
      sourcePath: string;
    }>,
  ) {
    const result = await this.owner.demand('sd_h264', entries);
    return new Set(result.paths);
  }

  async waitForPlaybackReady(targetPath: string, timeoutMs = 12_000) {
    const path = targetPath?.trim();
    if (!path) {
      throw new ServiceUnavailableException(
        'compatible stream path is unavailable',
      );
    }
    const deadline = Date.now() + Math.max(1_000, Math.min(timeoutMs, 15_000));
    do {
      const readiness = await this.owner.readiness([path]);
      if (readiness.readyPaths.includes(path)) return;
      if (readiness.controlUnavailable) {
        throw new ServiceUnavailableException(
          'compatible stream readiness is unavailable',
        );
      }
      await delay(400);
    } while (Date.now() < deadline);
    throw new ServiceUnavailableException(
      'compatible stream is still preparing',
    );
  }

  private logViewerLeaseTiming(
    requestId: string | undefined,
    operation: 'create' | 'renew',
    startedAt: number,
    contextAt: number,
    authorizedAt: number,
  ) {
    if (!requestId) return;
    console.info(JSON.stringify({
      ts: new Date().toISOString(),
      event: 'gateway_viewer_lease_timing',
      requestId,
      operation,
      contextMs: Math.round(contextAt - startedAt),
      scopeMs: Math.round(authorizedAt - contextAt),
      ownerMs: Math.round(performance.now() - authorizedAt),
    }));
  }
}

function delay(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}
