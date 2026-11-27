import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import {
  StaffGroupArchiveBodySchema,
  StaffGroupListBodySchema,
  StaffGroupReadBodySchema,
  StaffGroupRecordSchema,
  StaffGroupUpsertBodySchema,
  type StaffGroupRecord,
} from '@veyviz/contracts';
import { ref } from '@veyviz/contracts/dist/response-policy-v1';
import { ruleEpisodeHash } from '@veyviz/contracts/dist/rule-episode-v1';
import { createHash, randomUUID } from 'node:crypto';
import type { ClientSession, Model } from 'mongoose';
import { z } from 'zod';
import { KeycloakAdminService } from '../clients/keycloak-admin.service';
import { TopologyCameraReferencesClient } from '../clients/topology-camera-references.client';
import { IamDestroyedPrincipalEntity } from '../models/iam-destroyed-principal.model';
import { IamStaffGroupCommandEntity, IamStaffGroupEntity, IamStaffGroupFenceEntity } from '../models/iam-staff-group.model';
import { IamService } from './iam.service';
import { SessionRevocationsService } from './session-revocations.service';

export type StaffGroupActor = Readonly<{
  tenantId: string;
  principalId: string;
  sid?: string;
  jti?: string;
  sourceIp?: string;
}>;

const exactRoutingRef = ref.refine(value => !/[*?]/.test(value) && !/^(all|any)$/i.test(value));
const routingStaffGroupScope = z.object({
  tenantId: exactRoutingRef, siteId: exactRoutingRef, areaId: exactRoutingRef,
  areaRevision: ref, registryId: exactRoutingRef, groupId: ref, expectedRevision: z.number().int().positive().safe(),
}).strict();

export const actionEligibilityRequestV3 = z.object({
  scope: z.object({
    tenantId: exactRoutingRef, siteId: exactRoutingRef, registryId: exactRoutingRef, actorId: exactRoutingRef,
  }).strict(),
  target: z.object({
    eventId: ref, incidentId: ref, cycleId: ref, expectedVersion: z.number().int().positive().safe(),
  }).strict(),
  action: z.enum(['claim', 'release']), commandId: ref, nonce: z.string().uuid(),
  groupId: ref, groupRevision: z.number().int().positive().safe(), workflowId: ref, policyRevision: ref,
  sid: ref.optional(), jti: ref.optional(), sourceIp: z.string().ip().optional(), areaId: exactRoutingRef.optional(),
}).strict();

type VerifiedRoutingArea = Readonly<{
  tenantId: string; siteId: string; areaId: string; registryId: string; revision: string; active: true;
}>;

@Injectable()
export class StaffGroupsService {
  constructor(
    @InjectModel(IamStaffGroupEntity.name) private readonly groups: Model<IamStaffGroupEntity>,
    @InjectModel(IamStaffGroupCommandEntity.name) private readonly commands: Model<IamStaffGroupCommandEntity>,
    @InjectModel(IamStaffGroupFenceEntity.name) private readonly fences: Model<IamStaffGroupFenceEntity>,
    @InjectModel(IamDestroyedPrincipalEntity.name) private readonly destroyed: Model<IamDestroyedPrincipalEntity>,
    private readonly keycloak: KeycloakAdminService,
    private readonly iam: IamService,
    private readonly revocations: SessionRevocationsService,
    private readonly topology: TopologyCameraReferencesClient,
  ) {}

  async list(actor: StaffGroupActor, raw: unknown) {
    const { siteId, cursor, limit } = StaffGroupListBodySchema.parse(raw);
    await this.authorize(actor, 'iam.bindings.read');
    if (siteId) await this.verifySite(actor.tenantId, siteId);
    const rows = await this.groups.find({
      tenantId: actor.tenantId,
      archived: false,
      ...(cursor ? { groupId: { $gt: cursor } } : {}),
      ...(siteId ? { $or: [{ siteIds: siteId }, { siteIds: { $size: 0 } }] } : {}),
    }).sort({ groupId: 1 }).limit(limit + 1).maxTimeMS(5_000).lean().exec();
    const groups = rows.slice(0, limit).map(row => this.record(row));
    return { groups, ...(rows.length > limit ? { nextCursor: groups[groups.length - 1].groupId } : {}) };
  }

