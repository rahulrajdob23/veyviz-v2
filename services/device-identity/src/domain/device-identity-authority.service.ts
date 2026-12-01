import type {PoolClient} from 'pg';
import {GenericObservationDeviceFence} from './generic-observation-device-fence.service';
import { MeasurementWorkLifecycleAuthorityV2Schema } from '@veyviz/contracts/dist/measurement-work-lifecycle-v2';
import {AiWorkerAuthorityService} from './ai-worker-authority.service';
import {MeasurementWorkAdminChangeSchema,MeasurementWorkLifecycleAuthoritySchema,MeasurementWorkTransitionSchema,MeasurementWorkFenceSchema} from '@veyviz/contracts/dist/ai-measurement-work-v1';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Optional,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { AiClientDeliveryChangeSchema, AiClientDeliveryFamilySchema, AiClientDeliverySettingsSchema,
  TopologySyncBindingChangeSchema, type AiClientDeliveryFamily } from '@veyviz/contracts';
import { topologySyncVersion, topologySyncTransport, validateTopologySyncBinding } from './topology-sync-binding';
import { readAiTopologyScopes } from './ai-client-delivery';
import { CertificateAuthorityService } from './certificate-authority.service';
import {
  DeviceIdentityStore,
  type IdentitySubjectKind,
  type JsonRecord,
} from '../persistence/device-identity.store';
import { TopologyIdentityDependenciesClient } from './topology-identity-dependencies.client';
import { SignalingPublisherControlClient } from './signaling-publisher-control.client';
import { IntegrationSubscriptionsService } from './integration-subscriptions.service';
import { IamDeviceRuntimeClient } from './iam-device-runtime.client';
import { buildStreamTicketJwks } from './stream-ticket-jwks';

import {
  AI_ASSIGNMENT_VALIDATOR,
  type AiAssignmentValidator,
  parseAssignmentChange,
  prepareAssignment,
  assignmentVersion,
} from './service-client-ai-assignment';

type Mapping = { cameraId: string; agentId?: string; siteId?: string };
type RtspVariant = 'sd' | 'hd_hevc' | 'hd_ai' | 'hd_source';

const SERVICE_CLIENT_CAPABILITY_PERMISSIONS: Record<string, string> = {
  alerts_ingest: 'alerts.ingest.write',
  recordings_ingest: 'recordings.ingest.write',
  lpr_recognitions_ingest: 'lpr.recognitions.ingest',
  watchlist_sync: 'watchlist.sync.read',
  watchlist_recognitions_ingest: 'watchlist.recognitions.ingest',
  topology_sync: 'topology.sync.read',
  calibration_readiness: 'topology.calibration_readiness.write',
  ai_rule_measurements_ingest: 'topology.ai_rule_measurements.ingest',
  forensics_callbacks: 'forensics.callbacks.write',
  ai_jobs: 'ai.jobs.execute',
  self_cert_rotation: 'service_identity.cert_rotation.execute',
};

@Injectable()
export class DeviceIdentityAuthorityService {
  private readonly publisherControl = new SignalingPublisherControlClient();

  constructor(
    private readonly store: DeviceIdentityStore,
    private readonly ca: CertificateAuthorityService,
    private readonly topology: TopologyIdentityDependenciesClient,
    private readonly integrations: IntegrationSubscriptionsService,
    private readonly iam: IamDeviceRuntimeClient,
    @Optional()
    @Inject(AI_ASSIGNMENT_VALIDATOR)
    private readonly assignmentValidator?: AiAssignmentValidator,
    @Optional() private readonly measurementWorkAuthority?:AiWorkerAuthorityService,
    @Optional() private readonly observationFence?:GenericObservationDeviceFence,
  ) {}

  private runObservationMutation<T>(tenantId:string,clientId:string,operation:string,handler:(client?:PoolClient)=>Promise<T>){
    return this.observationFence ? this.observationFence.run(tenantId,clientId,operation,handler) : handler();
  }
  async deviceEnroll(tenantId: string, body: JsonRecord, actorId: string) {
    const deviceId = this.required(body.deviceId, 'deviceId');
    const mqttIdentityEnabled =
      typeof body.mqttIdentityEnabled === 'boolean' ? body.mqttIdentityEnabled : true;
    const mqttUsername = this.optional(body.mqttUsername) || deviceId;
    const status = this.optional(body.status) || 'active';
    if (mqttIdentityEnabled && mqttUsername !== deviceId) {
      throw new BadRequestException(
        'mqttUsername must match deviceId when MQTT mTLS identity is enabled',
      );
    }
    const current = await this.store.getDevice(tenantId, deviceId);
    const document = await this.store.upsertDeviceAndScheduleRuntimeProjection(
      tenantId,
      deviceId,
      {
        ...this.copyAllowed(body, [
          'status',
          'siteId',
          'cameraId',
          'fingerprint',
          'mqttCredentialVersion',
        ]),
        status,
        mqttIdentityEnabled,
        mqttUsername,
        agents: Array.isArray(current?.agents) ? current.agents : [],
        cameras: Array.isArray(current?.cameras) ? current.cameras : [],
        updatedBy: actorId,
      },
      'device_identity.device_enrolled.v1',
    );
    await this.iam.reconcile(tenantId, deviceId, status.toLowerCase() === 'active');
    return { data: document };
  }

  async deviceList(tenantId: string, limitRaw: unknown, offsetRaw?: unknown) {
    const parsed = Number(limitRaw ?? 200);
    const limit = Number.isFinite(parsed) ? Math.max(1, Math.min(500, Math.trunc(parsed))) : 200;
    const parsedOffset = Number(offsetRaw ?? 0);
    const offset = Number.isFinite(parsedOffset) ? Math.max(0, Math.trunc(parsedOffset)) : 0;
    const data = await this.store.listDevices(tenantId, limit, offset);
    return { data, page: { limit, offset, hasMore: data.length === limit } };
  }

  async deviceGet(tenantId: string, deviceId: string) {
    return { data: await this.store.getDevice(tenantId, deviceId) };
  }

