import { Controller, ForbiddenException, HttpException, ServiceUnavailableException } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { InjectConnection } from '@nestjs/mongoose';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { Connection } from 'mongoose';
import { z } from 'zod';
import {
  TicketingPublishedListCommandV3Schema,
  TicketingPublishedListResultV3Schema,
} from '@veyviz/contracts/dist/ticketing-routing-published-list-v3';
import { ticketingPublishedListV3Audience } from '@veyviz/contracts/dist/ticketing-routing-published-list-v3-audience';
import {
  ticketingRoutingConfigureV3Audience,
  ticketingRoutingConfigureV3Target,
  TicketingRoutingConfigureV3CommandSchema,
} from '@veyviz/contracts/dist/ticketing-routing-configure-v3';
import {
  TicketingRoutingNativeTypeChoicesV3CommandSchema, TicketingRoutingNativeTypeChoicesV3ResultSchema,
  ticketingRoutingNativeTypeChoicesV3Audience,
} from '@veyviz/contracts/dist/ticketing-routing-native-type-choices-v3';
import { requireInternalServiceToken } from '../domains/internal-auth';
import { AlertTypeEntity } from '../models/alert-type.model';
import { AlertTriageGenerationEntity } from '../models/alert-triage.model';
import { assertWorkspaceActive } from '../services/alerts-workspace.store';
import { selectUniqueCatalogType, typeSemanticRevision } from './alert-type-catalog-selection';
import { ref } from './response-policy.contract';
import {
  TicketingGroupRoutingPublicationOwner,
  type TicketingGroupRoutingPublicationAuthority,
} from './ticketing-group-routing-publication.owner';
import { readCurrentTicketingSourceRule } from './ticketing-ledger-routing.client';
import { GenericCameraScopeProjection } from './response-policy-v2-generic-camera-authority';
import { MongoResponsePolicyStore } from './response-policy.store';

const envelope = z.object({
  command: TicketingRoutingConfigureV3CommandSchema,
  workloadToken: z.string().min(1).max(8192),
  internalToken: z.string().min(1).max(4096),
}).strict();

const typeChoicesEnvelope = envelope.extend({ command: TicketingRoutingNativeTypeChoicesV3CommandSchema }).strict();

const publishedListEnvelope = envelope.extend({ command: TicketingPublishedListCommandV3Schema }).strict();

const googleKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'), { timeoutDuration: 2500 });
const authorityMaxAgeSeconds = 30;

async function requireRoutingWorkload(
  tenantId: string, input: { internalToken: string; workloadToken: string }, audience: string,
) {
  const subject = process.env.TICKETING_GATEWAY_ALERTS_WORKLOAD_SUBJECT?.trim();
  if (!tenantRoutingEnabled(tenantId) || !subject || !/^[0-9]{10,30}$/.test(subject)) {
    throw new ForbiddenException('Ticketing routing authorization denied');
  }
  requireInternalServiceToken(input);
  try {
    const { payload } = await jwtVerify(input.workloadToken, googleKeys, {
      algorithms: ['RS256'],
      issuer: ['https://accounts.google.com', 'accounts.google.com'],
      subject,
      audience,
      requiredClaims: ['aud', 'exp', 'iat', 'iss', 'sub'],
      maxTokenAge: authorityMaxAgeSeconds,
      clockTolerance: 2,
    });
    if (payload.aud !== audience || payload.iat === undefined) throw new Error('Invalid workload claims');
    return (payload.iat + authorityMaxAgeSeconds) * 1000;
  } catch {
    throw new ForbiddenException('Ticketing routing authorization denied');
  }
}

export function tenantRoutingEnabled(tenantId: string) {
  const tenants = process.env.TICKETING_GROUP_ROUTING_TENANTS?.split(',').map(value => value.trim()) ?? [];
  return process.env.TICKETING_GROUP_ROUTING_ENABLED === 'true' && tenants.includes(tenantId);
}

export function createTicketingPublicationOwner(
  connection: Connection, store: MongoResponsePolicyStore, camera: GenericCameraScopeProjection,
  allowsConfigure: TicketingGroupRoutingPublicationAuthority['allowsConfigure'] = async () => false,
  allowsReadPublishedCameras?: TicketingGroupRoutingPublicationAuthority['allowsReadPublishedCameras'],
) {
  return new TicketingGroupRoutingPublicationOwner(connection, store, {
    allowsConfigure,
    allowsReadPublishedCameras,
    currentRules: async () => null,
    currentSourceRule: (session, actor, scope, rule) =>
      tenantRoutingEnabled(scope.tenantId) ? readCurrentTicketingSourceRule(session, actor, scope, rule) : Promise.resolve(null),
  }, process.env.TICKETING_GROUP_ROUTING_ENABLED === 'true', camera);
}

@Controller()
export class TicketingRoutingConfigureController {
  constructor(@InjectConnection() private readonly connection: Connection, private readonly camera: GenericCameraScopeProjection) {}