  async read(actor: StaffGroupActor, raw: unknown) {
    const { groupId } = StaffGroupReadBodySchema.parse(raw);
    await this.authorize(actor, 'iam.bindings.read');
    const row = await this.groups.findOne({ tenantId: actor.tenantId, groupId, archived: false })
      .maxTimeMS(5_000).lean().exec();
    if (!row) throw new NotFoundException('Staff group unavailable');
    return this.record(row);
  }

  async readTicketingRoutingStaffGroupFactV3(raw: unknown, verifiedArea: VerifiedRoutingArea | null) {
    if (process.env.TICKETING_GROUP_ROUTING_ENABLED !== 'true') return null;
    const scope = routingStaffGroupScope.safeParse(raw);
    if (!scope.success || verifiedArea?.active !== true) return null;
    const { tenantId, siteId, areaId, areaRevision, registryId, groupId, expectedRevision } = scope.data;
    if (verifiedArea.tenantId !== tenantId || verifiedArea.siteId !== siteId || verifiedArea.areaId !== areaId ||
        verifiedArea.revision !== areaRevision || verifiedArea.registryId !== registryId) return null;

    const db = this.groups.db;
    if (this.fences.db !== db) throw new ServiceUnavailableException('Staff group state unavailable');
    return db.transaction(async session => {
      const active = await this.fences.exists({ tenantId, blocked: false }).maxTimeMS(5_000).session(session).exec();
      if (!active) return null;
      const row = await this.groups.findOne({ tenantId, groupId, rev: expectedRevision, archived: false })
        .maxTimeMS(5_000).session(session).lean().exec();
      if (!row) return null;
      const group = this.record(row);
      if ((group.siteIds.length > 0 && !group.siteIds.includes(siteId)) ||
          (group.areaIds.length > 0 && !group.areaIds.includes(areaId))) return null;
      return { tenantId, siteId, id: groupId, revision: group.rev, active: true as const };
    }, { readConcern: { level: 'snapshot' } });
  }

  // A private verifier must authenticate the action requester and its carried human session.
  async readTicketingActionGroupEligibilityV3(verifiedActor: StaffGroupActor, raw: unknown) {
    if (process.env.TICKETING_GROUP_ROUTING_ENABLED !== 'true') return null;
    const parsed = actionEligibilityRequestV3.safeParse(raw);
    if (!parsed.success) return null;
    const request = parsed.data;
    const { scope: { tenantId, siteId, registryId, actorId }, sid, jti, sourceIp, groupId, groupRevision, areaId } = request;
    if (tenantId !== process.env.TICKETING_STAFF_GROUPS_TENANT_ID || (!sid && !jti) ||
        verifiedActor.tenantId !== tenantId || verifiedActor.principalId !== actorId ||
        verifiedActor.sid !== sid || verifiedActor.jti !== jti || verifiedActor.sourceIp !== sourceIp) return null;

    const checkedAt = Date.now();
    const expiresAt = checkedAt + 15_000;
    if (await this.revocations.isRevoked(tenantId, sid, jti)) return null;
    const camera = { siteId, cameraId: registryId, sourceIp };
    const [accounts, contexts, permissions] = await Promise.all([
      this.keycloak.readStaffGroupAccounts(tenantId, [actorId]),
      this.topology.resolveContext(tenantId, 'user', camera),
      this.iam.resolvePrincipalPermissions(tenantId, actorId, 'user', camera),
    ]);
    if (!accounts?.get(actorId)?.enabled ||
        !contexts.some(context => context.siteId === siteId && context.cameraId === registryId) ||
        !permissions.data.includes('operations.ledger.read') ||
        !permissions.data.includes('operations.events.review')) return null;

    const db = this.groups.db;
    if (this.fences.db !== db || this.destroyed.db !== db)
      throw new ServiceUnavailableException('Staff group state unavailable');
    const current = await db.transaction(async session => {
      const active = await this.fences.exists({ tenantId, blocked: false }).maxTimeMS(5_000).session(session).exec();
      if (!active || await this.containsDestroyed(tenantId, [actorId], session)) return false;
      const row = await this.groups.findOne({ tenantId, groupId, rev: groupRevision, archived: false })
        .maxTimeMS(5_000).session(session).lean().exec();
      if (!row) return false;
      const group = this.record(row);
      // The Gateway may sign the area returned by the authenticated Ledger fact for this ticket.
      return (group.areaIds.length === 0 || (areaId !== undefined && group.areaIds.includes(areaId))) &&
        (group.siteIds.length === 0 || group.siteIds.includes(siteId)) &&
        group.memberPrincipalIds.includes(actorId);
    }, { readConcern: { level: 'snapshot' } });
    if (!current || await this.revocations.isRevoked(tenantId, sid, jti) || Date.now() >= expiresAt) return null;
    return { eligible: true as const, bindingDigest: ruleEpisodeHash(request), checkedAt, expiresAt };
  }