  async deviceDelete(tenantId: string, deviceId: string, _actorId: string) {
    const device = await this.store.requireDevice(tenantId, deviceId);
    const paths = (await this.listRtspPublishPaths(tenantId, deviceId)).data.paths;
    const iamDeletion = await this.iam.delete(tenantId, deviceId);
    let deleted;
    try {
      deleted = await this.store.deleteDevice(tenantId, deviceId);
    } catch (error) {
      await this.iam
        .reconcile(tenantId, deviceId, String(device.status ?? 'active').toLowerCase() === 'active')
        .catch(() => undefined);
      throw error;
    }
    const teardown = await this.kickPublishersBestEffort(tenantId, deviceId, paths);
    return {
      data: {
        deviceId,
        ...deleted,
        deletedAgentBindings: 0,
        deletedCameraBindings: 0,
        deletedIamBindings: this.deletedIamBindings(iamDeletion),
        deletedIamRolePermissions: 0,
        deletedIamRoles: 0,
      },
      teardown,
    };
  }

  async mappingsGet(tenantId: string, deviceId: string) {
    const device = await this.store.requireDevice(tenantId, deviceId);
    return {
      data: {
        deviceId,
        agents: this.strings(device.agents),
        cameras: this.mappings(device.cameras),
      },
    };
  }

  async mappingsReplace(tenantId: string, deviceId: string, body: JsonRecord, actorId: string) {
    await this.store.requireDevice(tenantId, deviceId);
    const agents = this.strings(body.agents);
    const cameras = this.mappings(body.cameras);
    await this.topology.validateMappings(tenantId, agents, cameras);
    await this.assertNoCameraConflicts(tenantId, deviceId, cameras);
    await this.store.upsertDeviceAndScheduleRuntimeProjection(
      tenantId,
      deviceId,
      { agents, cameras, updatedBy: actorId },
      'device_identity.mappings_replaced.v1',
    );
    return this.mappingsGet(tenantId, deviceId);
  }

  async mappingsAddAgents(tenantId: string, deviceId: string, body: JsonRecord, actorId: string) {
    const current = await this.mappingsGet(tenantId, deviceId);
    return this.mappingsReplace(
      tenantId,
      deviceId,
      {
        agents: [...current.data.agents, ...this.strings(body.agentIds)],
        cameras: current.data.cameras,
      },
      actorId,
    );
  }

  async mappingsAddCameras(tenantId: string, deviceId: string, body: JsonRecord, actorId: string) {
    const current = await this.mappingsGet(tenantId, deviceId);
    return this.mappingsReplace(
      tenantId,
      deviceId,
      {
        agents: current.data.agents,
        cameras: [...current.data.cameras, ...this.mappings(body.cameras)],
      },
      actorId,
    );
  }

  async mappingsRemoveAgent(tenantId: string, deviceId: string, agentId: string, actorId: string) {
    const current = await this.mappingsGet(tenantId, deviceId);
    return this.mappingsReplace(
      tenantId,
      deviceId,
      {
        agents: current.data.agents.filter((value) => value !== agentId),
        cameras: current.data.cameras.filter((value) => value.agentId !== agentId),
      },
      actorId,
    );
  }

  async mappingsRemoveCamera(
    tenantId: string,
    deviceId: string,
    cameraId: string,
    actorId: string,
  ) {
    const current = await this.mappingsGet(tenantId, deviceId);
    return this.mappingsReplace(
      tenantId,
      deviceId,
      {
        agents: current.data.agents,
        cameras: current.data.cameras.filter((value) => value.cameraId !== cameraId),
      },
      actorId,
    );
  }

  async mappingsResolve(tenantId: string, agentId?: string, cameraId?: string) {
    const devices = await this.listAllDevices(tenantId);
    const matches = devices.filter((device) => {
      const agents = this.strings(device.agents);
      const cameras = this.mappings(device.cameras);
      return (
        (!agentId || agents.includes(agentId) || cameras.some((row) => row.agentId === agentId)) &&
        (!cameraId || cameras.some((row) => row.cameraId === cameraId))
      );
    });
    return { data: matches.map((row) => ({ deviceId: row.deviceId, status: row.status })) };
  }

  async mappingConflicts(tenantId: string) {
    const devices = await this.listAllDevices(tenantId);
    const owners = new Map<string, string[]>();
    for (const device of devices) {
      for (const mapping of this.mappings(device.cameras)) {
        const key = `${mapping.agentId ?? ''}::${mapping.cameraId}`;
        owners.set(key, [...(owners.get(key) ?? []), String(device.deviceId)]);
      }
    }
    const data = [...owners.entries()]
      .filter(([, deviceIds]) => new Set(deviceIds).size > 1)
      .map(([key, deviceIds]) => {
        const [agentId, cameraId] = key.split('::');
        return { agentId: agentId || undefined, cameraId, deviceIds: [...new Set(deviceIds)] };
      });
    return { data };
  }

  async mappingViolations(tenantId: string) {
    const conflicts = await this.mappingConflicts(tenantId);
    return {
      data: conflicts.data.map((row) => ({
        reason: 'ambiguous_device_id',
        tenantId,
        ...row,
      })),
    };
  }

  async authorizeRtspPublish(tenantId: string, deviceId: string, body: JsonRecord) {
    this.assertDeviceSelfIdentity(
      deviceId,
      this.required(body.authenticatedDeviceId, 'authenticatedDeviceId'),
    );
    await this.requireActiveCertificate(tenantId, 'device', deviceId);
    const mappings = (await this.mappingsGet(tenantId, deviceId)).data.cameras;
    const requested = Array.isArray(body.streams) ? body.streams : [];
    if (!requested.length) throw new BadRequestException('streams is required');
    const streams = requested.map((value) => {
      const row = this.record(value);
      const agentId = this.required(row.agentId, 'agentId');
      const cameraId = this.required(row.cameraId, 'cameraId');
      const variant = this.variant(row.variant);
      const allowed = mappings.some(
        (mapping) => mapping.cameraId === cameraId && mapping.agentId === agentId,
      );
      if (!allowed) throw new ForbiddenException('device is not mapped to requested camera');
      return {
        tenantId,
        deviceId,
        siteId: mappings.find((mapping) => mapping.cameraId === cameraId)?.siteId,
        agentId,
        cameraId,
        variant,
        path: `tenants/${tenantId}/agents/${agentId}/${cameraId}/${variant}`,
      };
    });
    for (const stream of streams) this.requirePublishGrantPath(tenantId, deviceId, stream);
    return {
      data: await this.publisherControl.issueTickets({ tenantId, deviceId, streams }),
    };
  }

