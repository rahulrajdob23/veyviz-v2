import { randomUUID } from 'node:crypto';
import {
  TICKETING_PUBLISHED_LIST_READ_V3,
  TicketingPublishedListCommandV3Schema,
  TicketingPublishedListQueryV3Schema,
  TicketingPublishedListResultV3Schema,
} from '@veyviz/contracts/dist/ticketing-routing-published-list-v3';
import { ticketingPublishedListV3Audience } from '@veyviz/contracts/dist/ticketing-routing-published-list-v3-audience';
import {
  TICKETING_NATIVE_TYPE_CHOICES_READ_V3, TicketingRoutingNativeTypeChoicesV3CommandSchema,
  TicketingRoutingNativeTypeChoicesV3ResultSchema, ticketingRoutingNativeTypeChoicesV3Audience,
  TicketingNativeTypeChoicesQuerySchema,
} from '@veyviz/contracts/dist/ticketing-routing-native-type-choices-v3';
import {
  parseTicketingRoutingConfigureV3Result,
  TICKETING_ROUTING_CONFIGURE_V3,
  ticketingRoutingConfigureV3Audience,
  ticketingRoutingConfigureV3Target,
  TicketingRoutingConfigureV3CommandSchema,
  type TicketingRoutingConfigureV3Request,
} from '@veyviz/contracts/dist/ticketing-routing-configure-v3';
import { ForbiddenException, HttpException, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { z } from 'zod';
import {POLICY_ROUTE_COMMANDS} from '@veyviz/contracts/dist/response-policy-route-v1';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout, type Observable } from 'rxjs';
import { AlertCreateInput, AlertsListQuery } from '../../dto/common';
import type { RequestUser } from '../../auth/types';
import { tenantCapabilityAccess } from '../../auth/tenant-capability-access';
import { PermissionsResolverService } from '../../auth/permissions-resolver.service';
import { AppI18nService } from '../../i18n/app-i18n.service';
import type { AlertTaxonomyEntry } from '@veyviz/shared';
import type {
  DeliveryChannel,
  DeliveryJobStatus,
  DeliveryProvider,
} from '@veyviz/shared';
import { AlertTypesService } from '../../services/alert-types.service';
import {
  ALERTS_OBJECT_INTERNAL_COMMANDS,
  API_GATEWAY_INTERNAL_COMMANDS,
} from '@veyviz/contracts';
import { sanitizeDeliveryProofResponse } from '../../common/delivery-proof-sanitization';
import {
  asRpcBody,
  withInternalToken,
  withContractPayload,
} from '../../common/internal-payload';
import {
  requireTenant,
  getPrincipalIds,
  resolvePrincipalCameraScope,
} from '../../common/request-principal';
import type { ProviderCallbackEnvelope } from '../../common/provider-callback-transport';
import { canViewAlertDiagnostics, redactAlertDiagnostics } from '../../common/alert-diagnostics';
import { extractRpcConflictState, extractRpcErrorCode, extractRpcErrorMessage, extractRpcStatusCode, throwRpcHttpException } from '../../common/rpc-http-error';
import type { AlertPreferencesPatch, AlertTriageRequest } from '@veyviz/contracts/dist/alerts-workspace';
import type { DeliveryQueryInput } from '../../dto/delivery-query.dto';
import { ManualIncidentCommandSchema, ManualIncidentResultSchema, type ManualIncidentInput } from '@veyviz/contracts/dist/manual-incident-v1';

const incidentIdSchema = z.string().min(1).max(200).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/);
const deliverySourceIdSchema = z.string().min(1).max(200).regex(/^[A-Za-z0-9_.:-]+$/);
const incidentDeliverySourcesSchema = z.object({
  id: incidentIdSchema,
  tenantId: z.string(),
  sourceEventIds: z.array(deliverySourceIdSchema),
  sourceEvents: z.array(z.object({ id: deliverySourceIdSchema })),
  notificationEventId: deliverySourceIdSchema.optional(),
});

const ticketingScopeId = z.string().min(1).max(200)
  .refine(value => value.trim() === value && !/[?*\x00-\x1f\x7f]/.test(value) && !/^(all|any)$/i.test(value));
const ticketingConfigureSelection = z.object({
  siteId: ticketingScopeId,
  registryIds: z.array(ticketingScopeId).min(1).max(64).refine(ids => new Set(ids).size === ids.length),
}).strict();
const ticketingCameraReply = z.object({ data: z.tuple([z.object({
  tenantId: z.string(), id: z.string(), siteId: z.string(), permitted: z.boolean().optional(), siteArchived: z.boolean().optional(),
})]) });

export type NotificationRoutingRecipient = {
  id: string;
  label: string;
  contact: string;
  channel: 'email' | 'whatsapp';
  locale?: 'en' | 'ar';
};

export type NotificationRoutingSettings = {
  recipients: NotificationRoutingRecipient[];
};

@Injectable()
export class AlertsService {
  private readonly alertsClient: ClientProxy;

  constructor(
    private readonly permissionsResolver: PermissionsResolverService,
    private readonly appI18n: AppI18nService,
    private readonly alertTypesService: AlertTypesService,
  ) {
    this.alertsClient = createInternalTcpClient({
      hostEnvKeys: ['ALERTS_SERVICE_HOST'],
      portEnvKeys: ['ALERTS_SERVICE_PORT'],
    });
  }