  async upsert(actor: StaffGroupActor, raw: unknown) {
    const input = StaffGroupUpsertBodySchema.parse(raw);
    const { groupId: existingId, commandId, expectedRev, siteIds, ...details } = input;
    const fingerprint = this.fingerprint(actor, 'upsert', input);
    const groupId = existingId ?? randomUUID();
    const ids = [...new Set([...details.memberPrincipalIds, ...(details.supervisorPrincipalId ? [details.supervisorPrincipalId] : [])])];
    return this.mutate(actor, commandId, fingerprint, async session => {
      if (await this.containsDestroyed(actor.tenantId, ids, session)) {
        throw new BadRequestException('Staff group contains an unavailable principal');
      }
      const fallback = details.escalationPolicy.fallbackGroupId;
      if (fallback && !await this.groups.exists({ tenantId: actor.tenantId, groupId: fallback, archived: false }).session(session).exec()) {
        throw new BadRequestException('Staff group fallback unavailable');
      }
      const rev = this.nextRevision(expectedRev);
      const row: IamStaffGroupEntity = { tenantId: actor.tenantId, groupId, rev, archived: false, siteIds, details };
      if (!existingId) await this.groups.create([row], { session });
      else {
        const updated = await this.groups.updateOne({ tenantId: actor.tenantId, groupId, rev: expectedRev, archived: false },
          { $set: { rev, siteIds, details } }, { session }).exec();
        if (updated.matchedCount !== 1) await this.rejectChange(actor.tenantId, groupId, session);
      }
      return this.record(row);
    }, async () => {
      for (let offset = 0; offset < siteIds.length; offset += 8) {
        await Promise.all(siteIds.slice(offset, offset + 8).map(siteId => this.verifySite(actor.tenantId, siteId)));
      }
      const accounts = await this.keycloak.readStaffGroupAccounts(actor.tenantId, ids);
      if (!accounts) throw new ServiceUnavailableException('Staff eligibility unavailable');
      if (ids.some(id => !accounts.get(id)?.enabled)) {
        throw new BadRequestException('Staff group contains an unavailable principal');
      }
    });
  }

  async archive(actor: StaffGroupActor, raw: unknown) {
    const input = StaffGroupArchiveBodySchema.parse(raw);
    const { groupId, expectedRev, commandId } = input;
    return this.mutate(actor, commandId, this.fingerprint(actor, 'archive', input), async session => {
      const row = await this.groups.findOneAndUpdate({ tenantId: actor.tenantId, groupId, rev: expectedRev, archived: false },
        { $set: { rev: this.nextRevision(expectedRev), archived: true } }, { new: true, session }).lean().exec();
      if (!row) return this.rejectChange(actor.tenantId, groupId, session);
      return this.record(row);
    });
  }

  async purgeAfterRealmDeletion(tenantId: string) {
    await this.fences.updateOne({ tenantId },
      { $set: { blocked: true }, $inc: { writeGeneration: 1 } }, { upsert: true }).exec();
    const groups = await this.groups.deleteMany({ tenantId }).exec();
    const commands = await this.commands.deleteMany({ tenantId }).exec();
    if (await this.groups.exists({ tenantId }).exec() || await this.commands.exists({ tenantId }).exec()) {
      throw new ServiceUnavailableException('Staff group purge incomplete');
    }
    await this.fences.deleteOne({ tenantId, blocked: true }).exec();
    if (await this.fences.exists({ tenantId }).exec()) throw new ServiceUnavailableException('Staff group purge incomplete');
    return { groups: groups.deletedCount, commands: commands.deletedCount };
  }