  @MessagePattern({ cmd: 'alerts.ticketing.routing.type-choices.read.v3' })
  async nativeTypeChoices(@Payload() raw: unknown) {
    const parsed = typeChoicesEnvelope.safeParse(raw);
    if (!parsed.success) throw new ForbiddenException('Ticketing routing authorization denied');
    const { command } = parsed.data;
    const { tenantId, siteId, registryId } = command;
    const authorizedUntil = await requireRoutingWorkload(tenantId, parsed.data, ticketingRoutingNativeTypeChoicesV3Audience(command));
    try {
      const types = await this.connection.transaction(async session => {
        const workspace = await this.connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name)
          .findOne({ tenantId }).maxTimeMS(3000).session(session).lean().exec();
        if (!workspace) throw new ServiceUnavailableException('Ticketing native choices unavailable');
        assertWorkspaceActive(workspace);
        const camera = await this.camera.readCurrentScopeInSession(session, tenantId, registryId);
        if (camera.tenantId !== tenantId || camera.siteId !== siteId || camera.registryId !== registryId) {
          throw new ForbiddenException('Ticketing routing camera scope denied');
        }
        const { agentId, floorId, zoneId } = camera;
        const context = { cameraId: registryId, siteId, agentId, floorId, zoneId };
        const rows = await this.connection.model<AlertTypeEntity>(AlertTypeEntity.name).find({ tenantId })
          .limit(1001).maxTimeMS(3000).session(session).lean().exec();
        if (rows.length > 1000) throw new ServiceUnavailableException('Ticketing native choices unavailable');
        const byKey = new Map<string, AlertTypeEntity[]>();
        for (const row of rows) {
          if (row.tenantId !== tenantId || !ref.safeParse(row.key).success)
            throw new ServiceUnavailableException('Ticketing native choices unavailable');
          if (row.key === 'watchlist_match') continue;
          const candidates = byKey.get(row.key) ?? [];
          candidates.push(row);
          byKey.set(row.key, candidates);
        }
        return [...byKey.keys()].sort().flatMap(alertTypeKey => {
          const type = selectUniqueCatalogType(byKey.get(alertTypeKey) ?? [], tenantId, alertTypeKey, context);
          if (!type) return [];
          const label = ref.safeParse(type.label?.trim());
          if (!label.success) throw new ServiceUnavailableException('Ticketing native choices unavailable');
          return [{ alertTypeKey, alertTypeRevision: typeSemanticRevision(type), label: label.data }];
        });
      }, { readConcern: { level: 'snapshot' }, maxCommitTimeMS: 3000 });
      if (!tenantRoutingEnabled(tenantId) || Date.now() > authorizedUntil)
        throw new ForbiddenException('Ticketing routing authorization denied');
      return TicketingRoutingNativeTypeChoicesV3ResultSchema.parse({ version: 3, tenantId, siteId, registryId, types });
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException('Ticketing native choices unavailable');
    }
  }

  @MessagePattern({ cmd: 'alerts.ticketing.routing.published-list.read.v3' })
  async publishedList(@Payload() raw: unknown) {
    const parsed = publishedListEnvelope.safeParse(raw);
    if (!parsed.success) throw new ForbiddenException('Ticketing routing authorization denied');
    const { command } = parsed.data;
    const { tenantId, siteId, registryIds } = command.request;
    const authorizedUntil = await requireRoutingWorkload(tenantId, parsed.data, ticketingPublishedListV3Audience(command));
    const actor = { tenantId, siteId, actorId: command.actorId };
    const authorizedCameras = new Set(registryIds);
    const owner = createTicketingPublicationOwner(
      this.connection, new MongoResponsePolicyStore(this.connection), this.camera, undefined,
      async (candidate, requested) => tenantRoutingEnabled(tenantId) &&
        Date.now() <= authorizedUntil && candidate.tenantId === actor.tenantId &&
        candidate.siteId === actor.siteId && candidate.actorId === actor.actorId &&
        requested.length === authorizedCameras.size && new Set(requested).size === authorizedCameras.size &&
        requested.every(id => authorizedCameras.has(id)),
    );
    return TicketingPublishedListResultV3Schema.parse(await owner.listPublishedRules(actor, command.request));
  }

  @MessagePattern({ cmd: 'alerts.ticketing.routing.configure.v3' })
  async configure(@Payload() raw: unknown) {
    const parsed = envelope.safeParse(raw);
    if (!parsed.success) throw new ForbiddenException('Ticketing routing authorization denied');
    const { command } = parsed.data;
    const target = ticketingRoutingConfigureV3Target(command.body);
    const authorizedUntil = await requireRoutingWorkload(target.tenantId, parsed.data, ticketingRoutingConfigureV3Audience(command));

    const actor = { tenantId: target.tenantId, siteId: target.siteId, actorId: command.actorId };
    const owner = createTicketingPublicationOwner(this.connection, new MongoResponsePolicyStore(this.connection), this.camera,
      async (_session, candidate) => candidate.tenantId === actor.tenantId && candidate.siteId === actor.siteId &&
        candidate.actorId === actor.actorId && Date.now() <= authorizedUntil);
    const { body } = command;
    if (body.operation === 'saveDraft') return owner.saveDraft(actor, body.request);
    if (body.operation === 'readiness') return owner.readiness(actor, body.request);
    if (body.operation === 'publish') return owner.publish(actor, body.request);
    if (body.operation === 'advanceStaffGroup') return owner.advanceBoundStaffGroup(actor, body.request);
    const result = await owner.publishSourceBinding(actor, body.request);
    return result.status === 'published'
      ? { status: 'bound' as const, bindingDigest: result.bindingDigest }
      : result;
  }
}