  ingestProviderDeliveryCallback(input: ProviderCallbackEnvelope) {
    return firstValueFrom(
      this.alertsClient.send<unknown>(
        { cmd: 'alerts.notification-deliveries.callback.ingest.v1' },
        withInternalToken(input),
      ),
    );
  }

  async createManualIncident(input: ManualIncidentInput, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const actorId = this.workspacePrincipal(tenantId, user);
    const allowedCameraIds = await this.resolveAllowedCameraIds(tenantId, 'alerts.alerts.write', user, sourceIp);
    if (!Array.isArray(allowedCameraIds) || !allowedCameraIds.includes(input.registryId))
      throw new ForbiddenException('Manual incident is unavailable');
    const payload = ManualIncidentCommandSchema.parse(withInternalToken({ tenantId: requireTenant(tenantId),
      actorId, actorType: 'user', permissionId: 'alerts.alerts.write', allowedCameraIds, body: input }));
    const value = await this.workspaceRequest(this.alertsClient.send<unknown>({ cmd: API_GATEWAY_INTERNAL_COMMANDS.alerts.manualIncidentCreate }, payload));
    const parsed = ManualIncidentResultSchema.safeParse(value);
    if (!parsed.success) throw new ServiceUnavailableException('Manual incident is unavailable');
    return parsed.data;
  }
  async create(dto: AlertCreateInput, tenantId: string) {
    return firstValueFrom(
      this.alertsClient.send<unknown>(
        { cmd: API_GATEWAY_INTERNAL_COMMANDS.alerts.create },
        withContractPayload(API_GATEWAY_INTERNAL_COMMANDS.alerts.create, {
          tenantId: requireTenant(tenantId),
          body: asRpcBody(dto),
          locale: this.appI18n.currentLocale(),
        }),
      ),
    );
  }

  async list(
    query: AlertsListQuery,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    if (query.pagination === 'cursor') this.workspacePrincipal(tenantId, user);
    const allowedCameraIds = await this.resolveAllowedCameraIds(
      tenantId,
      'alerts.alerts.read',
      user,
      sourceIp,
    );
    if (query.pagination !== 'cursor' && allowedCameraIds && query.cameraId) {
      const normalizedRequestedCameraId = query.cameraId.trim();
      if (!allowedCameraIds.includes(normalizedRequestedCameraId)) {
        return {
          data: [],
          meta: {
            page: query.page,
            limit: query.limit,
            total: 0,
          },
        };
      }
    }
    const response = await firstValueFrom(
      this.alertsClient.send<unknown>(
        { cmd: 'alerts.list' },
        withInternalToken({
          tenantId: requireTenant(tenantId),
          ...(requestId ? { requestId } : {}),
          query: {
            ...query,
            cameraIds: query.pagination === 'cursor' ? (allowedCameraIds ?? []) : allowedCameraIds,
          },
          locale: this.appI18n.currentLocale(),
        }),
      ),
    );
    return redactAlertDiagnostics(this.sanitizeAlertMediaUrls(response), canViewAlertDiagnostics(user, tenantId));
  }

  async detail(
    id: string,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const allowedCameraIds = await this.resolveAllowedCameraIds(
      tenantId,
      'alerts.alerts.read',
      user,
      sourceIp,
    );
    const response = await firstValueFrom(
      this.alertsClient.send<unknown>(
        { cmd: ALERTS_OBJECT_INTERNAL_COMMANDS.detail },
        withContractPayload(ALERTS_OBJECT_INTERNAL_COMMANDS.detail, {
          tenantId: requireTenant(tenantId),
          id,
          permissionId: 'alerts.alerts.read',
          allowedCameraIds: allowedCameraIds ?? [],
        }),
      ),
    );
    return redactAlertDiagnostics(response, canViewAlertDiagnostics(user, tenantId));
  }

  async incidentDetail(
    id: string,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const response = await this.readIncidentDetail(id, tenantId, user, sourceIp);
    return redactAlertDiagnostics(response, canViewAlertDiagnostics(user, tenantId));
  }

  private async readIncidentDetail(
    id: string, tenantId: string, user?: RequestUser, sourceIp?: string,
  ) {
    const allowedCameraIds = await this.resolveAllowedCameraIds(
      tenantId,
      'alerts.alerts.read',
      user,
      sourceIp,
    );
    return firstValueFrom(
      this.alertsClient.send<unknown>(
        { cmd: 'alerts.incidents.detail' },
        withInternalToken({
          tenantId: requireTenant(tenantId),
          id,
          permissionId: 'alerts.alerts.read',
          allowedCameraIds: allowedCameraIds ?? [],
        }),
      ),
    );
  }