  async listRtspPublishPaths(tenantId: string, deviceId: string) {
    const mappings = (await this.mappingsGet(tenantId, deviceId)).data.cameras;
    const variants: RtspVariant[] = ['sd', 'hd_hevc', 'hd_ai', 'hd_source'];
    return {
      data: {
        deviceId,
        paths: mappings.flatMap((row) =>
          row.agentId
            ? variants.map(
                (variant) => `tenants/${tenantId}/agents/${row.agentId}/${row.cameraId}/${variant}`,
              )
            : [],
        ),
      },
    };
  }

  async issueDeviceBootstrapToken(tenantId: string, body: JsonRecord, actorId: string) {
    const deviceId = this.required(body.deviceId, 'deviceId');
    const device = await this.store.requireDevice(tenantId, deviceId);
    if (String(device.status ?? 'active').toLowerCase() !== 'active') {
      throw new BadRequestException('device is not active');
    }
    await this.assertNoActiveCertificate(tenantId, 'device', deviceId);
    const mappings = await this.mappingsGet(tenantId, deviceId);
    if (!mappings.data.agents.length && !mappings.data.cameras.length) {
      throw new BadRequestException('device has no camera or agent mappings');
    }
    if (mappings.data.cameras.some((row) => !row.agentId)) {
      throw new BadRequestException('camera mappings missing agentId');
    }
    await this.topology.validateMappings(tenantId, mappings.data.agents, mappings.data.cameras);
    await this.iam.reconcile(tenantId, deviceId, true);
    return this.issueBootstrapToken(tenantId, 'device', deviceId, body.ttlMinutes, actorId, {
      mappedCameras: mappings.data.cameras,
      mappedAgents: mappings.data.agents,
    });
  }

  async deviceCsr(tenantId: string, body: JsonRecord, actorId: string) {
    const deviceId = this.required(body.deviceId, 'deviceId');
    this.assertDeviceSelfIdentity(deviceId, actorId);
    await this.store.requireDevice(tenantId, deviceId);
    await this.assertNoActiveCertificate(tenantId, 'device', deviceId);
    return this.issueCertificate(tenantId, 'device', deviceId, body, actorId);
  }

  async bootstrapDeviceCertificate(body: JsonRecord, actorId: string) {
    return this.bootstrapCertificate('device', body, actorId);
  }

  async rotateDeviceCertificate(tenantId: string, body: JsonRecord, actorId: string) {
    const deviceId = this.required(body.deviceId, 'deviceId');
    this.assertDeviceSelfIdentity(deviceId, actorId);
    await this.store.requireDevice(tenantId, deviceId);
    const paths = (await this.listRtspPublishPaths(tenantId, deviceId)).data.paths;
    const result = await this.issueCertificate(tenantId, 'device', deviceId, body, actorId, true);
    await this.kickPublishersBestEffort(tenantId, deviceId, paths);
    return result;
  }

  deviceCertificates(tenantId: string, deviceId: string, includeRevoked: boolean) {
    return this.listCertificates(tenantId, 'device', deviceId, includeRevoked);
  }

  deviceActiveCertificate(tenantId: string, deviceId: string) {
    return this.activeCertificate(tenantId, 'device', deviceId);
  }

  async deviceRevokeActive(tenantId: string, deviceId: string, actorId: string) {
    const paths = (await this.listRtspPublishPaths(tenantId, deviceId)).data.paths;
    const result = await this.revokeActive(tenantId, 'device', deviceId, actorId);
    return {
      ...result,
      teardown: await this.kickPublishersBestEffort(tenantId, deviceId, paths),
    };
  }

  async deviceCa(tenantId: string) {
    return { data: await this.ca.bundle(tenantId, 'device') };
  }

  async serviceClientList(tenantId: string) {
    const rows = await this.store.listServiceClients(tenantId);
    return {
      data: await Promise.all(rows.map((row) => this.serviceClientResponse(tenantId, row))),
    };
  }

  async serviceClientGet(tenantId: string, clientId: string) {
    const row = await this.store.requireServiceClient(tenantId, clientId);
    return { data: await this.serviceClientResponse(tenantId, row) };
  }

  acquireTopologyWebhookDelivery(tenantId: string, clientId: string, body: JsonRecord) {
    if (body.domain !== undefined && body.domain !== 'topology' && body.domain !== 'watchlist')
      throw new BadRequestException('Invalid webhook delivery domain');
    return this.store.acquireTopologyWebhookDelivery(tenantId, clientId, this.required(body.updatedAt, 'updatedAt'), body.domain);
  }

  async acquireForensicsWebhookDelivery(tenantId: string, clientId: string, body: JsonRecord) {
    const { routeVersion, associationVersion, endpointVersion } = body;
    if (typeof routeVersion !== 'number' || !Number.isSafeInteger(routeVersion) || routeVersion < 1 ||
        typeof associationVersion !== 'number' || !Number.isSafeInteger(associationVersion) || associationVersion < 1 ||
        typeof endpointVersion !== 'string' || !Number.isFinite(Date.parse(endpointVersion)))
      throw new BadRequestException('Invalid Forensics webhook version fence');
    return { data: await this.store.acquireForensicsWebhookDelivery(tenantId, clientId, routeVersion, associationVersion, endpointVersion) };
  }

  releaseForensicsWebhookDelivery(tenantId: string, clientId: string, body: JsonRecord) {
    return this.store.releaseForensicsWebhookDelivery(tenantId, clientId, this.required(body.leaseId, 'leaseId'));
  }