  private async authorize(actor: StaffGroupActor, permission: 'iam.bindings.read' | 'iam.roles.write') {
    const { tenantId, principalId, sid, jti, sourceIp } = actor;
    if (!tenantId || !principalId || (!sid && !jti) || await this.revocations.isRevoked(tenantId, sid, jti)) {
      throw new ForbiddenException('Staff group access denied');
    }
    const accounts = await this.keycloak.readStaffGroupAccounts(tenantId, [principalId]);
    if (!accounts) throw new ServiceUnavailableException('Staff eligibility unavailable');
    if (!accounts.get(principalId)?.enabled || await this.containsDestroyed(tenantId, [principalId])) {
      throw new ForbiddenException('Staff group access denied');
    }
    const result = await this.iam.resolvePrincipalPermissions(tenantId, principalId, 'user', { sourceIp });
    if (!result.data.includes(permission)) throw new ForbiddenException('Staff group access denied');
  }

  private async mutate(actor: StaffGroupActor, commandId: string, fingerprint: string,
    apply: (session: ClientSession) => Promise<StaffGroupRecord>, prepare?: () => Promise<void>) {
    const key = { tenantId: actor.tenantId, commandId };
    await this.authorize(actor, 'iam.roles.write');
    const known = prepare ? await this.commands.exists(key).exec() : null;
    if (!known) await prepare?.();
    try {
      return await this.groups.db.transaction(async session => {
        // Acquire the purge fence before the current identity check so an aborted retry cannot recreate rows.
        const fence = await this.fences.findOneAndUpdate({ tenantId: actor.tenantId },
          { $setOnInsert: { blocked: false }, $inc: { writeGeneration: 1 } },
          { new: true, upsert: true, session }).lean().exec();
        if (!fence || fence.blocked) throw new ForbiddenException('Staff group access denied');
        await this.authorize(actor, 'iam.roles.write');
        const previous = await this.commands.findOne(key).session(session).lean().exec();
        if (previous) return this.replay(previous, fingerprint);
        if (known) throw new ConflictException('Staff group command no longer exists');
        const result = await apply(session);
        await this.commands.create([{ ...key, fingerprint, result }], { session });
        return result;
      }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
    } catch (error) {
      if (typeof error !== 'object' || error === null || (error as { code?: number }).code !== 11000) throw error;
      await this.authorize(actor, 'iam.roles.write');
      const previous = await this.commands.findOne(key).lean().exec();
      if (previous) return this.replay(previous, fingerprint);
      throw new ConflictException('Staff group write conflicts with another command');
    }
  }

  private async containsDestroyed(tenantId: string, ids: string[], session?: ClientSession) {
    const query = this.destroyed.exists({ tenantId, principalId: { $in: ids } }).maxTimeMS(5_000);
    return Boolean(await (session ? query.session(session) : query).exec());
  }

  private async verifySite(tenantId: string, siteId: string) {
    if (!(await this.topology.resolveContext(tenantId, 'user', { siteId })).some(context => context.siteId === siteId)) {
      throw new BadRequestException('Staff group site unavailable');
    }
  }

  private async rejectChange(tenantId: string, groupId: string, session: ClientSession): Promise<never> {
    if (!await this.groups.exists({ tenantId, groupId, archived: false }).session(session).exec()) {
      throw new NotFoundException('Staff group unavailable');
    }
    throw new ConflictException('Staff group revision changed');
  }

  private nextRevision(current: number) {
    if (!Number.isSafeInteger(current + 1)) throw new ConflictException('Staff group revision exhausted');
    return current + 1;
  }

  private fingerprint(actor: StaffGroupActor, operation: string, input: unknown) {
    return createHash('sha256').update(JSON.stringify([actor.principalId, operation, input])).digest('hex');
  }

  private replay(command: IamStaffGroupCommandEntity, fingerprint: string) {
    if (command.fingerprint !== fingerprint) throw new ConflictException('Staff group command was reused with different input');
    return StaffGroupRecordSchema.parse(command.result);
  }

  private record(row: IamStaffGroupEntity) {
    const { tenantId, groupId, rev, archived, siteIds, details } = row;
    return StaffGroupRecordSchema.parse({ ...details, tenantId, groupId, rev, archived, siteIds });
  }
}