  async listIncidentDeliveries(
    id: string, tenantId: string, query: DeliveryQueryInput,
    user?: RequestUser, sourceIp?: string,
  ) {
    this.workspacePrincipal(tenantId, user);
    const owner = incidentDeliverySourcesSchema.safeParse(
      await this.readIncidentDetail(id, tenantId, user, sourceIp),
    );
    if (!owner.success || owner.data.id !== id || owner.data.tenantId !== tenantId) {
      throw new ServiceUnavailableException('Incident delivery sources are unavailable');
    }
    const sourceIds = [...new Set([
      ...owner.data.sourceEventIds,
      ...owner.data.sourceEvents.map(event => event.id),
      ...(owner.data.notificationEventId ? [owner.data.notificationEventId] : []),
    ])];
    const jobs = new Map<string, Record<string, unknown>>();
    for (let start = 0; start < sourceIds.length; start += 500) {
      const batchSourceIds = sourceIds.slice(start, start + 500);
      const batchSources = new Set(batchSourceIds);
      const response = await firstValueFrom(this.alertsClient.send<unknown>(
        { cmd: API_GATEWAY_INTERNAL_COMMANDS.notificationDeliveries.list },
        withContractPayload(API_GATEWAY_INTERNAL_COMMANDS.notificationDeliveries.list, {
          tenantId: requireTenant(tenantId), sourceDomain: 'alerts',
          sourceIds: batchSourceIds,
          channel: query.channel, provider: query.provider, status: query.status,
        }),
      ));
      if (!response || typeof response !== 'object' || !Array.isArray((response as { data?: unknown }).data)) {
        throw new ServiceUnavailableException('Incident deliveries are unavailable');
      }
      const rawRows = (response as { data: unknown[] }).data;
      if (rawRows.some(value => {
        if (!value || typeof value !== 'object' || Array.isArray(value)) return true;
        const row = value as Record<string, unknown>;
        return row.tenantId !== tenantId || row.sourceDomain !== 'alerts' ||
          typeof row.sourceId !== 'string' || !batchSources.has(row.sourceId);
      })) {
        throw new ServiceUnavailableException('Incident deliveries are unavailable');
      }
      for (const row of sanitizeDeliveryProofResponse(response).data) {
        if (typeof row.id !== 'string') throw new ServiceUnavailableException('Incident deliveries are unavailable');
        jobs.set(row.id, row);
      }
    }
    const createdAt = (row: Record<string, unknown>) => {
      const value = row.createdAt;
      return value instanceof Date ? value.getTime() : typeof value === 'number' ? value :
        typeof value === 'string' ? Date.parse(value) : 0;
    };
    const data = [...jobs.values()].sort((a, b) => createdAt(a) - createdAt(b) ||
      (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0));
    return redactAlertDiagnostics({ data }, canViewAlertDiagnostics(user, tenantId));
  }

  async facets(query: AlertsListQuery, tenantId: string, user?: RequestUser, sourceIp?: string) {
    this.workspacePrincipal(tenantId, user);
    const cameraIds = await this.resolveAllowedCameraIds(tenantId, 'alerts.alerts.read', user, sourceIp);
    return this.workspaceRequest(this.alertsClient.send({ cmd: 'alerts.incidents.facets.v1' }, withInternalToken({
      tenantId: requireTenant(tenantId), permissionId: 'alerts.alerts.read',
      query: { ...query, view: 'incidents', cameraIds: cameraIds ?? [] },
    })));
  }

  async transitionIncident(id: string, body: AlertTriageRequest, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const actorId = this.workspacePrincipal(tenantId, user);
    const allowedCameraIds = await this.resolveAllowedCameraIds(tenantId, 'alerts.alerts.write', user, sourceIp);
    return this.workspaceRequest(this.alertsClient.send({ cmd: 'alerts.incidents.lifecycle.v1' }, withInternalToken({
      tenantId: requireTenant(tenantId), id, body, actorId, actorType: 'user',
      permissionId: 'alerts.alerts.write', allowedCameraIds: allowedCameraIds ?? [],
    })));
  }

  async preferences(tenantId: string, user?: RequestUser, sourceIp?: string) {
    const principalId = this.workspacePrincipal(tenantId, user);
    await this.resolveAllowedCameraIds(tenantId, 'alerts.alerts.read', user, sourceIp);
    return this.workspaceRequest(this.alertsClient.send({ cmd: 'alerts.preferences.get.v1' }, withInternalToken({
      tenantId: requireTenant(tenantId), principalId, permissionId: 'alerts.alerts.read',
    })));
  }

  async updatePreferences(body: AlertPreferencesPatch, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const principalId = this.workspacePrincipal(tenantId, user);
    await this.resolveAllowedCameraIds(tenantId, 'alerts.alerts.read', user, sourceIp);
    return this.workspaceRequest(this.alertsClient.send({ cmd: 'alerts.preferences.patch.v1' }, withInternalToken({
      tenantId: requireTenant(tenantId), principalId, permissionId: 'alerts.alerts.read', body,
    })));
  }

  private async responsePolicyContext(tenantId: string, permissionId: 'alerts.response_policies.read' | 'alerts.response_policies.configure', user?: RequestUser, sourceIp?: string) {
    const actorId = this.workspacePrincipal(tenantId, user);
    const allowedCameraIds = await this.resolveAllowedCameraIds(tenantId, permissionId, user, sourceIp);
    return { tenantId: requireTenant(tenantId), actorId, actorType: 'user' as const, permissionId, allowedCameraIds: allowedCameraIds ?? [] };
  }

  async saveResponsePolicySource(body: unknown, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const actorId=this.workspacePrincipal(tenantId,user);
    if(!user?.roles.includes('admin'))throw new ForbiddenException('response_policy_denied');
    const allowedCameraIds=await this.resolveAllowedCameraIds(tenantId,'alerts.types.configure',user,sourceIp);
    return this.workspaceRequest(this.alertsClient.send({cmd:'alerts.response-policy.source-approval.save.v1'},withInternalToken({tenantId:requireTenant(tenantId),actorId,actorType:'user',permissionId:'alerts.types.configure',allowedCameraIds:allowedCameraIds??[],body})));
  }
  async manageResponsePolicySources(body: unknown, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const actorId=this.workspacePrincipal(tenantId,user);
    if(!user?.roles.includes('admin'))throw new ForbiddenException('response_policy_denied');
    const allowedCameraIds=await this.resolveAllowedCameraIds(tenantId,'alerts.types.configure',user,sourceIp);
    return this.workspaceRequest(this.alertsClient.send({cmd:'alerts.response-policy.source-approval.manage.v1'},withInternalToken({tenantId:requireTenant(tenantId),actorId,actorType:'user',permissionId:'alerts.types.configure',allowedCameraIds:allowedCameraIds??[],body})));
  }
  async responsePolicySourceChoices(body: unknown, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const context=await this.responsePolicyContext(tenantId,'alerts.response_policies.read',user,sourceIp);
    return this.workspaceRequest(this.alertsClient.send({cmd:'alerts.response-policy.source-approval.choices.v1'},withInternalToken({...context,body})));
  }