  releaseTopologyWebhookDelivery(tenantId: string, clientId: string, body: JsonRecord) {
    if (body.domain !== undefined && body.domain !== 'topology' && body.domain !== 'watchlist')
      throw new BadRequestException('Invalid webhook delivery domain');
    return this.store.releaseTopologyWebhookDelivery(tenantId, clientId, this.required(body.leaseId, 'leaseId'), body.domain);
  }

  async serviceClientCreate(tenantId: string, body: JsonRecord, actorId: string) {
    if (Object.prototype.hasOwnProperty.call(body, 'topologySyncBinding'))
      throw new BadRequestException('register and onboard the client before enabling topology sync binding');
    if (Object.prototype.hasOwnProperty.call(body, 'measurementRuntimeSession'))
      throw new BadRequestException('Measurement runtime authority is owner managed');
    const clientId = this.required(body.clientId, 'clientId');
    const now = new Date().toISOString();
    const document = {
      tenantId,
      clientId,
      displayName: this.required(body.displayName, 'displayName'),
      ...this.copyAllowed(body, ['description', 'vendor', 'owner', 'contactEmail', 'environment']),
      ...this.tailnetAddressPatch(body),
      requestedPurposes: this.strings(body.requestedPurposes),
      topologySyncAssociationVersion: 1,
      permissionModel: 'scoped_runtime_bundle_v2',
      adminStatus: this.optional(body.adminStatus) || 'active',
      createdBy: actorId,
      updatedBy: actorId,
      createdAt: now,
      updatedAt: now,
    };
    if (Object.prototype.hasOwnProperty.call(body, 'aiWorkerAssignment')) {
      await this.saveAiAssignment(
        tenantId,
        clientId,
        document,
        body.aiWorkerAssignment,
        actorId,
        true,
      );
    } else {
      await this.store.createServiceClient(tenantId, clientId, document);
    }
    return this.serviceClientGet(tenantId, clientId);
  }

  async serviceClientUpdate(tenantId: string, clientId: string, body: JsonRecord, actorId: string, trustedMeasurementWorkAuthority?:unknown) {
    if (Object.prototype.hasOwnProperty.call(body, 'measurementRuntimeSession'))
      throw new BadRequestException('Measurement runtime authority is owner managed');
    if(Object.prototype.hasOwnProperty.call(body,'measurementWorkAssignment')){
      if(Object.keys(body).some(key=>key!=='measurementWorkAssignment'))throw new BadRequestException('Save work and credential/profile changes separately');
      const parsed=MeasurementWorkAdminChangeSchema.safeParse(body.measurementWorkAssignment);
      const v2=MeasurementWorkLifecycleAuthorityV2Schema.safeParse(trustedMeasurementWorkAuthority),v1=MeasurementWorkLifecycleAuthoritySchema.safeParse(trustedMeasurementWorkAuthority);
      if(!parsed.success)throw new BadRequestException('Invalid measurement work change');
      const trusted=v2.success?v2.data:v1.success&&['grant','renew','takeover'].includes(parsed.data.action)?v1.data:undefined;
      if(!trusted||(v2.success&&v2.data.action!==parsed.data.action)||trusted.actorId!==actorId||actorId==='system'||actorId==='unknown'||trusted.reason!==parsed.data.reason)
        throw new ForbiddenException('Current human measurement work authority is required');
      await this.store.requireServiceClient(tenantId,clientId);
      const {reason:_reason,holder,sessionLease,...change}=parsed.data;
      if(!this.measurementWorkAuthority)throw new Error('Measurement work authority unavailable');
      const selectedHolder = sessionLease ? await this.measurementWorkAuthority.currentMeasurementHolder(tenantId,clientId,change.registryId,change.measurementBindingIds,sessionLease.expiresAt) : holder ? {...holder,publisherId:clientId} : undefined;
      const request=MeasurementWorkTransitionSchema.parse({...change,tenantId,...(selectedHolder?{holder:selectedHolder}:{})});
      if(!selectedHolder){
        const current=await this.store.getMeasurementWork(tenantId,request.registryId,request.assignmentId);
        const issued=MeasurementWorkFenceSchema.safeParse(current?.desired);
        if(!issued.success||issued.data.publisherId!==clientId)throw new ForbiddenException('Measurement work belongs to another registry client');
      }
      // A separate owner branch, outside any credential save transaction. Core reacquires resource locks and stores intent atomically.
      return this.measurementWorkAuthority.transitionMeasurementWork(request,trusted);
    }
    if (Object.prototype.hasOwnProperty.call(body, 'aiDelivery')) {
      if (Object.keys(body).some((key) => key !== 'aiDelivery'))
        throw new BadRequestException('Save AI delivery settings separately');
      const parsed = AiClientDeliveryChangeSchema.safeParse(body.aiDelivery);
      if (!parsed.success) throw new BadRequestException('Invalid AI delivery settings');
      await this.store.saveAiClientDelivery(tenantId, clientId, parsed.data, actorId);
      return this.serviceClientGet(tenantId, clientId);
    }
    const patch = {
      ...this.copyAllowed(body, [
        'displayName',
        'description',
        'vendor',
        'owner',
        'contactEmail',
        'environment',
        'adminStatus',
      ]),
      ...this.tailnetAddressPatch(body),
      ...(Array.isArray(body.requestedPurposes)
        ? { requestedPurposes: this.strings(body.requestedPurposes) }
        : {}),
      updatedBy: actorId,
    };
    if (Object.prototype.hasOwnProperty.call(body, 'topologySyncBinding')) {
      if (Object.prototype.hasOwnProperty.call(body, 'aiWorkerAssignment'))
        throw new BadRequestException('save topology sync binding and AI assignment separately');
      const change = TopologySyncBindingChangeSchema.safeParse(body.topologySyncBinding);
      if (!change.success) throw new BadRequestException('invalid topology sync binding change');
      const current = await this.store.requireServiceClient(tenantId, clientId);
      if (topologySyncVersion(current) !== change.data.expectedAssociationVersion)
        throw new ConflictException('topology sync binding changed; reload before saving');
      let binding: JsonRecord | null = null;
      const transport = change.data.action === 'enable' ? 'mqtt'
        : change.data.action === 'select-transport' ? change.data.transport : topologySyncTransport(current);
      if (change.data.action === 'enable') {
        const { action: _action, expectedAssociationVersion: _expected, ...selected } = change.data;
        if (current.aiDelivery !== undefined) {
          if (!this.strings(current.requestedPurposes).includes('topology_sync') ||
              !(await readAiTopologyScopes(tenantId, selected, this.store, this.topology)).length)
            throw new ForbiddenException('Current topology camera mapping required');
        } else await validateTopologySyncBinding(tenantId, clientId, { ...current, ...patch }, selected, this.store, this.topology, false);
        binding = selected;
      } else if (change.data.action === 'select-transport') {
        binding = current.topologySyncBinding as JsonRecord | null ?? null;
        if (transport === 'mqtt')
          await validateTopologySyncBinding(tenantId, clientId, { ...current, ...patch }, binding, this.store, this.topology, false);
      }
      await this.runObservationMutation(tenantId,clientId,'topology_sync_binding_changed',client=>this.store.saveTopologySyncBinding(tenantId, clientId, { ...patch, topologySyncTransport: transport },
        change.data.expectedAssociationVersion, binding,client));
    } else if (Object.prototype.hasOwnProperty.call(body, 'aiWorkerAssignment')) {
      await this.saveAiAssignment(
        tenantId,
        clientId,
        patch,
        body.aiWorkerAssignment,
        actorId,
        false,
      );
    } else {
      if ('adminStatus' in patch || 'requestedPurposes' in patch)
        await this.runObservationMutation(tenantId,clientId,'service_client_access_changed',client=>this.store.updateServiceClient(tenantId,clientId,patch,client));
      else await this.store.updateServiceClient(tenantId, clientId, patch);
    }
    return this.serviceClientGet(tenantId, clientId);
  }

