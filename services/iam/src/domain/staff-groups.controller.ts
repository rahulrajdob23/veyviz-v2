import { BadRequestException, Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { STAFF_GROUP_COMMANDS, StaffGroupListResultSchema } from '@veyviz/contracts';
import { ref } from '@veyviz/contracts/dist/response-policy-v1';
import { z } from 'zod';
import { requireInternalServiceToken } from '../internal-auth';
import { parseAuthorizationSnapshotContext } from './authorization-snapshot-signer';
import { StaffGroupsService, type StaffGroupActor } from './staff-groups.service';

const HumanCarrierSchema = z.object({
  internalToken: z.string(), tenantId: ref, actorId: ref, principalType: z.literal('user'),
  authorizationContext: z.unknown(), sourceIp: z.string().ip().optional(), body: z.unknown(),
}).strict();

@Controller()
export class StaffGroupsController {
  constructor(private readonly groups: StaffGroupsService) {}

  @MessagePattern({ cmd: STAFF_GROUP_COMMANDS.list })
  async list(@Payload() raw: unknown) {
    const { actor, body } = this.human(raw);
    return StaffGroupListResultSchema.parse(await this.groups.list(actor, body));
  }

  @MessagePattern({ cmd: STAFF_GROUP_COMMANDS.read })
  read(@Payload() raw: unknown) {
    const { actor, body } = this.human(raw);
    return this.groups.read(actor, body);
  }

  @MessagePattern({ cmd: STAFF_GROUP_COMMANDS.upsert })
  upsert(@Payload() raw: unknown) {
    const { actor, body } = this.human(raw);
    return this.groups.upsert(actor, body);
  }

  @MessagePattern({ cmd: STAFF_GROUP_COMMANDS.archive })
  archive(@Payload() raw: unknown) {
    const { actor, body } = this.human(raw);
    return this.groups.archive(actor, body);
  }

  private human(raw: unknown): { actor: StaffGroupActor; body: unknown } {
    const value = raw as { internalToken?: unknown } | null | undefined;
    requireInternalServiceToken({ internalToken: typeof value?.internalToken === 'string' ? value.internalToken : undefined });
    const input = HumanCarrierSchema.safeParse(raw);
    if (!input.success) throw new BadRequestException('Invalid staff group carrier');
    const { tenantId, actorId, sourceIp, authorizationContext, body } = input.data;
    const session = parseAuthorizationSnapshotContext(authorizationContext);
    if (!session) throw new BadRequestException('Staff group session context is required');
    const actor: StaffGroupActor = {
      tenantId, principalId: actorId, sourceIp, [session.sessionKind]: session.sessionId,
    };
    return { actor, body };
  }
}