  async listResponsePolicies(query: { cursor?: string; limit?: number }, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const context = await this.responsePolicyContext(tenantId, 'alerts.response_policies.read', user, sourceIp);
    return this.workspaceRequest(this.alertsClient.send({ cmd: 'alerts.response-policy.list.v1' }, withInternalToken({ ...query, ...context })));
  }

  async readResponsePolicyProducerTime(body:unknown,tenantId:string,user?:RequestUser,sourceIp?:string){
    if(!user?.roles?.includes('admin'))throw new ForbiddenException('response_policy_denied');
    const context=await this.responsePolicyContext(tenantId,'alerts.response_policies.configure',user,sourceIp);
    return this.workspaceRequest(this.alertsClient.send({cmd:'alerts.response-policy.producer-time.read.v1'},withInternalToken({body,...context})));
  }
  async saveResponsePolicyProducerTime(body:unknown,tenantId:string,user?:RequestUser,sourceIp?:string){
    if(!user?.roles?.includes('admin'))throw new ForbiddenException('response_policy_denied');
    const context=await this.responsePolicyContext(tenantId,'alerts.response_policies.configure',user,sourceIp);
    return this.workspaceRequest(this.alertsClient.send({cmd:'alerts.response-policy.producer-time.save.v1'},withInternalToken({body,...context})));
  }

  async responsePolicyCameras(query: { cursor?: string; limit?: number; siteId?: string }, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const context = await this.responsePolicyContext(tenantId, 'alerts.response_policies.read', user, sourceIp);
    return this.workspaceRequest(this.alertsClient.send({ cmd: 'alerts.response-policy.cameras.v1' }, withInternalToken({ ...query, ...context })));
  }
  async responsePolicyRouteChoices(body:unknown,tenantId:string,user?:RequestUser,sourceIp?:string){
    const context=await this.responsePolicyContext(tenantId,'alerts.response_policies.read',user,sourceIp);
    return this.workspaceRequest(this.alertsClient.send({cmd:POLICY_ROUTE_COMMANDS.choices},withInternalToken({body,...context})));
  }
  async responsePolicyLedgerChoices(body:unknown,tenantId:string,user?:RequestUser,sourceIp?:string){
    if(!user?.roles?.includes('admin'))throw new ForbiddenException('response_policy_denied');
    const context=await this.responsePolicyContext(tenantId,'alerts.response_policies.configure',user,sourceIp);
    return this.workspaceRequest(this.alertsClient.send({cmd:POLICY_ROUTE_COMMANDS.ledgerChoices},withInternalToken({body,...context})));
  }
  async responsePolicyDefaultRecipients(body:unknown,tenantId:string,user?:RequestUser,sourceIp?:string){
    if(!user?.roles?.includes('admin'))throw new ForbiddenException('response_policy_denied');
    const context=await this.responsePolicyContext(tenantId,'alerts.response_policies.configure',user,sourceIp);
    return this.workspaceRequest(this.alertsClient.send({cmd:POLICY_ROUTE_COMMANDS.defaultRecipients},withInternalToken({body,...context})));
  }
  async saveResponsePolicyRoute(body:unknown,tenantId:string,user?:RequestUser,sourceIp?:string){
    const context=await this.responsePolicyContext(tenantId,'alerts.response_policies.configure',user,sourceIp);
    return this.workspaceRequest(this.alertsClient.send({cmd:POLICY_ROUTE_COMMANDS.save},withInternalToken({body,...context})));
  }

  async responsePolicyCatalog(registryId: string, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const context = await this.responsePolicyContext(tenantId, 'alerts.response_policies.read', user, sourceIp);
    return this.workspaceRequest(this.alertsClient.send({ cmd: 'alerts.response-policy.catalog.v1' }, withInternalToken({ registryId, ...context })));
  }

  async readResponsePolicy(policyId: string, revision: number | undefined, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const context = await this.responsePolicyContext(tenantId, 'alerts.response_policies.read', user, sourceIp);
    return this.workspaceRequest(this.alertsClient.send({ cmd: 'alerts.response-policy.read.v1' }, withInternalToken({ policyId, revision, ...context })));
  }