  private async saveAiAssignment(
    tenantId: string,
    clientId: string,
    patch: JsonRecord,
    input: unknown,
    actorId: string,
    create: boolean,
  ) {
    const change = parseAssignmentChange(input);
    const current = create ? {} : await this.store.requireServiceClient(tenantId, clientId);
    if (assignmentVersion(current.aiWorkerAssignment) !== change.expectedAssociationVersion)
      throw new ConflictException('AI Connector assignment changed; reload before saving');
    const assignment = await prepareAssignment(
      tenantId,
      clientId,
      { ...current, ...patch },
      change,
      {
        getDevice: (tenant, device) => this.store.getDevice(tenant, device),
        getActiveCertificate: (tenant, kind, id) =>
          this.store.getActiveCertificate(tenant, kind, id),
        validateMappings: (tenant, agents, cameras) =>
          this.topology.validateMappings(tenant, agents, cameras),
        validator: this.assignmentValidator,
      },
    );
    const save=(client?:PoolClient)=>this.store.saveServiceClientAssignment(tenantId,clientId,patch,change.expectedAssociationVersion,assignment,actorId,create,client);
    if(create)await save();else await this.runObservationMutation(tenantId,clientId,'ai_assignment_changed',save);
  }

  async issueServiceClientBootstrapToken(tenantId: string, body: JsonRecord, actorId: string) {
    const clientId = this.required(body.clientId, 'clientId');
    const client = await this.store.requireServiceClient(tenantId, clientId);
    if (client.adminStatus === 'bootstrap_blocked') {
      throw new BadRequestException('bootstrap issuance is blocked for this service client');
    }
    if (!this.strings(client.requestedPurposes).length) {
      throw new BadRequestException('scoped service clients must select at least one capability');
    }
    await this.assertNoActiveCertificate(tenantId, 'service_client', clientId);
    const result = await this.issueBootstrapToken(
      tenantId,
      'service_client',
      clientId,
      body.ttlMinutes,
      actorId,
    );
    await this.store.updateServiceClient(tenantId, clientId, {
      lastBootstrapIssuedAt: new Date().toISOString(),
      updatedBy: actorId,
    });
    return result;
  }

  bootstrapServiceClientCertificate(body: JsonRecord, actorId: string) {
    return this.bootstrapCertificate('service_client', body, actorId);
  }

  async rotateServiceClientCertificate(tenantId: string, body: JsonRecord, actorId: string) {
    const clientId = this.required(body.clientId, 'clientId');
    if (actorId.trim() !== clientId) {
      throw new ForbiddenException(
        'service client certificate identity does not match requested clientId',
      );
    }
    await this.store.requireServiceClient(tenantId, clientId);
    return this.issueCertificate(tenantId, 'service_client', clientId, body, actorId, true);
  }

  serviceClientCertificates(tenantId: string, clientId: string, includeRevoked: boolean) {
    return this.listCertificates(tenantId, 'service_client', clientId, includeRevoked);
  }

  serviceClientRevokeActive(tenantId: string, clientId: string, actorId: string) {
    return this.revokeActive(tenantId, 'service_client', clientId, actorId);
  }

