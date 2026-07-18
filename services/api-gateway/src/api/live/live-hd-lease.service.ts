import { Injectable } from '@nestjs/common';
import type { RequestUser } from '../../auth/types';
import { LiveControlClient } from './live-control.client';
import { LiveService } from './live.service';
import type {
  LiveHdLeaseCreateInput,
  LiveHdLeaseReleaseInput,
  LiveHdLeaseRenewInput,
} from './live-hd-lease.types';

@Injectable()
export class LiveHdLeaseService {
  constructor(
    private readonly liveService: LiveService,
    private readonly owner: LiveControlClient,
  ) {}

  async createLease(
    input: LiveHdLeaseCreateInput,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const identity = this.owner.identity(tenantId, user);
    await this.liveService.authorizeStreamAccess(
      identity.tenantId,
      user,
      sourceIp,
      { agentId: input.agentId, cameraId: input.cameraId },
    );
    return await this.owner.createHd({ ...input, ...identity });
  }

  async renewLease(
    leaseId: string,
    input: LiveHdLeaseRenewInput,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const identity = this.owner.identity(tenantId, user);
    const context = await this.owner.leaseContext(
      'hd',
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
      );
    }
    return await this.owner.renewHd(leaseId, { ...input, ...identity });
  }

  async releaseLease(
    leaseId: string,
    input: LiveHdLeaseReleaseInput,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const identity = this.owner.identity(tenantId, user);
    const context = await this.owner.leaseContext(
      'hd',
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
      );
    }
    return await this.owner.releaseHd(leaseId, { ...input, ...identity });
  }

  async legacyHdControl(
    body: {
      agentId: string;
      cameraId: string;
      hdForward: boolean;
      ttlSec?: number;
      reason?: string;
    },
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const identity = this.owner.identity(tenantId, user);
    await this.liveService.authorizeStreamAccess(
      identity.tenantId,
      user,
      sourceIp,
      { agentId: body.agentId, cameraId: body.cameraId },
    );
    return await this.owner.legacyHd({ ...body, ...identity });
  }

  async status(
    tenantId: string,
    agentId: string,
    cameraId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const identity = this.owner.identity(tenantId, user);
    await this.liveService.authorizeStreamAccess(
      identity.tenantId,
      user,
      sourceIp,
      { agentId, cameraId },
    );
    return await this.owner.hdStatus({
      tenantId: identity.tenantId,
      agentId,
      cameraId,
    });
  }

  async transcoderDemandSourcePaths(
    entries: Array<{
      tenantId: string;
      agentId: string;
      cameraId: string;
      sourcePath: string;
    }>,
  ) {
    const result = await this.owner.demand('hd', entries);
    return new Set(result.paths);
  }
}