  /** Builds same-site authority for scoped Ticketing configuration. The Alerts owner rechecks current camera facts. */
  async ticketingConfigureContext(tenantId: string, rawSelection: unknown, user?: RequestUser, sourceIp?: string) {
    if (user?.authnMethod !== 'bearer' || user.principalType !== 'user')
      throw new UnauthorizedException('An authenticated tenant user is required');
    const selection = ticketingConfigureSelection.safeParse(rawSelection);
    const permission = 'alerts.response_policies.configure';
    if (!selection.success) throw new ForbiddenException('Ticketing configuration scope denied');
    const { siteId, registryIds } = selection.data;
    const context = await this.responsePolicyContext(tenantId, permission, user, sourceIp);
    const tenant = context.tenantId;
    if (!(await tenantCapabilityAccess.filterPermissions(tenant, 'user', [permission])).includes(permission) ||
        registryIds.some(id => !context.allowedCameraIds.includes(id))) throw new ForbiddenException('Ticketing configuration scope denied');

    // Site-only authorization deliberately excludes a camera or zone from the IAM context.
    const sitePermissions = await Promise.all(getPrincipalIds(user).map(id => this.permissionsResolver.resolvePermissions(
      tenant, 'user', id, { siteId, sourceIp: sourceIp?.trim() || undefined }, undefined, { operation: 'admin' },
    )));
    if (!sitePermissions.some(grants => grants.includes(permission))) throw new ForbiddenException('Ticketing configuration scope denied');

    const topology = createInternalTcpClient({ hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'], defaultHost: 'topology-service' });
    try {
      const replies = await Promise.all(registryIds.map(registryId => firstValueFrom(topology.send<unknown>({ cmd: 'cameras.list' },
        withInternalToken({ tenantId: tenant, query: { cameraRef: registryId, limit: 2 } })).pipe(timeout(5000)))));
      for (const [index, reply] of replies.entries()) {
        const parsed = ticketingCameraReply.safeParse(reply);
        const camera = parsed.success ? parsed.data.data[0] : null;
        if (!camera || camera.tenantId !== tenant || camera.id !== registryIds[index] || camera.siteId !== siteId ||
            camera.permitted === false || camera.siteArchived === true) throw new ForbiddenException('Ticketing configuration scope denied');
      }
    } catch (error) {
      if (error instanceof ForbiddenException) throw error;
      throw new ServiceUnavailableException('Ticketing configuration scope unavailable');
    } finally {
      await topology.close();
    }
    return { ...context, siteId, allowedCameraIds: registryIds };
  }

  async configureTicketingRouting(
    body: TicketingRoutingConfigureV3Request, tenantId: string, user?: RequestUser, sourceIp?: string,
  ) {
    const target = ticketingRoutingConfigureV3Target(body);
    const tenants = process.env.TICKETING_GROUP_ROUTING_TENANTS?.split(',').map(value => value.trim()) ?? [];
    if (process.env.TICKETING_GROUP_ROUTING_ENABLED !== 'true' || target.tenantId !== tenantId ||
        !tenants.includes(tenantId)) throw new ForbiddenException('Ticketing routing is unavailable');

    if (process.env.ALERTS_TICKETING_TLS_ENABLED !== 'true' || process.env.ALERTS_TICKETING_TLS_PORT !== '7442')
      throw new ServiceUnavailableException('Ticketing routing transport unavailable');

    const context = await this.ticketingConfigureContext(tenantId, {
      siteId: target.siteId, registryIds: target.registryIds,
    }, user, sourceIp);
    const command = TicketingRoutingConfigureV3CommandSchema.parse({ actorId: context.actorId, nonce: randomUUID(), body });
    const response = await this.requestTicketingRoutingOwner(
      TICKETING_ROUTING_CONFIGURE_V3, command, ticketingRoutingConfigureV3Audience(command),
    );
    const result = parseTicketingRoutingConfigureV3Result(command.body, response);
    if (!result) throw new ServiceUnavailableException('Ticketing routing response unavailable');
    return result;
  }

  async ticketingNativeTypeChoices(body: unknown, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const selection = TicketingNativeTypeChoicesQuerySchema.parse(body);
    const tenants = process.env.TICKETING_GROUP_ROUTING_TENANTS?.split(',').map(value => value.trim()) ?? [];
    if (process.env.TICKETING_GROUP_ROUTING_ENABLED !== 'true' || !tenants.includes(tenantId))
      throw new ForbiddenException('Ticketing routing is unavailable');

    if (process.env.ALERTS_TICKETING_TLS_ENABLED !== 'true' || process.env.ALERTS_TICKETING_TLS_PORT !== '7442')
      throw new ServiceUnavailableException('Ticketing routing transport unavailable');

    const { siteId, registryId } = selection;
    const { actorId } = await this.ticketingConfigureContext(tenantId, { siteId, registryIds: [registryId] }, user, sourceIp);
    const command = TicketingRoutingNativeTypeChoicesV3CommandSchema.parse({
      version: 3, tenantId, siteId, registryId, actorId,
      permissionId: 'alerts.response_policies.configure', nonce: randomUUID(),
    });
    const response = await this.requestTicketingRoutingOwner(
      TICKETING_NATIVE_TYPE_CHOICES_READ_V3, command, ticketingRoutingNativeTypeChoicesV3Audience(command),
    );
    const parsed = TicketingRoutingNativeTypeChoicesV3ResultSchema.safeParse(response);
    if (!parsed.success || parsed.data.tenantId !== tenantId || parsed.data.siteId !== siteId ||
        parsed.data.registryId !== registryId ||
        new Set(parsed.data.types.map(type => type.alertTypeKey)).size !== parsed.data.types.length)
      throw new ServiceUnavailableException('Ticketing routing response unavailable');
    return parsed.data;
  }

  async ticketingPublishedList(body: unknown, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const selection = TicketingPublishedListQueryV3Schema.parse(body);
    const tenants = process.env.TICKETING_GROUP_ROUTING_TENANTS?.split(',').map(value => value.trim()) ?? [];
    if (process.env.TICKETING_GROUP_ROUTING_ENABLED !== 'true' || !tenants.includes(tenantId))
      throw new ForbiddenException('Ticketing routing is unavailable');
    if (process.env.ALERTS_TICKETING_TLS_ENABLED !== 'true' || process.env.ALERTS_TICKETING_TLS_PORT !== '7442')
      throw new ServiceUnavailableException('Ticketing routing transport unavailable');

    const { siteId, registryIds } = selection;
    const { actorId, tenantId: tenant } = await this.ticketingConfigureContext(tenantId, { siteId, registryIds }, user, sourceIp);
    const command = TicketingPublishedListCommandV3Schema.parse({
      version: 3,
      actorId,
      permissionId: 'alerts.response_policies.configure',
      request: { ...selection, tenantId: tenant },
      nonce: randomUUID(),
    });
    const response = await this.requestTicketingRoutingOwner(TICKETING_PUBLISHED_LIST_READ_V3, command, ticketingPublishedListV3Audience(command));
    const parsed = TicketingPublishedListResultV3Schema.safeParse(response);
    const allowedCameras = new Set(registryIds);
    if (!parsed.success || (parsed.data.status === 'available' && (
      parsed.data.items.length > selection.limit || parsed.data.items.some(item =>
        !allowedCameras.has(item.registryId) || item.published.tenantId !== tenant || item.published.siteId !== siteId ||
        (item.bindingDigest !== undefined) !== (selection.includeBindingDigest === true))
    ))) throw new ServiceUnavailableException('Ticketing routing response unavailable');
    return parsed.data;
  }

  private async requestTicketingRoutingOwner(
    commandName: typeof TICKETING_ROUTING_CONFIGURE_V3 | typeof TICKETING_NATIVE_TYPE_CHOICES_READ_V3 | typeof TICKETING_PUBLISHED_LIST_READ_V3,
    command: unknown, audience: string,
  ) {
    const metadata = new URL('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity');
    metadata.searchParams.set('audience', audience);

    let workloadToken: string;
    try {
      const response = await fetch(metadata, {
        headers: { 'Metadata-Flavor': 'Google' }, redirect: 'error', signal: AbortSignal.timeout(3000),
      });
      if (!response.ok || response.headers.get('Metadata-Flavor') !== 'Google') throw new Error('identity unavailable');
      workloadToken = (await response.text()).trim();
      if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(workloadToken) ||
          workloadToken.length > 8192) throw new Error('invalid identity');
    } catch {
      throw new ServiceUnavailableException('Ticketing routing authorization unavailable');
    }

    const routingClient = createInternalTcpClient({
      hostEnvKeys: ['ALERTS_SERVICE_HOST', 'ALERTS_HOST'],
      portEnvKeys: ['ALERTS_TICKETING_TLS_PORT'],
      defaultHost: 'alerts-service',
      tlsEnabledEnvKeys: ['ALERTS_TICKETING_TLS_ENABLED'],
      tlsRequired: true,
    });
    try {
      const payload = withInternalToken({ command, workloadToken });
      const response = commandName === TICKETING_PUBLISHED_LIST_READ_V3
        ? routingClient.send({ cmd: 'alerts.ticketing.routing.published-list.read.v3' }, payload)
        : routingClient.send({ cmd: commandName }, payload);
      return await this.workspaceRequest(response.pipe(timeout(15000)));
    } finally {
      await routingClient.close();
    }
  }

  async saveResponsePolicy(body: { policy: unknown; expectedRevision: number; commandId: string }, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const context = await this.responsePolicyContext(tenantId, 'alerts.response_policies.configure', user, sourceIp);
    return this.workspaceRequest(this.alertsClient.send({ cmd: 'alerts.response-policy.save.v1' }, withInternalToken({ ...body, ...context })));
  }

  async withdrawResponsePolicy(policyId: string, expectedRevision: number, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const context = await this.responsePolicyContext(tenantId, 'alerts.response_policies.configure', user, sourceIp);
    return this.workspaceRequest(this.alertsClient.send({ cmd: 'alerts.response-policy.withdraw.v1' }, withInternalToken({ policyId, expectedRevision, ...context })));
  }

  async previewResponsePolicy(body: { policy: unknown; facts: unknown[]; now: number; simulation?: unknown }, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const context = await this.responsePolicyContext(tenantId, 'alerts.response_policies.read', user, sourceIp);
    return this.workspaceRequest(this.alertsClient.send({ cmd: 'alerts.response-policy.preview.v1' }, withInternalToken({ ...body, ...context })));
  }

  private workspacePrincipal(tenantId: string, user?: RequestUser) {
    if (!user?.sub?.trim() || (user.principalType && user.principalType !== 'user') ||
        user.tenantId !== requireTenant(tenantId)) {
      throw new UnauthorizedException('An authenticated tenant user is required');
    }
    return user.sub.trim();
  }

  private async workspaceRequest(request: Observable<unknown>) {
    try {
      return await firstValueFrom(request);
    } catch (error) {
      const statusCode = extractRpcStatusCode(error);
      if (statusCode && statusCode >= 400 && statusCode <= 599) {
        throw new HttpException({ statusCode, message: extractRpcErrorMessage(error) ?? 'Alerts request failed',
          ...(extractRpcErrorCode(error) ? { code: extractRpcErrorCode(error) } : {}),
          ...(statusCode === 409 ? extractRpcConflictState(error) : {}) }, statusCode);
      }
      throwRpcHttpException(error);
    }
  }

  async acknowledge(
    id: string,
    tenantId: string,
    input: { idempotencyKey: string; note?: string },
    user?: RequestUser,
    context?: { sourceIp?: string; requestId?: string; userAgent?: string },
  ) {
    const allowedCameraIds = await this.resolveAllowedCameraIds(
      tenantId,
      'alerts.alerts.write',
      user,
      context?.sourceIp,
    );
    return firstValueFrom(
      this.alertsClient.send<unknown>(
        { cmd: ALERTS_OBJECT_INTERNAL_COMMANDS.acknowledge },
        withContractPayload(ALERTS_OBJECT_INTERNAL_COMMANDS.acknowledge, {
          tenantId: requireTenant(tenantId),
          id,
          permissionId: 'alerts.alerts.write',
          allowedCameraIds: allowedCameraIds ?? [],
          idempotencyKey: input.idempotencyKey,
          note: input.note,
          actorId: user?.sub ?? '',
          actorType: user?.principalType ?? 'user',
          actorRole: user?.roles?.[0],
          requestId: context?.requestId,
          sourceIp: context?.sourceIp,
          userAgent: context?.userAgent,
        }),
      ),
    );
  }

  async stats({
    tenantId,
    from,
    to,
    severity,
    siteId,
    view,
    includeBuckets,
    user,
    sourceIp,
  }: {
    tenantId: string;
    from?: number | string;
    to?: number | string;
    severity?: string;
    siteId?: string;
    view?: 'incidents' | 'detections';
    includeBuckets?: boolean;
    user?: RequestUser;
    sourceIp?: string;
  }) {
    const allowedCameraIds = await this.resolveAllowedCameraIds(
      tenantId,
      'alerts.stats.read',
      user,
      sourceIp,
    );
    return firstValueFrom(
      this.alertsClient.send<unknown>(
        { cmd: 'alerts.stats' },
        withInternalToken({
          tenantId: requireTenant(tenantId),
          from: this.parseNumber(from),
          to: this.parseNumber(to),
          severity,
          siteId,
          view,
          includeBuckets: view === 'incidents' && includeBuckets === true,
          cameraIds:
            view === 'incidents' ? (allowedCameraIds ?? []) : allowedCameraIds,
          locale: this.appI18n.currentLocale(),
        }),
      ),
    );
  }

  async taxonomy(tenantId: string): Promise<AlertTaxonomyEntry[]> {
    const entries = await this.alertTypesService.list(requireTenant(tenantId));
    return entries.map((entry) => ({
      key: entry.key,
      label: entry.label,
      category: entry.category,
      enabled: entry.enabled ?? true,
      isDefault: entry.isDefault ?? false,
      ...(entry.id ? { id: entry.id } : {}),
      ...(entry.shortName ? { shortName: entry.shortName } : {}),
      ...(entry.iconKey ? { iconKey: entry.iconKey } : {}),
    }));
  }

  async getNotificationRouting(
    tenantId: string,
  ): Promise<NotificationRoutingSettings> {
    const resolvedTenantId = requireTenant(tenantId);
    return firstValueFrom(
      // Asserted, not validated: alerts owns this shape and the gateway forwards
      // it untouched. Every other response on this client is `unknown`.
      this.alertsClient.send<NotificationRoutingSettings>(
        { cmd: 'notification-routing.get' },
        withInternalToken({
          tenantId: resolvedTenantId,
        }),
      ),
    );
  }

  async setNotificationRouting(
    tenantId: string,
    body: NotificationRoutingSettings,
  ): Promise<NotificationRoutingSettings> {
    const resolvedTenantId = requireTenant(tenantId);
    return firstValueFrom(
      this.alertsClient.send<NotificationRoutingSettings>(
        { cmd: 'notification-routing.set' },
        withInternalToken({
          tenantId: resolvedTenantId,
          body,
        }),
      ),
    );
  }

  async getI4Bindings(tenantId: string, user?: RequestUser, sourceIp?: string) {
    const actorId = this.workspacePrincipal(tenantId, user);
    await this.requireGlobalRoutingAuthority(tenantId,user,sourceIp);
    return firstValueFrom(this.alertsClient.send({ cmd: 'notification-routing.get' }, withInternalToken({
      tenantId: requireTenant(tenantId), operation: 'i4-binding-v1', actorId,
    })));
  }

  async setI4Binding(tenantId: string, body: { recipientId: string; principalId: string; consent: 'opted_in' | 'opted_out'; subscriptions?: { groupOpen: boolean; eventTypes: string[] }; expectedRevision: number; commandId: string }, user?: RequestUser, sourceIp?: string) {
    const actorId = this.workspacePrincipal(tenantId, user);
    await this.requireGlobalRoutingAuthority(tenantId,user,sourceIp);
    return firstValueFrom(this.alertsClient.send({ cmd: 'notification-routing.set' }, withInternalToken({
      tenantId: requireTenant(tenantId), operation: 'i4-binding-v1', body, actorId,
    })));
  }

  async listDeliveries(
    tenantId: string,
    input: {
      sourceId: string;
      channel?: DeliveryChannel;
      provider?: DeliveryProvider | 'meta';
      status?: DeliveryJobStatus;
    },
    user?: RequestUser,
    sourceIp?: string,
  ) {
    // Incident notification IDs are persisted Alert event IDs, including the
    // canonical episode opener; authorize that source before exposing its jobs.
    await this.detail(input.sourceId, tenantId, user, sourceIp);
    const response = await firstValueFrom(
      this.alertsClient.send<unknown>(
        { cmd: API_GATEWAY_INTERNAL_COMMANDS.notificationDeliveries.list },
        withContractPayload(
          API_GATEWAY_INTERNAL_COMMANDS.notificationDeliveries.list,
          {
            tenantId: requireTenant(tenantId),
            sourceDomain: 'alerts',
            sourceId: input.sourceId,
            channel: input.channel,
            provider: input.provider,
            status: input.status,
          },
        ),
      ),
    );
    return redactAlertDiagnostics(sanitizeDeliveryProofResponse(response), canViewAlertDiagnostics(user, tenantId));
  }

  private parseNumber(value?: number | string) {
    if (value === undefined) {
      return undefined;
    }
    return Number(value);
  }

  /** No-scope IAM resolution admits only global bindings; a camera-limited role cannot edit tenant-wide routing. */
  private async requireGlobalRoutingAuthority(tenantId: string, user?: RequestUser, sourceIp?: string) {
    this.workspacePrincipal(tenantId,user);
    const principals=getPrincipalIds(user);
    if (!principals.length) throw new ForbiddenException('Global notification routing authority required');
    const permissions=await Promise.all(principals.map(principalId=>this.permissionsResolver.resolvePermissions(
      requireTenant(tenantId),'user',principalId,sourceIp?.trim()?{sourceIp:sourceIp.trim()}:undefined,undefined,{operation:'admin'})));
    if (permissions.some(value=>!Array.isArray(value))) throw new ServiceUnavailableException('Notification routing authority unavailable');
    const grants=new Set(permissions.flat());
    if (!grants.has('alerts.types.configure') || !grants.has('alerts.alerts.read')) throw new ForbiddenException('Global notification routing authority required');
  }
  private async resolveAllowedCameraIds(
    tenantId: string,
    permissionId: string,
    user?: RequestUser,
    sourceIp?: string,
  ): Promise<string[] | undefined> {
    return resolvePrincipalCameraScope(
      this.permissionsResolver,
      requireTenant(tenantId),
      permissionId,
      user,
      sourceIp,
    );
  }

  private sanitizeAlertMediaUrls(response: unknown): unknown {
    if (!response || typeof response !== 'object') {
      return response;
    }
    const data = (response as { data?: unknown }).data;
    if (!Array.isArray(data)) {
      return response;
    }
    return {
      ...(response as Record<string, unknown>),
      data: data.map((item) => this.sanitizeAlertListItem(item)),
    };
  }

  private sanitizeAlertListItem(item: unknown): unknown {
    if (!item || typeof item !== 'object') {
      return item;
    }
    const row = item as Record<string, unknown>;
    const id =
      typeof row.id === 'string' && row.id.trim() ? row.id.trim() : undefined;
    const sanitized: Record<string, unknown> = { ...row };
    const latestImage =
      row.latestImage &&
      typeof row.latestImage === 'object' &&
      !Array.isArray(row.latestImage)
        ? (row.latestImage as Record<string, unknown>)
        : undefined;
    const latestImageEventId =
      typeof latestImage?.sourceEventId === 'string' &&
      latestImage.sourceEventId.trim()
        ? latestImage.sourceEventId.trim()
        : id;
    const hasSnapshot = typeof row.snapshotUrl === 'string';
    const hasRecording = typeof row.alertRecordingUrl === 'string';
    if (
      latestImageEventId &&
      (hasSnapshot || typeof latestImage?.url === 'string')
    ) {
      sanitized.snapshotUrl = this.alertMediaPath(
        latestImageEventId,
        'preview',
      );
    } else if (hasSnapshot) {
      delete sanitized.snapshotUrl;
    }
    if (
      latestImage &&
      latestImageEventId &&
      typeof latestImage.url === 'string'
    ) {
      sanitized.latestImage = {
        ...latestImage,
        url: this.alertMediaPath(latestImageEventId, 'preview'),
      };
    }
    if (id && hasRecording) {
      sanitized.alertRecordingUrl = this.alertMediaPath(id, 'clip');
    } else if (hasRecording) {
      delete sanitized.alertRecordingUrl;
    }
    if (
      row.payload &&
      typeof row.payload === 'object' &&
      !Array.isArray(row.payload)
    ) {
      sanitized.payload = this.sanitizeAlertPayloadMedia(
        row.payload as Record<string, unknown>,
        id,
      );
    }
    return sanitized;
  }

  private sanitizeAlertPayloadMedia(
    payload: Record<string, unknown>,
    alertId?: string,
  ) {
    const sanitized: Record<string, unknown> = { ...payload };
    if (alertId && typeof sanitized.snapshotUrl === 'string') {
      sanitized.snapshotUrl = this.alertMediaPath(alertId, 'preview');
    } else {
      delete sanitized.snapshotUrl;
    }
    if (alertId && typeof sanitized.alertRecordingUrl === 'string') {
      sanitized.alertRecordingUrl = this.alertMediaPath(alertId, 'clip');
    } else {
      delete sanitized.alertRecordingUrl;
    }
    delete sanitized.signedUrl;
    delete sanitized.signedReadUrl;
    return sanitized;
  }

  private alertMediaPath(
    alertId: string,
    kind: 'preview' | 'clip' | 'download',
  ) {
    return `/web-api/media/alerts/${encodeURIComponent(alertId)}/${kind}`;
  }
}