  private async issueBootstrapToken(
    tenantId: string,
    kind: IdentitySubjectKind,
    subjectId: string,
    ttlRaw: unknown,
    actorId: string,
    extra: JsonRecord = {},
  ) {
    const ttlMinutes = this.ttl(ttlRaw);
    const bootstrapToken = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + ttlMinutes * 60_000);
    // Read the authority first. Storing the token deletes whatever unused token
    // the subject already had, so doing it before the CA is known good destroys a
    // token an operator may still be holding and leaves an undisclosed hash in
    // its place — the caller never sees the replacement, because the CA read is
    // what fails.
    const authority = await this.ca.bundle(tenantId, kind);
    await this.store.putBootstrapToken({
      tenantId,
      kind,
      subjectId,
      tokenHash: this.hash(bootstrapToken),
      expiresAt,
    });
    return {
      data: {
        [kind === 'device' ? 'deviceId' : 'clientId']: subjectId,
        tenantId,
        bootstrapToken,
        expiresAt: expiresAt.toISOString(),
        ttlMinutes,
        purpose: 'first-cert',
        issuedBy: actorId,
        caCertificatePem: authority.caCertificatePem,
        caCertificateFingerprint: authority.caCertificateFingerprint,
        caIssuer: authority.issuer,
        ...extra,
      },
    };
  }

  private async bootstrapCertificate(kind: IdentitySubjectKind, body: JsonRecord, actorId: string) {
    const subjectField = kind === 'device' ? 'deviceId' : 'clientId';
    const subjectId = this.required(body[subjectField], subjectField);
    const bootstrapToken = this.required(body.bootstrapToken, 'bootstrapToken');
    const requestedTenantId = this.optional(body.tenantId);
    const tenantId = await this.store.consumeBootstrapTokenBySubject({
      kind,
      subjectId,
      tokenHash: this.hash(bootstrapToken),
      tenantId: requestedTenantId,
    });
    if (!tenantId) throw new BadRequestException('bootstrap token is invalid or expired');
    try {
      if (kind === 'device') {
        const device = await this.store.requireDevice(tenantId, subjectId);
        await this.iam.reconcile(
          tenantId,
          subjectId,
          String(device.status ?? 'active').toLowerCase() === 'active',
        );
      } else await this.store.requireServiceClient(tenantId, subjectId);
      await this.assertNoActiveCertificate(tenantId, kind, subjectId);
      const issued = await this.issueCertificate(tenantId, kind, subjectId, body, actorId);
      return {
        data: {
          ...issued.data,
          tenantId,
        },
      };
    } catch (error) {
      await this.store.restoreBootstrapToken({
        tenantId,
        kind,
        subjectId,
        tokenHash: this.hash(bootstrapToken),
      });
      throw error;
    }
  }

  private deletedIamBindings(value: unknown) {
    if (!value || typeof value !== 'object') return 0;
    const data = (value as { data?: unknown }).data;
    if (!data || typeof data !== 'object') return 0;
    const count = Number((data as { deletedBindings?: unknown }).deletedBindings ?? 0);
    return Number.isFinite(count) && count >= 0 ? Math.trunc(count) : 0;
  }

  /**
   * `replaceActive` is rotation. The replacement is signed first — that is where an
   * unusable certificate authority is caught — and only then does the old
   * certificate get revoked, in the same transaction that records the new one. A
   * device with a working identity keeps it when a rotation fails; before this,
   * a mismatched or expired CA revoked the device and then failed to replace it,
   * leaving a healthy device unable to connect and unable to rotate its way back.
   */
  private async issueCertificate(
    tenantId: string,
    kind: IdentitySubjectKind,
    subjectId: string,
    body: JsonRecord,
    actorId: string,
    replaceActive = false,
  ) {
    const csr = this.required(body.csr, 'csr');
    const issued = await this.ca.issue(tenantId, kind, subjectId, csr);
    const record = {
      tenantId,
      kind,
      subjectId,
      serial: issued.serial,
      document: { ...issued, tenantId, [kind === 'device' ? 'deviceId' : 'clientId']: subjectId },
    };
    if (replaceActive) {
      const rotate=(client?:PoolClient)=>this.store.revokeActiveAndInsertCertificate({...record,actorId,reason:'rotated'},client);
      if(kind==='service_client')await this.runObservationMutation(tenantId,subjectId,'service_client_certificate_rotated',rotate);else await rotate();
    } else {
      await this.store.insertCertificate(record);
    }
    if (kind !== 'device') {
      return { data: { ...issued, clientId: subjectId } };
    }
    await this.store.upsertDevice(tenantId, subjectId, {
      fingerprint: issued.publicKeyFingerprint,
      lastSeen: new Date().toISOString(),
      updatedBy: actorId,
    });
    const streamTicketJwks = await this.streamTicketJwks(tenantId, subjectId, issued.validTo);
    return {
      data: {
        ...issued,
        deviceId: subjectId,
        ...(streamTicketJwks ? { streamTicketJwks } : {}),
      },
    };
  }

  /**
   * Public ticket-verification material, carried on the enrolment and rotation responses beside
   * the CA chain the connector already persists. Both flows land here, so there is one place that
   * ships the key and no second schedule to drift: the key expires with the certificate that
   * carried it, and the rotation the connector already performs is what refreshes it.
   *
   * The audience is per-agent because a ticket minted for one site must not replay at another.
   * A device with no mapped agents yields an empty list, which the connector reads as "accept
   * nothing" — the fail-closed answer, not an unbounded one.
   *
   * `RTSP_PUBLISH_JWT_PUBLIC_KEY_PEM` is named after api-gateway's
   * `RTSP_PUBLISH_JWT_PRIVATE_KEY_PEM` because it must be that key's public half and nothing else.
   * It is public material, so it is a plain value rather than a mounted secret; unset omits the
   * block and direct delivery stays off.
   */
  private async streamTicketJwks(tenantId: string, deviceId: string, notAfter: string) {
    const mappings = (await this.mappingsGet(tenantId, deviceId)).data;
    const agentIds = [
      ...mappings.agents,
      ...mappings.cameras
        .map((camera) => camera.agentId)
        .filter((value): value is string => Boolean(value)),
    ];
    return buildStreamTicketJwks({
      tenantId,
      agentIds,
      notAfter,
      publicKeyPem: process.env.RTSP_PUBLISH_JWT_PUBLIC_KEY_PEM,
    });
  }

  private async listCertificates(
    tenantId: string,
    kind: IdentitySubjectKind,
    subjectId: string,
    includeRevoked: boolean,
  ) {
    if (kind === 'device') await this.store.requireDevice(tenantId, subjectId);
    else await this.store.requireServiceClient(tenantId, subjectId);
    const rows = await this.store.listCertificates(tenantId, kind, subjectId, includeRevoked);
    return { data: rows.map((row) => this.safeCertificate(row, false)) };
  }

  private async activeCertificate(tenantId: string, kind: IdentitySubjectKind, subjectId: string) {
    const active = await this.requireActiveCertificate(tenantId, kind, subjectId);
    return { data: this.safeCertificate(active, true) };
  }

  private async revokeActive(
    tenantId: string,
    kind: IdentitySubjectKind,
    subjectId: string,
    actorId: string,
  ) {
    const revoke=(client?:PoolClient)=>this.store.revokeActiveCertificate({tenantId,kind,subjectId,actorId,reason:'revoked'},client);
    const revoked=kind==='service_client'?await this.runObservationMutation(tenantId,subjectId,'service_client_certificate_revoked',revoke):await revoke();
    return {
      data: {
        [kind === 'device' ? 'deviceId' : 'clientId']: subjectId,
        serial: revoked['serial'],
        revokedAt: revoked['revokedAt'],
      },
    };
  }

  private async requireActiveCertificate(
    tenantId: string,
    kind: IdentitySubjectKind,
    subjectId: string,
  ) {
    const active = await this.store.getActiveCertificate(tenantId, kind, subjectId);
    if (!active) throw new NotFoundException('active certificate not found');
    return active;
  }

  private async assertNoActiveCertificate(
    tenantId: string,
    kind: IdentitySubjectKind,
    subjectId: string,
  ) {
    if (await this.store.getActiveCertificate(tenantId, kind, subjectId)) {
      throw new BadRequestException('active certificate already exists; use rotate-cert');
    }
  }

  private assertDeviceSelfIdentity(deviceId: string, actorId: string) {
    if (actorId.trim() !== deviceId) {
      throw new ForbiddenException('device certificate identity does not match requested deviceId');
    }
  }

  private async serviceClientResponse(tenantId: string, row: JsonRecord) {
    const clientId = String(row.clientId);
    const active = await this.store.getActiveCertificate(tenantId, 'service_client', clientId);
    const certificates = await this.store.listCertificates(
      tenantId,
      'service_client',
      clientId,
      true,
    );
    const latest = certificates[0];
    const delivery = AiClientDeliverySettingsSchema.safeParse(row.aiDelivery);
    let aiDeliveryStatus = row.aiDeliveryStatus as Record<string, unknown> | undefined;
    if (delivery.success) {
      const ready = new Set<AiClientDeliveryFamily>();
      const mqtt = delivery.data.mode === 'mqtt';
      const listenerEnabled = process.env.AI_CLIENT_MQTT_ENABLED === 'true';
      if (mqtt && listenerEnabled && typeof active?.fingerprint === 'string') {
        try {
          const grant = await this.measurementWorkAuthority?.mqttGrant({ tenantId, serviceClientId: clientId,
            certificateFingerprint: active.fingerprint.toLowerCase().replace(/:/g, '') });
          for (const route of grant?.data.routes ?? []) ready.add(route.family);
        } catch (error) {
          if (!(error instanceof ForbiddenException)) throw error;
        }
      }
      const savedStatuses = aiDeliveryStatus;
      aiDeliveryStatus = Object.fromEntries(AiClientDeliveryFamilySchema.options.map((family) => {
        if (!delivery.data.enabled[family]) return [family, { state: 'off' }];
        if (mqtt && !ready.has(family)) return [family, { state: 'blocked', reason: listenerEnabled
          ? 'A current service-client certificate and family grant are required' : 'The AI MQTT entry point is unavailable' }];
        return [family, savedStatuses?.[family] ?? { state: 'awaiting_delivery' }];
      }));
    }
    const requestedPurposes = this.strings(row.requestedPurposes);
    const requestedCapabilities = requestedPurposes
      .map((purpose) => SERVICE_CLIENT_CAPABILITY_PERMISSIONS[purpose])
      .filter(Boolean);
    const watchlistSyncEnabled = await this.integrations.isWatchlistSyncEnabled(tenantId, clientId);
    const onboardingState = active
      ? 'certificate_active'
      : latest?.revokedAt
        ? 'certificate_revoked'
        : row.lastBootstrapIssuedAt
          ? 'bootstrap_issued'
          : 'not_onboarded';
    const { topologySyncAssociationVersion, topologyWebhookDeliveryLease: _lease,
      forensicsWebhookDeliveryLease: _processorLease, watchlistWebhookDeliveryLease: _watchlistLease,
      measurementRuntimeSession: _measurementSession, ...publicRow } = row;
    const version =
      Number.isSafeInteger(topologySyncAssociationVersion) &&
      Number(topologySyncAssociationVersion) > 0
        ? Number(topologySyncAssociationVersion)
        : 1;
    let boundAssociation: { connectorAgentId: string; enabled: boolean } | undefined;
    if (row.topologySyncBinding) {
      try {
        if (delivery.success) {
          const scopes = await readAiTopologyScopes(tenantId, row.topologySyncBinding, this.store, this.topology);
          boundAssociation = { connectorAgentId: String((row.topologySyncBinding as JsonRecord).connectorAgentId ?? ''), enabled: scopes.length > 0 };
        } else {
          const current = await validateTopologySyncBinding(tenantId, clientId, row,
            row.topologySyncBinding, this.store, this.topology);
          boundAssociation = { connectorAgentId: current.association.connectorAgentId, enabled: true };
        }
      } catch (error) {
        if (!(error instanceof ForbiddenException)) throw error;
        boundAssociation = { connectorAgentId: String((row.topologySyncBinding as JsonRecord).connectorAgentId ?? ''), enabled: false };
      }
    }
    return {
      ...publicRow,
      ...(aiDeliveryStatus ? { aiDeliveryStatus } : {}),
      topologySyncTransport: topologySyncTransport(row),
      requestedPurposes,
      requestedCapabilities,
      topologySyncAssociation: {
        tenantId,
        serviceClientId: clientId,
        associationVersion: version,
        enabled:
          row.adminStatus === 'active' &&
          (requestedPurposes.includes('topology_sync') ||
            requestedPurposes.includes('calibration_readiness')),
        ...boundAssociation,
      },
      permissionModel: 'scoped_runtime_bundle_v2',
      permissionModelLabel: 'Scoped runtime bundle (v2)',
      permissionModelState: 'scoped',
      capabilitiesEnforced: true,
      watchlistSyncEnabled,
      grantedRuntimePermissions: requestedCapabilities,
      effectiveRuntimePermissions: requestedCapabilities,
      onboardingState,
      certificateSummary: active
        ? { ...this.safeCertificate(active, false), status: 'active' }
        : latest
          ? {
              ...this.safeCertificate(latest, false),
              status: latest.revokedAt ? 'revoked' : 'expired',
            }
          : { status: 'none' },
    };
  }

  private safeCertificate(row: JsonRecord, includePem: boolean) {
    const safe = { ...row };
    if (!includePem) {
      delete safe.certificatePem;
      delete safe.certificateChainPem;
    }
    return safe;
  }

  private async assertNoCameraConflicts(tenantId: string, deviceId: string, cameras: Mapping[]) {
    const devices = await this.listAllDevices(tenantId);
    for (const camera of cameras) {
      const owner = devices.find(
        (device) =>
          device.deviceId !== deviceId &&
          this.mappings(device.cameras).some(
            (candidate) =>
              candidate.cameraId === camera.cameraId &&
              (candidate.agentId ?? '') === (camera.agentId ?? ''),
          ),
      );
      if (owner) {
        throw new BadRequestException(
          `camera ${camera.cameraId} is already mapped to device ${String(owner.deviceId)}`,
        );
      }
    }
  }

  private requirePublishGrantPath(
    tenantId: string,
    deviceId: string,
    stream: {
      tenantId: string;
      deviceId: string;
      agentId: string;
      cameraId: string;
      variant: RtspVariant;
      path: string;
    },
  ) {
    const expected = `tenants/${tenantId}/agents/${stream.agentId}/${stream.cameraId}/${stream.variant}`;
    if (
      stream.tenantId !== tenantId ||
      stream.deviceId !== deviceId ||
      stream.path.replace(/^\/+/, '').replace(/\/+$/, '') !== expected
    ) {
      throw new ForbiddenException('topology publish grant path tenant mismatch');
    }
  }

  private async kickPublishersBestEffort(tenantId: string, deviceId: string, paths: string[]) {
    try {
      return await this.publisherControl.kickPublishers(tenantId, deviceId, paths);
    } catch {
      return {
        ok: false,
        kickedPublishers: 0,
        paths,
        reason: 'publisher_control_unavailable',
      };
    }
  }

  private async listAllDevices(tenantId: string) {
    const pageSize = 500;
    const maximumRows = 100_000;
    const devices: JsonRecord[] = [];
    for (let offset = 0; offset < maximumRows; offset += pageSize) {
      const page = await this.store.listDevices(tenantId, pageSize, offset);
      devices.push(...page);
      if (page.length < pageSize) return devices;
    }
    throw new Error('device_identity_tenant_device_limit_exceeded');
  }

  private mappings(value: unknown): Mapping[] {
    if (!Array.isArray(value)) return [];
    const unique = new Map<string, Mapping>();
    for (const item of value) {
      const row = this.record(item);
      const cameraId = this.optional(row.cameraId);
      if (!cameraId) continue;
      const mapping = {
        cameraId,
        agentId: this.optional(row.agentId),
        siteId: this.optional(row.siteId),
      };
      unique.set(`${mapping.agentId ?? ''}::${cameraId}`, mapping);
    }
    return [...unique.values()];
  }

  private strings(value: unknown) {
    return Array.isArray(value)
      ? [...new Set(value.map((item) => this.optional(item)).filter(Boolean) as string[])]
      : [];
  }

  private record(value: unknown): JsonRecord {
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : {};
  }

  private variant(value: unknown): RtspVariant {
    const normalized = this.required(value, 'variant') as RtspVariant;
    if (!['sd', 'hd_hevc', 'hd_ai', 'hd_source'].includes(normalized)) {
      throw new BadRequestException('unsupported RTSP variant');
    }
    return normalized;
  }

  private required(value: unknown, field: string) {
    const normalized = this.optional(value);
    if (!normalized) throw new BadRequestException(`${field} is required`);
    return normalized;
  }

  private optional(value: unknown) {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  }

  /**
   * A registered tailnet address must be a real tailnet node: Tailscale assigns every node an
   * address inside CGNAT `100.64.0.0/10`. Anything outside it (LAN, public, `0.0.0.0`, IPv6) is
   * rejected rather than stored.
   *
   * NOT AN AUTHORIZATION INPUT. Under the hub-brokered ticket model the connector authorizes a
   * direct read on the signed ticket alone — an address is routing telemetry the connector itself
   * reports, and an allowlisted address with no ticket is refused. This field is retained only
   * because the Product Owner has not yet decided whether it is removed (open question Q6). Nothing
   * may start reading it as a grant.
   */
  private tailnetAddress(value: unknown) {
    const normalized = this.optional(value);
    if (!normalized) return undefined;
    const octets = normalized
      .split('.')
      .map((octet) => (/^\d{1,3}$/.test(octet) ? Number(octet) : Number.NaN));
    if (
      octets.length !== 4 ||
      octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255) ||
      octets[0] !== 100 ||
      octets[1] < 64 ||
      octets[1] > 127
    ) {
      throw new BadRequestException(
        'tailnetAddress must be a tailnet CGNAT IPv4 address inside 100.64.0.0/10',
      );
    }
    return normalized;
  }

  /** An absent key leaves the stored address alone; an empty one clears it (JSONB drops undefined). */
  private tailnetAddressPatch(body: JsonRecord) {
    return body.tailnetAddress === undefined
      ? {}
      : { tailnetAddress: this.tailnetAddress(body.tailnetAddress) };
  }

  private copyAllowed(body: JsonRecord, keys: string[]) {
    return Object.fromEntries(
      keys.filter((key) => body[key] !== undefined).map((key) => [key, body[key]]),
    );
  }

  private ttl(value: unknown) {
    const parsed = Number(value ?? 15);
    return Number.isFinite(parsed) ? Math.max(1, Math.min(60, Math.trunc(parsed))) : 15;
  }

  private hash(value: string) {
    return createHash('sha256').update(value, 'utf8').digest('hex');
  }
}
