import {IncidentTaskStatusV2BodySchema,IncidentTaskStatusV2ResultSchema} from '@veyviz/contracts/dist/incident-task-context-v1';
import {OperationsLedgerIncidentTaskContextBodySchema,OperationsLedgerIncidentTaskContextResultSchema,type OperationsLedgerIncidentTaskContextBody} from './operations-ledger.schemas';
import { StaffLabelReadResultSchema } from '@veyviz/contracts/dist/staff-label-read-v1';
import { GuestIdentityPolicyWriteV2Schema, GuestIdentityPolicyResultV2Schema, GuestIdentityCreateV2Schema, GuestIdentityListV2Schema, GuestIdentityOwnerReadV2Schema, GuestIdentityReadV2Schema, GuestArrivalV2Schema } from '@veyviz/contracts/dist/manual-guest-identity-v2';
import { z } from 'zod';
import { VisitFollowUpChoicesResultSchema,VisitFollowUpBindingResultSchema,VisitFollowUpLabelResultSchema } from '@veyviz/contracts/dist/visit-follow-up-v1';
import { StaffEnabledReadResultSchema } from '@veyviz/contracts/dist/staff-follow-up-v1';
import {
  ForbiddenException,
  ServiceUnavailableException,
  ConflictException,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import type { RequestUser } from '../../auth/types';
import { resolveTenantOperationsLedgerConfig } from '../../config/tenant-menu-config';
import { OperationsLedgerObjectAuth } from './operations-ledger.object-auth';
import { IamService } from '../iam/iam.service';
import { PermissionsResolverService } from '../../auth/permissions-resolver.service';
import { getPrincipalIds } from '../../common/request-principal';
import { expandPermissionAliases } from '../../auth/permission-aliases';
import {
  API_GATEWAY_INTERNAL_COMMANDS,
  type InternalCommandName,
  parseApiGatewayCommandPayload,
} from '@veyviz/contracts';
import type {
  OperationsLedgerAreaBody,
  OperationsLedgerAlertTriageQuery,
  OperationsLedgerCameraCapabilityBody,
  OperationsLedgerContextBody,
  OperationsLedgerDecisionBody,
  OperationsLedgerDecisionV2Body,
  OperationsLedgerReviewV2Body,
  OperationsLedgerTaskActionBody,
  OperationsLedgerTaskPolicyBody,
  OperationsLedgerListEventsQuery,
  OperationsLedgerReportBody,
  OperationsLedgerReportDataQuery,
  OperationsLedgerReviewBody,
  OperationsLedgerRuleInstanceBody,
  OperationsLedgerScopeQuery,
} from './operations-ledger.schemas';
import { withInternalToken } from '../../common/internal-payload';
import { ManualGuestChoicesResultSchema, ManualGuestExtendedChoicesResultSchema, ManualGuestOwnerChoicesResultSchema, ManualGuestCreateBodySchema, ManualGuestListBodySchema, ManualGuestTransitionBodySchema, ManualGuestVisitSchema, ManualGuestMutationResultSchema } from '@veyviz/contracts/dist/manual-guest-v1';
import {
  ManualGuestChoicesQuerySchema, OperationsLedgerRoutingAreaCreateBodySchema, OperationsLedgerRoutingAreaCreateResultSchema,
  OperationsLedgerRoutingAreaReadResultSchema,
  type OperationsLedgerRoutingAreaCreateBody,
} from './operations-ledger.schemas';
import type { ManualGuestChoicesQuery, ManualGuestListQuery, ManualGuestCreateBody, ManualGuestTransitionBody } from './operations-ledger.schemas';
import {
  OWNER_VALIDATION_MESSAGE_PATTERN,
  extractRpcErrorCode,
  extractRpcErrorMessage,
  extractRpcStatusCode,
  throwRpcHttpException,
} from '../../common/rpc-http-error';

const currentRoutingCameraReply = z.object({ data: z.tuple([z.object({
  id: z.string(), siteId: z.string(), tenantId: z.string(), permitted: z.literal(true),
  siteArchived: z.literal(false).optional(),
}).passthrough()]) }).passthrough();

type InternalMessage = {
  tenantId: string;
  internalToken?: string;
  [key: string]: unknown;
};

/** Every operator-facing call carries the same tenant + principal + audit trio. */
type ScopedInput = {
  tenantId: string;
  user?: RequestUser;
  sourceIp?: string;
};

@Injectable()
export class OperationsLedgerService {
  private readonly analyticsClient: ClientProxy;
  private topologyClient?: ClientProxy;
  private visitAlertsClient?: ClientProxy;

  constructor(private readonly objectAuth: OperationsLedgerObjectAuth, @Optional() private readonly iam?: IamService,
    @Optional() private readonly permissionsResolver?: PermissionsResolverService) {
    this.analyticsClient = createInternalTcpClient({
      hostEnvKeys: [
        'OPERATIONS_LEDGER_SERVICE_HOST',
        'OPERATIONS_LEDGER_HOST',
        'ANALYTICS_SERVICE_HOST',
        'ANALYTICS_HOST',
      ],
      portEnvKeys: [
        'OPERATIONS_LEDGER_SERVICE_PORT',
        'OPERATIONS_LEDGER_PORT',
        'ANALYTICS_SERVICE_PORT',
        'ANALYTICS_PORT',
      ],
      defaultHost: 'operations-ledger-service',
      defaultPort: 7001,
    });
  }

  onModuleDestroy(){this.topologyClient?.close();this.visitAlertsClient?.close();this.analyticsClient.close();}

  private async sendVisit(cmd: InternalCommandName, payload: InternalMessage) {
    try {
      return await firstValueFrom(this.analyticsClient.send<unknown>({ cmd },
        parseApiGatewayCommandPayload(cmd, withInternalToken(payload))));
    } catch (error) {
      const status = extractRpcStatusCode(error);
      if (status === 503 || status === undefined) throw new ServiceUnavailableException('MANUAL_VISITS_UNAVAILABLE');
      this.throwOwnerError(error);
    }
  }

  private async visitScope(input: ScopedInput, permission: string) {
    if (process.env.OPERATIONS_MANUAL_VISITS_ENABLED !== 'true')
      throw new ServiceUnavailableException('MANUAL_VISITS_UNAVAILABLE');
    const { actorId, actorRole } = this.actor(input.user);
    const { tenantId, allowedCameraIds } = await this.scope(input, permission, true);
    if (!Array.isArray(allowedCameraIds) || !allowedCameraIds.length || allowedCameraIds.length > 500)
      throw new ForbiddenException('Visit camera scope is unavailable.');
    return { tenantId, allowedCameraIds, actorId, actorRole };
  }

  async visitFollowUpBinding(input:ScopedInput & {siteId:string;areaId:string;visitId:string}){
    const ref=z.string().trim().min(1).max(200),siteId=ref.parse(input.siteId),areaId=ref.parse(input.areaId),visitId=ref.parse(input.visitId);
    const visit=await this.visitScope(input,'operations.ledger_visits.write'),policy=await this.scope(input,'alerts.response_policies.read',true);
    if(!Array.isArray(policy.allowedCameraIds))throw new ForbiddenException('Visit response source is unavailable.');
    const raw=await firstValueFrom(this.analyticsClient.send({cmd:API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.visitFollowUpBindingRead},withInternalToken({tenantId:visit.tenantId,allowedCameraIds:visit.allowedCameraIds,body:{siteId,areaId,visitId,actorId:visit.actorId,actorRole:visit.actorRole}})).pipe(timeout(5000)));
    const parsed=VisitFollowUpBindingResultSchema.parse(raw),binding=parsed.data;
    if(!binding||binding.siteId!==siteId||!visit.allowedCameraIds.includes(binding.registryId)||binding.registryIds.some(id=>!policy.allowedCameraIds!.includes(id)))throw new ForbiddenException('Visit response source is unavailable.');
    const freshVisit=await this.visitScope(input,'operations.ledger_visits.write'),freshPolicy=await this.scope(input,'alerts.response_policies.read',true);
    if(!Array.isArray(freshPolicy.allowedCameraIds)||!freshVisit.allowedCameraIds.includes(binding.registryId)||binding.registryIds.some(id=>!freshPolicy.allowedCameraIds!.includes(id)))throw new ForbiddenException('Visit response source is unavailable.');
    return VisitFollowUpLabelResultSchema.parse({label:binding.label});
  }

  async visitFollowUpChoices(input:ScopedInput & {siteId:string;registryId:string}){
    const ref=z.string().trim().min(1).max(200),siteId=ref.parse(input.siteId),registryId=ref.parse(input.registryId);
    const visit=await this.visitScope(input,'operations.ledger_visits.write'),policy=await this.scope(input,'alerts.response_policies.read',true);
    if(!Array.isArray(policy.allowedCameraIds)||!visit.allowedCameraIds.includes(registryId)||!policy.allowedCameraIds.includes(registryId)||process.env.ALERTS_SERVICE_TLS_ENABLED?.trim().toLowerCase()!=='true')throw new ForbiddenException('Visit response choices are unavailable.');
    const actor=this.actor(input.user),allowed=policy.allowedCameraIds;
    this.visitAlertsClient??=createInternalTcpClient({hostEnvKeys:['ALERTS_SERVICE_HOST'],portEnvKeys:['ALERTS_SERVICE_PORT'],tlsEnabledEnvKeys:['ALERTS_SERVICE_TLS_ENABLED'],defaultHost:'alerts-service',defaultPort:7001});
    const raw=await firstValueFrom(this.visitAlertsClient.send({cmd:API_GATEWAY_INTERNAL_COMMANDS.alerts.visitFollowUpBindingChoices},withInternalToken({tenantId:visit.tenantId,actorId:actor.actorId,actorType:'user',permissionId:'alerts.response_policies.read',allowedCameraIds:allowed,siteId,registryId})).pipe(timeout(5000)));
    const parsed=VisitFollowUpChoicesResultSchema.parse(raw);
    if(parsed.items.some(item=>item.binding.siteId!==siteId||item.binding.registryId!==registryId||item.binding.registryIds.some(id=>!allowed.includes(id))))throw new ServiceUnavailableException('Visit response choices are unavailable.');
    const freshVisit=await this.visitScope(input,'operations.ledger_visits.write'),freshPolicy=await this.scope(input,'alerts.response_policies.read',true);
    if(!Array.isArray(freshPolicy.allowedCameraIds)||!freshVisit.allowedCameraIds.includes(registryId)||JSON.stringify([...freshPolicy.allowedCameraIds].sort())!==JSON.stringify([...allowed].sort()))throw new ForbiddenException('Visit response choices are unavailable.');
    return parsed;
  }

  async listVisitChoices(input: ScopedInput & { query: ManualGuestChoicesQuery }) {
    const query = ManualGuestChoicesQuerySchema.parse(input.query);
    const { tenantId, allowedCameraIds, actorId, actorRole } = await this.visitScope(input, 'operations.ledger_visits.read');
    const result = await this.sendVisit(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.visitsChoices,
      { tenantId, allowedCameraIds, body: { siteId:query.siteId,limit:query.limit,actorId,actorRole } });
    const parsed = ManualGuestOwnerChoicesResultSchema.safeParse(result);
    if (!parsed.success || parsed.data.choices.length > query.limit ||
        parsed.data.choices.some(choice => choice.siteId !== query.siteId) ||
        new Set(parsed.data.choices.map(choice => choice.areaId)).size !== parsed.data.choices.length)
      throw new ServiceUnavailableException('MANUAL_VISITS_UNAVAILABLE');
    if(query.includeCameras!=='1')return ManualGuestChoicesResultSchema.parse({choices:parsed.data.choices.map(({cameraIds:_cameraIds,...choice})=>choice),hasMore:parsed.data.hasMore});
    const ids=[...new Set(parsed.data.choices.flatMap(choice=>(choice.cameraIds??[])))];
    if(ids.some(id=>!allowedCameraIds.includes(id)))throw new ServiceUnavailableException('MANUAL_VISITS_UNAVAILABLE');
    let writeAllowed:ReadonlySet<string>=new Set();
    try{const writable=await this.visitScope(input,'operations.ledger_visits.write');writeAllowed=new Set(writable.allowedCameraIds);}catch{/* Read-only callers retain area and camera labels. */}
    let names=new Map<string,string>(),cameraChoicesAvailable=parsed.data.cameraBindingAvailable!==undefined&&ids.length<=64&&parsed.data.choices.every(choice=>(choice.cameraIds?.length??0)>0);
    if(cameraChoicesAvailable&&ids.length)try{
      this.topologyClient??=createInternalTcpClient({hostEnvKeys:['TOPOLOGY_SERVICE_HOST','TOPOLOGY_HOST'],portEnvKeys:['TOPOLOGY_SERVICE_PORT','TOPOLOGY_PORT'],defaultHost:'topology-service'});
      const entries=await Promise.all(ids.map(async id=>{
        const value=await firstValueFrom(this.topologyClient!.send<unknown>({cmd:'cameras.list'},withInternalToken({tenantId,query:{cameraRef:id,limit:2}})).pipe(timeout(5000)));
        const response=z.object({data:z.array(z.object({id:z.string(),tenantId:z.string(),siteId:z.string(),name:z.string().trim().min(1).max(200),permitted:z.boolean().optional(),siteArchived:z.boolean().optional()}).passthrough()).length(1)}).passthrough().parse(value);
        const camera=response.data[0];if(camera.id!==id||camera.tenantId!==tenantId||camera.siteId!==query.siteId||camera.permitted===false||camera.siteArchived===true)throw new Error('camera_scope_changed');
        return [id,camera.name] as const;
      }));names=new Map(entries);
    }catch{cameraChoicesAvailable=false;names=new Map();}
    return ManualGuestExtendedChoicesResultSchema.parse({choices:parsed.data.choices.map(({cameraIds,...choice})=>({...choice,cameras:cameraChoicesAvailable?(cameraIds??[]).map(registryId=>({registryId,label:names.get(registryId)!,writable:writeAllowed.has(registryId)})):[]})),hasMore:parsed.data.hasMore,cameraChoicesAvailable,cameraBindingAvailable:parsed.data.cameraBindingAvailable===true&&cameraChoicesAvailable,...(parsed.data.arrivalFollowUpAvailable===true&&parsed.data.cameraBindingAvailable===true&&cameraChoicesAvailable?{arrivalFollowUpAvailable:true}:{})});
  }

  async listVisits(input: ScopedInput & { query: ManualGuestListQuery }) {
    const query = ManualGuestListBodySchema.parse(input.query);
    const { tenantId, allowedCameraIds, actorId, actorRole } = await this.visitScope(input, 'operations.ledger_visits.read');
    const result = await this.sendVisit(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.visitsList,
      { tenantId, allowedCameraIds, body: { ...query, actorId, actorRole } });
    const parsed = z.array(ManualGuestVisitSchema).max(query.limit).safeParse(result);
    if (!parsed.success || parsed.data.some(visit => visit.tenantId !== tenantId || visit.siteId !== query.siteId || visit.areaId !== query.areaId || visit.cameraRegistryId!==undefined&&!allowedCameraIds.includes(visit.cameraRegistryId))) throw new ServiceUnavailableException('MANUAL_VISITS_UNAVAILABLE');
    const compareId = (left: string, right: string) => Buffer.compare(Buffer.from(left, 'utf8'), Buffer.from(right, 'utf8'));
    if (parsed.data.some((visit, i) => (query.afterId !== undefined && compareId(visit.id, query.afterId) <= 0) || (i > 0 && compareId(parsed.data[i - 1].id, visit.id) >= 0))) throw new ServiceUnavailableException('MANUAL_VISITS_UNAVAILABLE');
    return parsed.data;
  }

  async createVisit(input: ScopedInput & { body: ManualGuestCreateBody }) {
    const body = ManualGuestCreateBodySchema.parse(input.body);
    const { tenantId, allowedCameraIds, actorId, actorRole } = await this.visitScope(input, 'operations.ledger_visits.write');
    if(body.arrivalFollowUp?.binding){
      const policy=await this.scope(input,'alerts.response_policies.read',true),binding=body.arrivalFollowUp.binding;
      if(!Array.isArray(policy.allowedCameraIds)||binding.registryId!==body.cameraRegistryId||binding.siteId!==body.siteId||binding.registryIds.some(id=>!policy.allowedCameraIds!.includes(id)))throw new ForbiddenException('Visit response choices are unavailable.');
    }
    const result = await this.sendVisit(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.visitsCreate,
      { tenantId, allowedCameraIds, body: { ...body, actorId, actorRole } });
    const parsed = ManualGuestMutationResultSchema.safeParse(result);
    if (!parsed.success || parsed.data.state !== 'expected' || parsed.data.version !== 1)
      throw new ServiceUnavailableException('MANUAL_VISITS_UNAVAILABLE');
    return parsed.data;
  }

  private async assertCurrentGuestHost(tenantId: string, actorId: string) {
    if (!this.iam) throw new ServiceUnavailableException('Current staff identity is unavailable.');
    const result = StaffEnabledReadResultSchema.safeParse(await this.iam.readStaffEnabled(tenantId, [actorId]));
    if (!result.success || !result.data.available || result.data.items.length !== 1 || result.data.items[0].id !== actorId || !result.data.items[0].enabled)
      throw new ForbiddenException('Current staff identity is unavailable.');
  }

  async createGuestVisitV2(input: ScopedInput & { body: z.infer<typeof GuestIdentityCreateV2Schema> }) {
    const request = GuestIdentityCreateV2Schema.parse(input.body);
    const scope = await this.visitScope(input, 'operations.ledger_visits.write');
    await this.assertCurrentGuestHost(scope.tenantId, scope.actorId);
    const fresh = await this.visitScope(input, 'operations.ledger_visits.write');
    if (fresh.actorId !== scope.actorId || fresh.tenantId !== scope.tenantId ||
      JSON.stringify([...fresh.allowedCameraIds].sort()) !== JSON.stringify([...scope.allowedCameraIds].sort())) throw new ForbiddenException('Visit scope changed.');
    await this.assertCurrentGuestHost(fresh.tenantId, fresh.actorId);
    const result = await this.sendVisit(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.guestVisitsCreate,
      { tenantId: fresh.tenantId, allowedCameraIds: fresh.allowedCameraIds, body: { actorId: fresh.actorId, actorRole: fresh.actorRole, request } });
    const parsed = ManualGuestMutationResultSchema.safeParse(result);
    if (!parsed.success || parsed.data.state !== 'expected' || parsed.data.version !== 1) throw new ServiceUnavailableException('MANUAL_VISITS_UNAVAILABLE');
    return parsed.data;
  }

  async arriveGuestVisitV2(input: ScopedInput & { body: z.infer<typeof GuestArrivalV2Schema> }) {
    const body = GuestArrivalV2Schema.parse(input.body);
    const scope = await this.visitScope(input, 'operations.ledger_visits.write');
    const result = ManualGuestMutationResultSchema.parse(await this.sendVisit(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.guestVisitsArrive,
      { tenantId: scope.tenantId, allowedCameraIds: scope.allowedCameraIds, body: { ...body, actorId: scope.actorId, actorRole: scope.actorRole } }));
    if (result.id !== body.visitId || result.state !== 'arrived' || result.version !== body.expectedVersion + 1)
      throw new ServiceUnavailableException('MANUAL_VISITS_UNAVAILABLE');
    return result;
  }

  async listGuestVisitsV2(input: ScopedInput & { body: z.infer<typeof GuestIdentityListV2Schema> }) {
    const body = GuestIdentityListV2Schema.parse(input.body);
    const scope = await this.visitScope(input, 'operations.ledger_visits.read');
    const result = GuestIdentityOwnerReadV2Schema.array().max(body.limit).parse(await this.sendVisit(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.guestVisitsList,
      { tenantId: scope.tenantId, allowedCameraIds: scope.allowedCameraIds, body }));
    if (result.some(item => item.siteId !== body.siteId || item.areaId !== body.areaId)) throw new ServiceUnavailableException('MANUAL_VISITS_UNAVAILABLE');
    const labels = new Map<string, string>();
    if (this.iam) for (const id of new Set(result.map(item => item.hostUserId).filter((value): value is string => value !== undefined))) {
      try { const label = StaffLabelReadResultSchema.safeParse(await this.iam.readStaffLabels(scope.tenantId, [id]));
        if (label.success && label.data.available && label.data.items.length === 1 && label.data.items[0].id === id) labels.set(id, label.data.items[0].label);
      } catch { /* An unavailable label never becomes a fabricated identity. */ }
    }
    const fresh = await this.visitScope(input, 'operations.ledger_visits.read');
    if (fresh.tenantId !== scope.tenantId || JSON.stringify([...fresh.allowedCameraIds].sort()) !== JSON.stringify([...scope.allowedCameraIds].sort()))
      throw new ForbiddenException('Visit scope changed.');
    const current = GuestIdentityOwnerReadV2Schema.array().max(body.limit).parse(await this.sendVisit(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.guestVisitsList,
      { tenantId: fresh.tenantId, allowedCameraIds: fresh.allowedCameraIds, body }));
    if (JSON.stringify(current) !== JSON.stringify(result)) throw new ServiceUnavailableException('Guest visit data changed.');
    return GuestIdentityReadV2Schema.array().parse(current.map(({ hostUserId, ...item }) => ({ ...item, ...(hostUserId && labels.has(hostUserId) ? { hostLabel: labels.get(hostUserId)! } : {}) })));
  }

  async transitionVisit(input: ScopedInput & { body: ManualGuestTransitionBody }) {
    const body = ManualGuestTransitionBodySchema.parse(input.body);
    const { tenantId, allowedCameraIds, actorId, actorRole } = await this.visitScope(input, 'operations.ledger_visits.write');
    const result = await this.sendVisit(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.visitsTransition,
      { tenantId, allowedCameraIds, body: { ...body, actorId, actorRole } });
    const parsed = ManualGuestMutationResultSchema.safeParse(result);
    const target = { arrive: 'arrived', admit: 'admitted', deny: 'denied', depart: 'departed', bind_camera:'expected' } as const;
    if (!parsed.success || parsed.data.id !== body.visitId || parsed.data.version !== body.expectedVersion + 1 ||
        parsed.data.state !== target[body.action]) throw new ServiceUnavailableException('MANUAL_VISITS_UNAVAILABLE');
    return parsed.data;
  }

  async listEvents(
    input: ScopedInput & {
      query: OperationsLedgerListEventsQuery;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.ledger.read',
    );
    return this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.events, {
      tenantId,
      ...input.query,
      allowedCameraIds,
    });
  }

  async listAlertTriage(input: ScopedInput & { query: OperationsLedgerAlertTriageQuery }) {
    const { tenantId, allowedCameraIds } = await this.scope(input, 'operations.ledger.read', true);
    try {
      return await firstValueFrom(this.analyticsClient.send<unknown>(
        { cmd: 'operations.ledger.alert-triage.list.v1' },
        parseApiGatewayCommandPayload(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.alertTriageList, withInternalToken({
          tenantId, incidentId: input.query.incidentId, limit: input.query.limit,
          permissionId: 'operations.ledger.read', allowedCameraIds,
        })),
      ));
    } catch (error) {
      this.throwOwnerError(error);
    }
  }

  async listExceptions(
    input: ScopedInput & {
      query: OperationsLedgerListEventsQuery;
    },
  ) {
    return this.listEvents(input);
  }

  async getException(
    input: ScopedInput & {
      exceptionId: string;
    },
  ) {
    const read = async () => {
      const { tenantId, allowedCameraIds } = await this.scope(input, 'operations.ledger.read');
      return this.send('operations.ledger.exceptions.get', { tenantId, exceptionId: input.exceptionId, allowedCameraIds });
    };
    const original = await read();
    const record = z.record(z.unknown()).safeParse(original);
    if (!record.success) return original;
    const { taskLabels: _untrustedLabels, ...raw } = record.data;
    const eventSchema = z.object({ id: z.string(), tenantId: z.string(), cameraId: z.string(), registryId: z.string().optional(), version: z.number().int().nonnegative().safe(), task: z.object({ assigneeId: z.string().optional(), backupId: z.string().optional() }).passthrough().optional() }).passthrough();
    const parsed = eventSchema.safeParse(raw);
    if (!parsed.success || parsed.data.id !== input.exceptionId || parsed.data.tenantId !== input.tenantId || !this.iam) return raw;
    const event = parsed.data, ids = [...new Set([event.task?.assigneeId, event.task?.backupId].filter((id): id is string => !!id))];
    if (!ids.length || ids.length > 2) return raw;
    let labels: unknown; try { labels = await this.iam.readStaffLabels(event.tenantId, ids); } catch { return raw; }
    const result = StaffLabelReadResultSchema.safeParse(labels);
    if (!result.success || !result.data.available || result.data.items.length !== ids.length || new Set(result.data.items.map(item => item.id)).size !== ids.length || result.data.items.some(item => !ids.includes(item.id))) return raw;
    const fresh = eventSchema.safeParse(await read());
    if (!fresh.success || fresh.data.id !== event.id || fresh.data.tenantId !== event.tenantId || fresh.data.version !== event.version || (fresh.data.registryId ?? fresh.data.cameraId) !== (event.registryId ?? event.cameraId) || fresh.data.task?.assigneeId !== event.task?.assigneeId || fresh.data.task?.backupId !== event.task?.backupId) throw new ForbiddenException('Task labels are unavailable.');
    const { taskLabels: _freshUntrustedLabels, ...freshEvent } = fresh.data;
    return { ...freshEvent, taskLabels: result.data.items };

  }

  async reviewEvent(
    input: ScopedInput & {
      eventId: string;
      body: OperationsLedgerReviewBody;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.events.review',
      true,
    );
    return this.send(
      API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.eventsReview,
      {
        tenantId,
        eventId: input.eventId,
        allowedCameraIds,
        body: {
          ...input.body,
          ...this.actor(input.user),
        },
        sourceIp: input.sourceIp,
      },
    );
  }

  async decideException(
    input: ScopedInput & {
      exceptionId: string;
      body: OperationsLedgerDecisionBody;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.events.review',
      true,
    );
    return this.send(
      API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.exceptionsDecision,
      {
        tenantId,
        exceptionId: input.exceptionId,
        allowedCameraIds,
        body: {
          ...input.body,
          ...this.actor(input.user),
        },
        sourceIp: input.sourceIp,
      },
    );
  }

  async reviewEventV2(input: ScopedInput & { eventId: string; body: OperationsLedgerReviewV2Body }) {
    const { tenantId, allowedCameraIds } = await this.scope(input, 'operations.events.review', true);
    return this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.eventsReviewV2, {
      tenantId, eventId: input.eventId, allowedCameraIds, sourceIp: input.sourceIp,
      body: { ...input.body, ...this.actor(input.user) },
    });
  }

  async decideExceptionV2(input: ScopedInput & { exceptionId: string; body: OperationsLedgerDecisionV2Body }) {
    const { tenantId, allowedCameraIds } = await this.scope(input, 'operations.events.review', true);
    return this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.exceptionsDecisionV2, {
      tenantId, exceptionId: input.exceptionId, allowedCameraIds, sourceIp: input.sourceIp,
      body: { ...input.body, ...this.actor(input.user) },
    });
  }

  async roleQueue(input: ScopedInput & { workflowId?: string }) {
    const reviewScope = await this.scope(input, 'operations.events.review', true);
    const readScope = await this.scope(input, 'operations.ledger.read', true);
    const tenantId = reviewScope.tenantId;
    if (!Array.isArray(reviewScope.allowedCameraIds) || !Array.isArray(readScope.allowedCameraIds))
      throw new ForbiddenException('Task authorization is unavailable.');
    const readable = new Set(readScope.allowedCameraIds);
    const allowedCameraIds = reviewScope.allowedCameraIds.filter(cameraId => readable.has(cameraId));
    this.actor(input.user);
    if (!this.iam || !Array.isArray(allowedCameraIds)) throw new ForbiddenException('Task authorization is unavailable.');
    const result = await this.send('operations.ledger.task-policy.read.v1', { tenantId, ...(input.workflowId ? { allowedCameraIds } : {}), body: { ...this.actor(input.user), ...(input.workflowId ? { workflowId: input.workflowId, scopedQueue: true } : {}) } }) as { policy?: OperationsLedgerTaskPolicyBody['policy'] | null };
    const roleId = result?.policy?.escalationRoleId;
    if (!roleId) return { available: false, items: [], hasMore: false };
    const roleCameras: string[] = [];
    for (let offset = 0; offset < allowedCameraIds.length; offset += 20) {
      const checks = await Promise.all(allowedCameraIds.slice(offset, offset + 20).map(async cameraId => {
        const matches = await Promise.all(getPrincipalIds(input.user).map(principalId => this.iam!.resolveTaskRoles(tenantId,
          { mode: 'membership', roleIds: [roleId], principalId, cameraId, sourceIp: input.sourceIp })));
        return matches.some(match => match.matchedRoleIds?.includes(roleId)) ? cameraId : null;
      }));
      roleCameras.push(...checks.filter((cameraId): cameraId is string => cameraId !== null));
    }
    if (!roleCameras.length) return { available: true, items: [], hasMore: false };
    const page = await this.send('operations.ledger.role-queue.list.v1', { tenantId, roleId, ...(input.workflowId ? { workflowId: input.workflowId } : {}), allowedCameraIds: roleCameras }) as { items: unknown[]; hasMore: boolean };
    if (input.workflowId) {
      const freshReview = await this.scope(input, 'operations.events.review', true);
      const freshRead = await this.scope(input, 'operations.ledger.read', true);
      if (!Array.isArray(freshReview.allowedCameraIds) || !Array.isArray(freshRead.allowedCameraIds)) throw new ForbiddenException('Task authorization is unavailable.');
      const freshReadable = new Set(freshRead.allowedCameraIds);
      const freshCameras = freshReview.allowedCameraIds.filter(id => freshReadable.has(id));
      if (JSON.stringify([...freshCameras].sort()) !== JSON.stringify([...allowedCameraIds].sort())) throw new ForbiddenException('Task authorization is unavailable.');
      const fresh = await this.send('operations.ledger.task-policy.read.v1', { tenantId, allowedCameraIds: freshCameras,
        body: { ...this.actor(input.user), workflowId: input.workflowId, scopedQueue: true } }) as { policy?: OperationsLedgerTaskPolicyBody['policy'] | null };
      if (fresh?.policy?.revision !== result?.policy?.revision || fresh?.policy?.escalationRoleId !== roleId) throw new ForbiddenException('Task authorization is unavailable.');
    }
    return { available: true, ...page };
  }

  async acknowledgeRoleQueue(input: ScopedInput & { eventId: string; escalationId: string; body: { commandId: string; expectedVersion: number } }) {
    const scope = await this.taskRoles(input, input.eventId);
    if (!scope || scope.unavailable || !scope.roles.includes(scope.policy.escalationRoleId)) throw new ForbiddenException('Current escalation role is required.');
    return this.send('operations.ledger.role-queue.ack.v1', { tenantId: scope.tenantId, eventId: input.eventId,
      escalationId: input.escalationId, allowedCameraIds: scope.allowedCameraIds,
      body: { ...input.body, actorId: scope.actor.actorId, roleId: scope.policy.escalationRoleId } });
  }

  /** Existing committed task only; this route never assigns or creates an event. */
  async incidentTaskContext(input:ScopedInput&{body:OperationsLedgerIncidentTaskContextBody}){
    const body=OperationsLedgerIncidentTaskContextBodySchema.parse(input.body),actor=this.actor(input.user),tenantId=this.requireTenant(input.tenantId);
    const scope=async()=>{
      const [alerts,ledger,review]=await Promise.all([this.scope(input,'alerts.alerts.read',true),this.scope(input,'operations.ledger.read',true),this.scope(input,'operations.events.review',true)]);
      if(alerts.tenantId!==ledger.tenantId||ledger.tenantId!==review.tenantId||!Array.isArray(alerts.allowedCameraIds)||!Array.isArray(ledger.allowedCameraIds)||!Array.isArray(review.allowedCameraIds))throw new ForbiddenException('Task authorization is unavailable.');
      const readable=new Set(ledger.allowedCameraIds),reviewable=new Set(review.allowedCameraIds);
      return [...new Set(alerts.allowedCameraIds.filter(id=>readable.has(id)&&reviewable.has(id)))].sort();
    };
    const allowed=await scope();if(!allowed.length||allowed.length>500)return {available:false as const};
    const result=OperationsLedgerIncidentTaskContextResultSchema.safeParse(await this.send('operations.ledger.incidents.task-context.v1',{
      tenantId,allowedCameraIds:allowed,body:{...body,actorId:actor.actorId,actorRole:actor.actorRole}}));
    if(!result.success)throw new ServiceUnavailableException('Task context is unavailable.');
    const fresh=await scope();if(JSON.stringify(fresh)!==JSON.stringify(allowed))throw new ForbiddenException('Task authorization is unavailable.');
    if(!result.data.available)return result.data;
    const event=await this.send('operations.ledger.exceptions.get',{tenantId,exceptionId:result.data.eventId,allowedCameraIds:allowed}) as {cameraId?:unknown;registryId?:unknown}|null;
    const cameraId=event?.registryId===undefined?event?.cameraId:event.registryId;
    if(!event||typeof cameraId!=='string'||!cameraId.trim()||cameraId!==cameraId.trim()||!allowed.includes(cameraId))return {available:false as const};
    const after=await scope();if(JSON.stringify(after)!==JSON.stringify(allowed))throw new ForbiddenException('Task authorization is unavailable.');
    return result.data;
  }

  async incidentTaskStatusV2(input:ScopedInput&{body:OperationsLedgerIncidentTaskContextBody}){
    const body=IncidentTaskStatusV2BodySchema.parse(input.body),first=await this.incidentTaskContext({...input,body});
    if(!first.available)return {available:false as const};
    const roles=await this.taskRoles(input,first.eventId);
    if(!roles||roles.unavailable||typeof roles.eventVersion!=='number'||!Number.isSafeInteger(roles.eventVersion)||roles.eventVersion<1||!roles.workflowId)return {available:false as const};
    const ownerInput={tenantId:roles.tenantId,allowedCameraIds:roles.allowedCameraIds,body:{...body,actorId:roles.actor.actorId,roles:[...roles.roles].sort(),
      expectedEventId:first.eventId,expectedRegistryId:roles.cameraId,expectedWorkflowId:roles.workflowId,expectedPolicyRevision:roles.policy.revision,expectedEventVersion:roles.eventVersion}};
    const read=async()=>IncidentTaskStatusV2ResultSchema.parse(await this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.incidentTaskStatusV2,ownerInput));
    const value=await read();if(!value.available)return value;
    if(value.tenantId!==roles.tenantId||value.eventId!==first.eventId||value.registryId!==roles.cameraId||
      value.task.eventVersion!==roles.eventVersion||value.task.workflowId!==roles.workflowId||value.expectedPolicyRevision!==roles.policy.revision)return {available:false as const};
    const fresh=await this.taskRoles(input,first.eventId),link=await this.incidentTaskContext({...input,body});
    if(!fresh||fresh.unavailable||!link.available||link.eventId!==first.eventId||fresh.cameraId!==roles.cameraId||fresh.eventVersion!==roles.eventVersion||
      fresh.workflowId!==roles.workflowId||fresh.policy.revision!==roles.policy.revision||JSON.stringify([...fresh.roles].sort())!==JSON.stringify([...roles.roles].sort())||
      JSON.stringify([...fresh.allowedCameraIds].sort())!==JSON.stringify([...roles.allowedCameraIds].sort()))return {available:false as const};
    const after=await read(),finalRoles=await this.taskRoles(input,first.eventId),finalLink=await this.incidentTaskContext({...input,body});
    if(!finalRoles||finalRoles.unavailable||!finalLink.available||finalLink.eventId!==first.eventId||finalRoles.cameraId!==roles.cameraId||finalRoles.eventVersion!==roles.eventVersion||
      finalRoles.workflowId!==roles.workflowId||finalRoles.policy.revision!==roles.policy.revision||JSON.stringify([...finalRoles.roles].sort())!==JSON.stringify([...roles.roles].sort())||
      JSON.stringify([...finalRoles.allowedCameraIds].sort())!==JSON.stringify([...roles.allowedCameraIds].sort()))return {available:false as const};
    return JSON.stringify(after)===JSON.stringify(value)?value:{available:false as const};
  }

  async taskAction(input: ScopedInput & { eventId: string; body: OperationsLedgerTaskActionBody }) {
    const scope = await this.taskRoles(input, input.eventId, input.body.action === 'assign' ? input.body.workflowId : undefined);
    if (!scope) return null;
    if (scope.unavailable) throw new ForbiddenException('Task policy is unavailable.');
    const role = scope.roles.find(value => scope.policy.transitionRoles[input.body.action]?.includes(value));
    if (!role) throw new ForbiddenException('Current task role is required.');
    if (input.body.action === 'assign') {
      if (!Number.isSafeInteger(scope.eventVersion) || !input.body.assigneeId) throw new ForbiddenException('Task authorization is unavailable.');
      const fresh = await this.taskRoles(input, input.eventId, input.body.workflowId);
      if (!fresh || fresh.unavailable || fresh.cameraId !== scope.cameraId || fresh.eventVersion !== scope.eventVersion || fresh.policy.revision !== scope.policy.revision || fresh.workflowId !== scope.workflowId || !fresh.roles.includes(role) || !fresh.policy.transitionRoles.assign?.includes(role)) throw new ForbiddenException('Task authorization is unavailable.');
    }
    return this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.tasksAction, {
      tenantId: scope.tenantId, eventId: input.eventId, allowedCameraIds: scope.allowedCameraIds,
      body: { ...input.body, ...scope.actor, actorRole: role },
    });
  }

  async taskCapabilities(input: ScopedInput & { eventId: string; workflowId?: string }): Promise<{ available: boolean; policyRevision?: string; workflowId?: string; actions: Array<{ action: string; evidenceRefs: Record<string, string> }> } | null> {
    const scope = await this.taskRoles(input, input.eventId, input.workflowId);
    if (!scope) return null;
    if (scope.unavailable) return { available: false, actions: [] };
    if (!scope.roles.length) return { available: true, policyRevision: scope.policy.revision, ...(scope.workflowId ? { workflowId: scope.workflowId } : {}), actions: [] };
    const responses = await Promise.all(scope.roles.map(role => this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.tasksCapabilities, {
      tenantId: scope.tenantId, eventId: input.eventId, allowedCameraIds: scope.allowedCameraIds, sourceIp: input.sourceIp,
      body: { ...scope.actor, actorRole: role, ...(input.workflowId ? { workflowId: input.workflowId } : {}) },
    }) as Promise<{ available: boolean; policyRevision?: string; workflowId?: string; actions: Array<{ action: string; evidenceRefs: Record<string, string> }> } | null>));
    if (responses.some(value => !value?.available || value.policyRevision !== scope.policy.revision || value.workflowId !== scope.workflowId)) return { available: false, actions: [] };
    const actions = new Map<string, { action: string; evidenceRefs: Record<string, string> }>();
    for (const response of responses) for (const item of response!.actions) actions.set(item.action, item);
    return { available: true, policyRevision: scope.policy.revision, ...(scope.workflowId ? { workflowId: scope.workflowId } : {}), actions: [...actions.values()] };
  }

  private async taskRoles(input: ScopedInput, eventId: string, proposedWorkflowId?: string) {
    const reviewScope = await this.scope(input, 'operations.events.review', true);
    const readScope = await this.scope(input, 'operations.ledger.read', true);
    const tenantId = reviewScope.tenantId;
    if (!Array.isArray(reviewScope.allowedCameraIds) || !Array.isArray(readScope.allowedCameraIds))
      throw new ForbiddenException('Task authorization is unavailable.');
    const readable = new Set(readScope.allowedCameraIds);
    const allowedCameraIds = reviewScope.allowedCameraIds.filter(cameraId => readable.has(cameraId));
    const actor = this.actor(input.user);
    if (!this.iam || !Array.isArray(allowedCameraIds)) throw new ForbiddenException('Task authorization is unavailable.');
    const event = await this.send('operations.ledger.exceptions.get',
      { tenantId, exceptionId: eventId, allowedCameraIds }) as { cameraId?: unknown; registryId?: unknown; version?: unknown; task?: { workflowId?: unknown; state?: unknown } } | null;
    const cameraId = event?.registryId === undefined ? event?.cameraId : event.registryId;
    if (!event || typeof cameraId !== 'string' || !cameraId.trim() || cameraId !== cameraId.trim() || !allowedCameraIds.includes(cameraId)) return null;
    const frozen = typeof event.task?.workflowId === 'string' ? event.task.workflowId : undefined;
    if (event.task?.state && proposedWorkflowId !== undefined && proposedWorkflowId !== frozen) throw new ForbiddenException('Task authorization is unavailable.');
    const workflowId = event.task?.state ? frozen : proposedWorkflowId;
    const result = await this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.taskPolicyRead, { tenantId, allowedCameraIds, body: { ...actor, eventId, ...(workflowId ? { workflowId } : {}) } }) as { policy?: OperationsLedgerTaskPolicyBody['policy'] | null };
    const policy = result?.policy;
    if (!policy) return { unavailable: true as const };
    const roleIds = [...new Set([policy.escalationRoleId, ...Object.values(policy.transitionRoles).flat()])];
    if (!roleIds.length || roleIds.length > 16) throw new ForbiddenException('Task policy authorization is unavailable.');
    const matches = await Promise.all(getPrincipalIds(input.user).map(principalId => this.iam!.resolveTaskRoles(tenantId,
      { mode: 'membership', roleIds, principalId, cameraId, sourceIp: input.sourceIp })));
    const roles = [...new Set(matches.flatMap(value => value.matchedRoleIds ?? []))].filter(id => roleIds.includes(id));
    return { unavailable: false as const, tenantId, allowedCameraIds, actor, policy, roles, workflowId, cameraId, eventVersion: event.version };
  }

  private async eligibleTaskAssignee(scope: { tenantId: string; cameraId: string; policy: OperationsLedgerTaskPolicyBody['policy'] }, principalId: string) {
    if (!this.iam || !this.permissionsResolver || !principalId || principalId.trim() !== principalId || principalId.length > 200) return false;
    try {
      const roles = scope.policy.transitionRoles, roleIds = [...new Set([...(roles.accept ?? []), ...(roles.attend ?? []), ...(roles.resolve ?? [])])];
      if (!roleIds.length || roleIds.length > 16) return false;
      const [enabledRaw, matched, permissions] = await Promise.all([
        this.iam.readStaffEnabled(scope.tenantId, [principalId]),
        this.iam.resolveTaskRoles(scope.tenantId, { mode: 'membership', roleIds, principalId, cameraId: scope.cameraId }),
        this.permissionsResolver.resolvePermissions(scope.tenantId, 'user', principalId, { cameraId: scope.cameraId }),
      ]);
      const enabled = StaffEnabledReadResultSchema.safeParse(enabledRaw);
      return enabled.success && enabled.data.available && enabled.data.items.length === 1 && enabled.data.items[0].id === principalId && enabled.data.items[0].enabled &&
        permissions.includes('operations.ledger.read') && permissions.includes('operations.events.review') &&
        [roles.accept, roles.attend, roles.resolve].every(actionRoles => Array.isArray(actionRoles) && actionRoles.some(role => matched.matchedRoleIds?.includes(role)));
    } catch { return false; }
  }

  async taskAssignees(input: ScopedInput & { eventId: string; query?: string; workflowId?: string }) {
    const query = z.string().trim().max(100).optional().parse(input.query);
    const scope = await this.taskRoles(input, input.eventId, input.workflowId);
    if (!scope || scope.unavailable || typeof scope.eventVersion !== 'number' || !Number.isSafeInteger(scope.eventVersion) || scope.eventVersion < 0 || !scope.roles.some(role => scope.policy.transitionRoles.assign?.includes(role)) || !this.iam) throw new ForbiddenException('Task authorization is unavailable.');
    const capability = await this.taskCapabilities(input);
    if (!capability?.available || capability.policyRevision !== scope.policy.revision || capability.workflowId !== scope.workflowId || !capability.actions.some(item => item.action === 'assign')) throw new ForbiddenException('Task authorization is unavailable.');
    const directory = z.object({ data: z.array(z.object({ id: z.string().trim().min(1).max(200), sub: z.string().trim().min(1).max(200), enabled: z.boolean(), username: z.string().optional(), firstName: z.string().optional(), lastName: z.string().optional() }).passthrough()).max(50), degraded: z.boolean().optional() }).passthrough().safeParse(await this.iam.listUserPrincipals(scope.tenantId, query, 50));
    if (!directory.success || directory.data.degraded) throw new ServiceUnavailableException('Task assignee choices are unavailable.');
    if (new Set(directory.data.data.map(user => user.id)).size !== directory.data.data.length) throw new ServiceUnavailableException('Task assignee choices are unavailable.');
    const candidates = directory.data.data.filter(user => user.enabled && user.id === user.sub).map(user => ({ id: user.id, label: [user.firstName, user.lastName].filter(Boolean).join(' ').trim() || user.username?.trim() || '' })).filter(user => user.label && user.label.length <= 200 && user.label !== user.id);
    const checks = await Promise.all(candidates.map(async user => await this.eligibleTaskAssignee(scope, user.id) ? user : null));
    const fresh = await this.taskRoles(input, input.eventId, input.workflowId);
    if (!fresh || fresh.unavailable || fresh.cameraId !== scope.cameraId || fresh.eventVersion !== scope.eventVersion || fresh.policy.revision !== scope.policy.revision || fresh.workflowId !== scope.workflowId || !fresh.roles.some(role => fresh.policy.transitionRoles.assign?.includes(role))) throw new ForbiddenException('Task authorization is unavailable.');
    const freshCapability = await this.taskCapabilities(input);
    if (!freshCapability?.available || freshCapability.policyRevision !== scope.policy.revision || freshCapability.workflowId !== scope.workflowId || !freshCapability.actions.some(item => item.action === 'assign')) throw new ForbiddenException('Task authorization is unavailable.');
    return { items: checks.filter((value): value is { id: string; label: string } => value !== null), limited: directory.data.data.length === 50 };
  }

  private async taskPolicyActor(input: ScopedInput) {
    const tenantId = this.requireTenant(input.tenantId), actor = this.actor(input.user);
    if (!this.permissionsResolver) throw new ForbiddenException('Tenant policy authorization is unavailable.');
    const principalIds = getPrincipalIds(input.user);
    const permissions = await Promise.all(principalIds.map(id => this.permissionsResolver!.resolvePermissions(
      tenantId, input.user?.principalType ?? 'user', id, input.sourceIp ? { sourceIp: input.sourceIp } : undefined, input.user?.jti)));
    if (!permissions.some(value => expandPermissionAliases(value).has('operations.rules.write')))
      throw new ForbiddenException('Tenant-wide policy permission is required.');
    return { tenantId, actor };
  }

  async guestIdentityPolicyRead(input: ScopedInput) {
    const { tenantId } = await this.taskPolicyActor(input);
    const result = GuestIdentityPolicyResultV2Schema.parse(await this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.guestIdentityPolicyRead, { tenantId }));
    await this.taskPolicyActor(input);
    return result;
  }

  async guestIdentityPolicyWrite(input: ScopedInput & { body: z.infer<typeof GuestIdentityPolicyWriteV2Schema> }) {
    const body = GuestIdentityPolicyWriteV2Schema.parse(input.body);
    const { tenantId, actor } = await this.taskPolicyActor(input);
    await this.taskPolicyActor(input);
    const result = GuestIdentityPolicyResultV2Schema.parse(await this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.guestIdentityPolicyWrite,
      { tenantId, body: { ...body, actorId: actor.actorId, actorRole: actor.actorRole } }));
    if (result.revision !== body.expectedRevision + 1) throw new ServiceUnavailableException('Guest identity policy is unavailable.');
    return result;
  }

  async taskPolicyList(input: ScopedInput & { body: { cursor?: string; limit?: number } }) {
    const { tenantId, actor } = await this.taskPolicyActor(input);
    const scope = await this.scope(input, 'operations.rules.write', true);
    const cameraIds = scope.allowedCameraIds; if (!Array.isArray(cameraIds)) throw new ForbiddenException('Task policy is unavailable.');
    const response = await this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.taskPolicyList, { tenantId, allowedCameraIds: cameraIds, body: { ...actor, ...input.body } });
    const parsed = z.object({ defaultAvailable: z.boolean(), items: z.array(z.object({ workflowId: z.string().trim().min(1).max(200), name: z.string().trim().min(1).max(100), revision: z.string().trim().min(1).max(200), cameraIds: z.array(z.string().trim().min(1).max(200)).min(1).max(64) }).strict()).max(10), nextCursor: z.string().min(1).max(1024).nullable() }).strict().safeParse(response);
    if (!parsed.success || parsed.data.items.some(item => item.cameraIds.some(id => !cameraIds.includes(id))) || new Set(parsed.data.items.map(item => item.workflowId)).size !== parsed.data.items.length) throw new ServiceUnavailableException('Task policy is unavailable.');
    const fresh = await this.scope(input, 'operations.rules.write', true);
    if (!Array.isArray(fresh.allowedCameraIds) || JSON.stringify([...fresh.allowedCameraIds].sort()) !== JSON.stringify([...cameraIds].sort())) throw new ForbiddenException('Task policy is unavailable.');
    return parsed.data;
  }

  async taskPolicyRead(input: ScopedInput & { workflowId?: string }) {
    const { tenantId, actor } = await this.taskPolicyActor(input);
    if (input.workflowId !== undefined && (!input.workflowId.trim() || input.workflowId.length > 200)) throw new ForbiddenException('Task policy is unavailable.');
    const cameraScope = input.workflowId ? await this.scope(input, 'operations.rules.write', true) : undefined;
    if (input.workflowId && !Array.isArray(cameraScope?.allowedCameraIds)) throw new ForbiddenException('Task policy is unavailable.');
    return this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.taskPolicyRead, { tenantId, ...(cameraScope ? { allowedCameraIds: cameraScope.allowedCameraIds } : {}), body: { ...actor, ...(input.workflowId ? { workflowId: input.workflowId } : {}) } });
  }

  async taskPolicyWrite(input: ScopedInput & { body: OperationsLedgerTaskPolicyBody }) {
    const { tenantId, actor } = await this.taskPolicyActor(input);
    if (!this.iam) throw new ForbiddenException('Tenant role verification is unavailable.');
    const required = [...new Set([input.body.policy.escalationRoleId, ...Object.values(input.body.policy.transitionRoles).flat()])];
    if (!required.length || required.length > 16) throw new ForbiddenException('Task policy requires active tenant roles.');
    const response = await this.iam.resolveTaskRoles(tenantId, { mode: 'active', roleIds: required });
    const roles = new Set(response.activeRoleIds);
    if (required.some(role => !roles.has(role))) throw new ForbiddenException('Task policy requires active tenant roles.');
    const cameraScope = input.body.workflowId ? await this.scope(input, 'operations.rules.write', true) : undefined;
    const cameraIds = cameraScope?.allowedCameraIds;
    if (input.body.workflowId && (!Array.isArray(cameraIds) || input.body.cameraIds?.some(id => !cameraIds.includes(id)))) throw new ForbiddenException('Task policy is unavailable.');
    const payload = { tenantId, ...(cameraScope ? { allowedCameraIds: cameraScope.allowedCameraIds } : {}), body: { ...input.body, ...actor } };
    if (input.body.ticketingClosure) {
      return this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.taskPolicyWriteV3, payload);
    }
    return this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.taskPolicyWrite, payload);
  }

  async listAreas(
    input: ScopedInput & {
      query: OperationsLedgerScopeQuery;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.ledger.read',
    );
    return this.send('operations.ledger.areas', {
      tenantId,
      siteId: input.query.siteId,
      allowedCameraIds,
    });
  }

  async upsertArea(
    input: ScopedInput & {
      body: OperationsLedgerAreaBody;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.context.write',
    );
    return this.send('operations.ledger.areas.upsert', {
      tenantId,
      allowedCameraIds,
      body: {
        ...input.body,
        ...this.actor(input.user),
      },
      sourceIp: input.sourceIp,
    });
  }

  async routingAreaCapability(input: ScopedInput, query: { siteId: string; cameraId: string }) {
    const { siteId, cameraId } = query;
    const { tenantId, allowedCameraIds } = await this.authorizeRoutingAreaCamera(input, siteId, cameraId);
    const result = OperationsLedgerRoutingAreaReadResultSchema.safeParse(await this.send('operations.ledger.areas', {
      tenantId, siteId, allowedCameraIds, ticketingRoutingCameraId: cameraId,
    }));
    const permitted = new Set(allowedCameraIds);
    if (!result.success || new Set(result.data.map(area => area.id)).size !== result.data.length ||
        result.data.some(area => area.tenantId !== tenantId || area.siteId !== siteId ||
          !area.ticketingRoutingV3.registryIds.includes(cameraId) ||
          area.ticketingRoutingV3.registryIds.some(id => !permitted.has(id)))) {
      throw new ServiceUnavailableException('Routing areas could not be verified');
    }
    return { siteId, cameraId, allowed: true as const, areas: result.data };
  }

  private async authorizeRoutingAreaCamera(input: ScopedInput, siteId: string, registryId: string) {
    const tenantId = this.requireTenant(input.tenantId);
    if (process.env.TICKETING_GROUP_ROUTING_ENABLED !== 'true' || tenantId !== process.env.TICKETING_STAFF_GROUPS_TENANT_ID)
      throw new ForbiddenException('Ticketing routing area creation is unavailable');
    const { user } = input;
    if (user?.principalType !== 'user' || user.authnMethod !== 'bearer' || user.tenantId !== tenantId || !user.roles.includes('admin'))
      throw new ForbiddenException('A tenant administrator is required');
    const actor = this.actor(user);
    const { allowedCameraIds } = await this.scope(input, 'operations.context.write', true);
    if (!allowedCameraIds?.includes(registryId)) throw new ForbiddenException('Routing area camera scope denied');

    this.topologyClient ??= createInternalTcpClient({ hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'], defaultHost: 'topology-service' });
    let cameraResponse: unknown;
    try {
      cameraResponse = await firstValueFrom(this.topologyClient.send<unknown>({ cmd: 'cameras.list' },
        withInternalToken({ tenantId, query: { cameraRef: registryId, limit: 2 } })).pipe(timeout(5000)));
    } catch {
      throw new ServiceUnavailableException('Routing area camera could not be verified');
    }
    const topology = currentRoutingCameraReply.safeParse(cameraResponse);
    const camera = topology.success ? topology.data.data[0] : undefined;
    if (!camera || camera.tenantId !== tenantId || camera.siteId !== siteId || camera.id !== registryId)
      throw new ForbiddenException('Routing area camera scope denied');

    return { tenantId, actor, allowedCameraIds };
  }

  async createRoutingArea(input: ScopedInput & { body: OperationsLedgerRoutingAreaCreateBody }) {
    const { id, siteId, name, registryId } = OperationsLedgerRoutingAreaCreateBodySchema.parse(input.body);
    const { tenantId, actor } = await this.authorizeRoutingAreaCamera(input, siteId, registryId);
    const result = OperationsLedgerRoutingAreaCreateResultSchema.safeParse(await this.send('operations.ledger.areas.upsert', {
      tenantId, allowedCameraIds: [registryId],
      body: { mode: 'ticketing-routing-create', id, siteId, name, cameraIds: [registryId], ...actor },
    }));
    if (!result.success || result.data.id !== id || result.data.siteId !== siteId || result.data.name !== name ||
        result.data.cameraIds[0] !== registryId) throw new ServiceUnavailableException('Routing area could not be verified');
    return result.data;
  }

  async listRules(
    input: ScopedInput & {
      query: OperationsLedgerScopeQuery;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.rules.read',
    );
    return this.send('operations.ledger.rules', {
      tenantId,
      siteId: input.query.siteId,
      areaId: input.query.areaId,
      allowedCameraIds,
    });
  }

  listRuleTemplates(tenantId: string) {
    return this.send('operations.ledger.rule_templates', {
      tenantId: this.requireTenant(tenantId),
    });
  }

  listRuleInstances(
    input: ScopedInput & {
      query: OperationsLedgerScopeQuery;
    },
  ) {
    return this.listRules(input);
  }

  async createRuleInstance(
    input: ScopedInput & {
      body: OperationsLedgerRuleInstanceBody;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.rules.write',
    );
    return this.send('operations.ledger.rule_instances.create', {
      tenantId,
      allowedCameraIds,
      body: {
        ...input.body,
        ...this.actor(input.user),
      },
      sourceIp: input.sourceIp,
    });
  }

  async updateRuleInstance(
    input: ScopedInput & {
      ruleId: string;
      body: OperationsLedgerRuleInstanceBody;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.rules.write',
    );
    return this.send('operations.ledger.rule_instances.update', {
      tenantId,
      ruleId: input.ruleId,
      allowedCameraIds,
      body: {
        ...input.body,
        ...this.actor(input.user),
      },
      sourceIp: input.sourceIp,
    });
  }

  async listContexts(
    input: ScopedInput & {
      query: OperationsLedgerScopeQuery;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.context.read',
    );
    return this.send('operations.ledger.contexts', {
      tenantId,
      siteId: input.query.siteId,
      areaId: input.query.areaId,
      allowedCameraIds,
    });
  }

  async createContext(
    input: ScopedInput & {
      body: OperationsLedgerContextBody;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.context.write',
    );
    return this.send('operations.ledger.contexts.create', {
      tenantId,
      allowedCameraIds,
      body: {
        ...input.body,
        ...this.actor(input.user),
      },
      sourceIp: input.sourceIp,
    });
  }

  async updateContext(
    input: ScopedInput & {
      contextId: string;
      body: OperationsLedgerContextBody;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.context.write',
    );
    return this.send('operations.ledger.contexts.update', {
      tenantId,
      contextId: input.contextId,
      allowedCameraIds,
      body: {
        ...input.body,
        ...this.actor(input.user),
      },
      sourceIp: input.sourceIp,
    });
  }

  async listCameraCapabilities(
    input: ScopedInput & {
      query: OperationsLedgerScopeQuery;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.camera_capability.read',
    );
    return this.send('operations.ledger.camera_capabilities', {
      tenantId,
      siteId: input.query.siteId,
      allowedCameraIds,
    });
  }

  async evidenceHealth(
    input: ScopedInput & {
      query: OperationsLedgerScopeQuery;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.ledger.read',
    );
    return this.send('operations.ledger.evidence_health', {
      tenantId,
      siteId: input.query.siteId,
      areaId: input.query.areaId,
      allowedCameraIds,
    });
  }

  async updateCameraCapability(
    input: ScopedInput & {
      cameraId: string;
      body: OperationsLedgerCameraCapabilityBody;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.camera_capability.write',
    );
    return this.send('operations.ledger.camera_capabilities.update', {
      tenantId,
      cameraId: input.cameraId,
      allowedCameraIds,
      body: {
        ...input.body,
        ...this.actor(input.user),
      },
      sourceIp: input.sourceIp,
    });
  }

  async listAreaCameraMappings(
    input: ScopedInput & {
      query: OperationsLedgerScopeQuery;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.context.read',
    );
    return this.send('operations.ledger.area_camera_mappings', {
      tenantId,
      siteId: input.query.siteId,
      areaId: input.query.areaId,
      allowedCameraIds,
    });
  }

  async reportData(
    input: ScopedInput & {
      query: OperationsLedgerReportDataQuery;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.reports.run',
      input.query.section === 'alerts_triage',
    );
    return this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.reportData, {
      tenantId,
      siteId: input.query.siteId,
      areaId: input.query.areaId,
      section: input.query.section,
      from: input.query.from,
      to: input.query.to,
      cursor: input.query.cursor,
      limit: input.query.limit,
      allowedCameraIds,
    });
  }

  async createReport(
    input: ScopedInput & {
      body: OperationsLedgerReportBody;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.reports.run',
      input.body.sections.includes('alerts_triage'),
    );
    return this.send('operations.ledger.reports.create', {
      tenantId,
      allowedCameraIds,
      body: {
        ...input.body,
        ...this.actor(input.user),
      },
      sourceIp: input.sourceIp,
    });
  }

  async getReport(
    input: ScopedInput & {
      reportId: string;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.reports.run',
    );
    return this.send('operations.ledger.reports.get', {
      tenantId,
      reportId: input.reportId,
      allowedCameraIds,
    });
  }

  /**
   * The preamble every route repeats: assert the tenant is present and the
   * module is enabled for it, then resolve the caller's camera scope.
   */
  private async scope(input: ScopedInput, permissionId: string, requireExplicitCameraIds = false) {
    const tenantId = this.requireTenant(input.tenantId);
    const allowedCameraIds = await this.resolveCameraScope({
      tenantId,
      permissionId,
      user: input.user,
      sourceIp: input.sourceIp,
      ...(requireExplicitCameraIds ? { requireExplicitCameraIds: true } : {}),
    });
    return { tenantId, allowedCameraIds };
  }

  /** Actor provenance stamped onto every mutating owner command. */
  private actor(user?: RequestUser) {
    const subject = user?.sub?.trim();
    if (!subject) throw new UnauthorizedException('A human subject is required for this action.');
    if (user?.principalType === 'client' || user?.principalType === 'device')
      throw new ForbiddenException('A human user is required for this action.');
    return {
      actorId: subject,
      actorRole: user?.roles?.[0] ?? 'unknown',
      requestId: user?.jti,
    };
  }

  private async send(cmd: InternalCommandName, payload: InternalMessage) {
    try {
      return await firstValueFrom(
        this.analyticsClient.send<unknown>(
          { cmd },
          parseApiGatewayCommandPayload(cmd, withInternalToken(payload)),
        ),
      );
    } catch (error) {
      this.throwOwnerError(error);
    }
  }

  private throwOwnerError(error: unknown): never {
    const code = extractRpcErrorCode(error);
    if (extractRpcStatusCode(error) === 409 && code) {
      throw new ConflictException({ statusCode: 409, code, message: extractRpcErrorMessage(error) ?? 'conflict' });
    }
    throwRpcHttpException(error, { badRequestMessagePattern: OWNER_VALIDATION_MESSAGE_PATTERN });
  }

  private requireTenant(tenantId: string) {
    const resolvedTenantId = tenantId?.trim();
    if (!resolvedTenantId) {
      throw new UnauthorizedException('tenantId is required');
    }
    if (
      !resolveTenantOperationsLedgerConfig(process.env, resolvedTenantId)
        .topLevelEnabled
    ) {
      throw new ForbiddenException(
        'Operations Ledger is disabled for this tenant.',
      );
    }
    return resolvedTenantId;
  }

  private resolveCameraScope(
    input: ScopedInput & {
      permissionId: string;
      requireExplicitCameraIds?: boolean;
    },
  ) {
    return this.objectAuth.resolveAllowedCameraIds(input);
  }
}
