import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, ServiceUnavailableException,
} from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { ExactCrossingAdapterError, ExactCrossingBridgeAdapter, loadExactCrossingAdapterConfig } from './exact-crossing-bridge-adapter';
import { ExactCrossingError } from './exact-crossing-ledger';

/** Public machine intake shares the exact writer; it owns no connection, counter or separate store. */
@Injectable()
export class ExactCrossingMachineIntakeService {
  private adapter?: Promise<ExactCrossingBridgeAdapter>;
  constructor(@InjectConnection() private readonly connection: Connection) {}

  supportsTenant(tenantId: string): boolean {
    try {
      const config = loadExactCrossingAdapterConfig(process.env);
      return config?.contractVersion === 2 && config.assignments.some(
        assignment => assignment.tenantId === tenantId && assignment.allowedContractVersions.includes(2),
      ) || false;
    } catch {
      return false;
    }
  }

  commissioningBoundaries(tenantId: string, registryId: string): string[] {
    try {
      const config = loadExactCrossingAdapterConfig(process.env);
      if (config?.contractVersion !== 2) return [];
      return config.assignments.filter(assignment =>
        assignment.tenantId === tenantId && assignment.canonicalCameraId === registryId &&
        assignment.requireIssuedConfiguration === true && assignment.allowedContractVersions.includes(2),
      ).map(assignment => assignment.boundaryId);
    } catch {
      return [];
    }
  }

  private async writer() {
    if (!this.adapter) {
      const config = loadExactCrossingAdapterConfig(process.env);
      if (!config) throw new ServiceUnavailableException({ code: 'crossing_intake_unavailable', retryable: true });
      this.adapter = ExactCrossingBridgeAdapter.initialize(config, this.connection);
    }
    const attempt = this.adapter;
    try { return await attempt; }
    catch (error) { if (this.adapter === attempt) this.adapter = undefined; throw error; }
  }

  async submit(tenantId: string, publisherId: string, body: unknown) {
    try {
      return await (await this.writer()).acceptMachineObservation({ tenantId, publisherId }, body);
    } catch (error) {
      if (error instanceof ServiceUnavailableException) throw error;
      if (error instanceof ExactCrossingAdapterError) {
        if (error.code === 'unresolved_scope')
          throw new ForbiddenException({ code: error.code, retryable: false });
        if (error.code === 'configuration_unavailable' || error.code === 'configuration_invalid' ||
            error.code === 'configuration_stale')
          throw new ConflictException({ code: error.code, retryable: false });
        if (error.code === 'invalid_item')
          throw new BadRequestException({ code: error.code, retryable: false });
      }
      if (error instanceof ExactCrossingError && !error.retryable) {
        if (error.code === 'content_conflict')
          throw new ConflictException({ code: error.code, retryable: false });
        if (error.code === 'forbidden')
          throw new ForbiddenException({ code: error.code, retryable: false });
        throw new BadRequestException({ code: error.code, retryable: false });
      }
      // Unknown commit outcomes must retry the same immutable event; never expose datastore errors.
      throw new ServiceUnavailableException({ code: 'crossing_intake_unavailable', retryable: true });
    }
  }
}
