import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { ManualIncidentCommandSchema, ManualIncidentResultSchema, type ManualIncidentResult } from '@veyviz/contracts/dist/manual-incident-v1';
import { requireInternalServiceToken } from '../domains/internal-auth';

// The owner observes the canonical tenant camera before entering its transaction.
// The transaction compares/stores the receipt and persists the source and incident
// together; the observation is not a cross-service authorization lease. No notification is implied.
export interface ManualIncidentTransactionPort {
  commit(input: { tenantId: string; actorId: string; allowedCameraIds: string[]; commandId: string; registryId: string;
    summary: string; severity: 'low' | 'medium' | 'high' | 'critical'; digest: string }): Promise<{ digest: string; result: ManualIncidentResult }>;
}
export class ManualIncidentService {
  constructor(private readonly owner?: ManualIncidentTransactionPort) {}
  async create(raw: unknown): Promise<ManualIncidentResult> {
    if (!raw || typeof raw !== 'object') throw new BadRequestException('Manual incident is unavailable');
    requireInternalServiceToken(raw as { internalToken?: string });
    const parsed = ManualIncidentCommandSchema.safeParse(raw);
    if (!parsed.success) throw new BadRequestException('Manual incident is unavailable');
    const { tenantId, actorId, allowedCameraIds, body } = parsed.data;
    if (!allowedCameraIds.includes(body.registryId)) throw new ForbiddenException('Manual incident is unavailable');
    if (!this.owner) throw new ServiceUnavailableException('Manual incident owner is unavailable');
    const digest = createHash('sha256').update(JSON.stringify([tenantId, actorId, body.registryId, body.summary, body.severity])).digest('hex');
    const committed = await this.owner.commit({ tenantId, actorId, allowedCameraIds, commandId: body.commandId, registryId: body.registryId,
      summary: body.summary, severity: body.severity, digest });
    if (committed.digest !== digest) throw new ConflictException('Manual incident command conflict');
    const result = ManualIncidentResultSchema.safeParse(committed.result);
    if (!result.success) throw new ServiceUnavailableException('Manual incident owner is unavailable');
    return result.data;
  }
}