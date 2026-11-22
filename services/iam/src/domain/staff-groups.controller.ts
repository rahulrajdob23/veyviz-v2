import { BadRequestException, Controller, NotFoundException } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { StaffGroupListResultSchema } from '@veyviz/contracts';
import { ref } from '@veyviz/contracts/dist/response-policy-v1';
import { z } from 'zod';
import { requireInternalServiceToken } from '../internal-auth';
import { parseAuthorizationSnapshotContext } from './authorization-snapshot-signer';
import { StaffGroupsService, type StaffGroupActor } from './staff-groups.service';
import { STAFF_GROUP_ROUTING_READ, verifyStaffGroupRoutingRead } from './staff-groups-routing-reader';

const HumanCarrierSchema = z.object({
  internalToken: z.string(), tenantId: ref, actorId: ref, principalType: z.literal('user'),
  authorizationContext: z.unknown(), sourceIp: z.string().ip().optional(), body: z.unknown(),
}).strict();

@Controller()
export class StaffGroupsController {
  constructor(private readonly groups: StaffGroupsService) {}

  @MessagePattern({ cmd: 'iam.staff-groups.list.v1' })
  async list(@Payload() raw: unknown) {
    const { actor, body } = this.human(raw);
    return StaffGroupListResultSchema.parse(await this.groups.list(actor, body));
  }

  @MessagePattern({ cmd: 'iam.staff-groups.read.v1' })
  read(@Payload() raw: unknown) {
    const { actor, body } = this.human(raw);
    return this.groups.read(actor, body);
  }

  @MessagePattern({ cmd: 'iam.staff-groups.upsert.v1' })
  upsert(@Payload() raw: unknown) {
    const { actor, body } = this.human(raw);
    return this.groups.upsert(actor, body);
  }

  @MessagePattern({ cmd: 'iam.staff-groups.archive.v1' })
  archive(@Payload() raw: unknown) {
    const { actor, body } = this.human(raw);
    return this.groups.archive(actor, body);
  }

  @MessagePattern({ cmd: STAFF_GROUP_ROUTING_READ })
  async routingFact(@Payload() raw: unknown) {
    const verified = verifyStaffGroupRoutingRead(raw);
    if (!verified) return { available: false as const };
    const current = await this.groups.readTicketingRoutingStaffGroupFactV3(verified.request, verified.fact);
    if (!current || current.tenantId !== verified.request.tenantId || current.siteId !== verified.request.siteId ||
        current.id !== verified.request.groupId || current.revision !== verified.request.expectedRevision) return { available: false as const };
    return { available: true as const, ...current };
  }

  private human(raw: unknown): { actor: StaffGroupActor; body: unknown } {
    if (process.env.TICKETING_GROUP_ROUTING_ENABLED !== 'true') {
      throw new NotFoundException('Staff groups unavailable');
    }
    const value = raw as { internalToken?: unknown } | null | undefined;
    requireInternalServiceToken({ internalToken: typeof value?.internalToken === 'string' ? value.internalToken : undefined });
    const input = HumanCarrierSchema.safeParse(raw);
    if (!input.success) throw new BadRequestException('Invalid staff group carrier');
    const { tenantId, actorId, sourceIp, authorizationContext, body } = input.data;
    const session = parseAuthorizationSnapshotContext(authorizationContext);
    if (!session) throw new BadRequestException('Staff group session context is required');
    if (process.env.TICKETING_STAFF_GROUPS_TENANT_ID !== tenantId) {
      throw new NotFoundException('Staff groups unavailable');
    }
    const actor: StaffGroupActor = {
      tenantId, principalId: actorId, sourceIp, [session.sessionKind]: session.sessionId,
    };
    return { actor, body };
  }
}
