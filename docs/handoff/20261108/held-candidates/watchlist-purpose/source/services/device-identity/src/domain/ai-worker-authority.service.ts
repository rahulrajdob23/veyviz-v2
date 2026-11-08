import { measurementWorkCanonical } from '@veyviz/contracts/dist/ai-measurement-work-v1';
import { MeasurementClassificationPurposeTransitionSchema } from '@veyviz/contracts/dist/measurement-plan-control-v1';
import { MeasurementWorkLifecycleAuthorityV2Schema } from '@veyviz/contracts/dist/measurement-work-lifecycle-v2';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  AiInboxGrantSchema,
  AiRouteIdSchema,
  AiWorkerResolveRequestSchema,
  AiSourceRequestAuthorizeSchema,
  AiNoticeAuthorizeRequestSchema,
  type AiInboxGrant,
  AiRequestAssignmentResolveSchema,
  AiResolvedAssignmentRouteSchema,
  type AiCameraScopeCheck,
  type AiWakeRuntimeAssociation,
  buildAiWakeTopic,
  validateAiWakeNotice,
} from '@veyviz/contracts';
import { DeviceIdentityStore, type JsonRecord } from '../persistence/device-identity.store';
import { TopologyIdentityDependenciesClient } from './topology-identity-dependencies.client';
import { validateTopologySyncBinding } from './topology-sync-binding';
import { MeasurementWorkTransitionSchema, MeasurementWorkLifecycleAuthoritySchema, MeasurementWorkTopologyProofSchema,
  MeasurementWorkResolveSchema, MeasurementWorkFenceSchema, MeasurementWorkClaimResolveSchema, MeasurementWorkLegacyAuthorizeSchema, CameraMeasurementWorkSnapshotRequestSchema, CameraMeasurementWorkSnapshotBatchRequestSchema, type MeasurementWorkFence } from '@veyviz/contracts/dist/ai-measurement-work-v1';

const AI_REQUEST_ASSIGNMENT_CANDIDATE_LIMIT = 64;

/** Persisted owner assignments are the only authority; these handlers never create grants. */
@Injectable()
export class AiWorkerAuthorityService {
  constructor(
    private readonly store: DeviceIdentityStore,
    private readonly topology: TopologyIdentityDependenciesClient,
  ) {}

  /** Only the authorized owner registry lifecycle calls this; never expose it to measurement credentials. */
  async transitionMeasurementWork(input: unknown, trustedLifecycleAuthority: unknown): Promise<{ data: JsonRecord }> {
    const parsed = MeasurementWorkTransitionSchema.safeParse(input);
    const v2 = MeasurementWorkLifecycleAuthorityV2Schema.safeParse(trustedLifecycleAuthority);
    const v1 = MeasurementWorkLifecycleAuthoritySchema.safeParse(trustedLifecycleAuthority);
    if (!parsed.success) throw new BadRequestException('Invalid measurement work transition');
    if (v2.success ? v2.data.action !== parsed.data.action : !v1.success || !['grant','renew','takeover'].includes(parsed.data.action)) this.deny();
    const request = parsed.data, authority = v2.success ? v2.data : v1.success ? v1.data : this.deny();
    if (!authority.allowedRegistryIds.includes(request.registryId)) this.deny();
    let credential: Awaited<ReturnType<AiWorkerAuthorityService['currentGrant']>> | undefined;
    if (request.holder) {
      credential = await this.currentGrant(request.tenantId, request.holder.publisherId, undefined, 'ai_rule_measurements_ingest');
      if (credential.assignment.state !== 'active' || credential.grant.installationRef !== request.holder.installationRef ||
        credential.grant.sessionEpoch !== request.holder.sessionEpoch || Date.parse(request.holder.expiresAt) > Date.parse(String(credential.certificate.validTo))) this.deny();
    }
    // Published binding/camera proof is an owner RPC, not a caller assertion or Forensics grant.
    const proof = MeasurementWorkTopologyProofSchema.parse(await this.topology.validateMeasurementWork(request));
    if (proof.tenantId !== request.tenantId || proof.registryId !== request.registryId ||
      JSON.stringify(proof.measurementBindingIds) !== JSON.stringify(request.measurementBindingIds)) this.deny();
    if (credential && !this.hasMeasurementCameraScope(credential,proof,request.measurementBindingIds)) this.deny();
    return { data: await this.store.transitionMeasurementWork(request, authority, credential, request.holder ? await this.store.currentMeasurementCommercialAuthority(request.tenantId) : undefined) };
  }

  async transitionClassificationPurpose(input:unknown,trustedLifecycleAuthority:unknown):Promise<{data:JsonRecord}>{
    const request=MeasurementClassificationPurposeTransitionSchema.parse(input),authority=MeasurementWorkLifecycleAuthorityV2Schema.parse(trustedLifecycleAuthority),fence=request.fence;
    if(authority.action!==request.action||!authority.allowedRegistryIds.includes(fence.registryId))this.deny();
    let credential:Awaited<ReturnType<AiWorkerAuthorityService['currentGrant']>>|undefined;
    if(request.action==='grant'){
      credential=await this.currentGrant(fence.tenantId,fence.publisherId,undefined,'ai_rule_measurements_ingest');
      if(credential.assignment.state!=='active'||credential.grant.installationRef!==fence.installationRef||credential.grant.sessionEpoch!==fence.sessionEpoch||Date.parse(fence.expiresAt)>Date.parse(String(credential.certificate.validTo)))this.deny();
      const proof=MeasurementWorkTopologyProofSchema.parse(await this.topology.validateMeasurementWork({tenantId:fence.tenantId,registryId:fence.registryId,measurementBindingIds:fence.measurementBindingIds}));
      if(proof.tenantId!==fence.tenantId||proof.registryId!==fence.registryId||measurementWorkCanonical(proof.measurementBindingIds)!==measurementWorkCanonical(fence.measurementBindingIds)||!this.hasMeasurementCameraScope(credential,proof,fence.measurementBindingIds))this.deny();
    }
    return {data:await this.store.transitionClassificationPurpose(request,authority,credential)};
  }

  async resolveMeasurementWork(input: unknown):Promise<{data:{fence:MeasurementWorkFence;authorityEventId:string;projectionSeq:number;calibrationVersion:number}}> {
    if(record(input)&&Object.prototype.hasOwnProperty.call(input,'claim')){
      const parsed=MeasurementWorkClaimResolveSchema.safeParse(input);
      if(!parsed.success)throw new BadRequestException('Invalid claimed measurement work identity');
      const request=parsed.data,claim=request.claim;
      const row=await this.store.getMeasurementWork(request.tenantId,request.registryId,claim.assignmentId);
      const configured=MeasurementWorkFenceSchema.safeParse(row?.desired);
      if(!configured.success||configured.data.tenantId!==request.tenantId||configured.data.registryId!==request.registryId||configured.data.assignmentId!==claim.assignmentId)this.deny();
      // Derive ONLY immutable membership. Never substitute a current generation or credential field for the queued claim.
      const resolved=await this.resolveMeasurementWork({tenantId:request.tenantId,registryId:request.registryId,assignmentId:claim.assignmentId,
        measurementBindingIds:configured.data.measurementBindingIds,publisherId:request.publisherId,installationRef:claim.installationRef,
        sessionEpoch:claim.sessionEpoch,sourceInstanceId:claim.sourceInstanceId});
      if(resolved.data.fence.workGeneration!==claim.workGeneration)this.deny();
      return resolved;
    }
    const parsed = MeasurementWorkResolveSchema.safeParse(input);
    if (!parsed.success) throw new BadRequestException('Invalid measurement work identity');
    const request = parsed.data;
    const current = await this.currentGrant(request.tenantId, request.publisherId, undefined, 'ai_rule_measurements_ingest');
    if (current.assignment.state !== 'active' || current.grant.installationRef !== request.installationRef || current.grant.sessionEpoch !== request.sessionEpoch) this.deny();
    const row = await this.store.getAuthorizedMeasurementWork(request.tenantId, request.registryId, request.assignmentId);
    const parsedFence = MeasurementWorkFenceSchema.safeParse(row?.effective);
    if (!parsedFence.success) this.deny();
    const fence: MeasurementWorkFence = parsedFence.data;
    if (fence.state !== 'active' || Date.parse(fence.expiresAt) <= Date.now() ||
      fence.publisherId !== request.publisherId || fence.installationRef !== request.installationRef ||
      fence.sessionEpoch !== request.sessionEpoch || fence.sourceInstanceId !== request.sourceInstanceId ||
      JSON.stringify(fence.measurementBindingIds) !== JSON.stringify(request.measurementBindingIds)) this.deny();
    const proof = MeasurementWorkTopologyProofSchema.parse(await this.topology.validateMeasurementWork(request));
    if (proof.tenantId !== request.tenantId || proof.registryId !== request.registryId ||
      JSON.stringify(proof.measurementBindingIds) !== JSON.stringify(request.measurementBindingIds) ||
      !this.hasMeasurementCameraScope(current,proof,fence.measurementBindingIds)) this.deny();
    if (typeof row!.effectiveAuthorityEventId !== 'string') this.deny();
    return { data: { fence, authorityEventId: row!.effectiveAuthorityEventId, projectionSeq: proof.projectionSeq, calibrationVersion: proof.calibrationVersion } };
  }

  async authorizeLegacyMeasurementWork(input:unknown){
    const parsed=MeasurementWorkLegacyAuthorizeSchema.safeParse(input);
    const empty=CameraMeasurementWorkSnapshotRequestSchema.extend({publisherId:MeasurementWorkLegacyAuthorizeSchema.shape.publisherId}).strict().safeParse(input);
    if(!parsed.success&&(!empty.success||empty.data.measurementBindingIds.length!==0))throw new BadRequestException('Invalid legacy measurement binding scope');
    const request=parsed.success?parsed.data:empty.success?empty.data:this.deny();
    if (await this.store.currentMeasurementCommercialAuthority(request.tenantId)) this.deny();
    const current=await this.currentGrant(request.tenantId,request.publisherId,undefined,'ai_rule_measurements_ingest');
    const proof=MeasurementWorkTopologyProofSchema.parse(await this.topology.validateMeasurementWork(request,request.measurementBindingIds.length===0));
    if(current.assignment.state!=='active'||proof.tenantId!==request.tenantId||proof.registryId!==request.registryId||
      JSON.stringify(proof.measurementBindingIds)!==JSON.stringify(request.measurementBindingIds)||!this.hasMeasurementCameraScope(current,proof,request.measurementBindingIds))this.deny();
    await this.store.assertLegacyMeasurementScope(request.tenantId,request.registryId,request.measurementBindingIds);
    return {data:{authorized:true as const}};
  }

  /** Complete bounded owner read. Unavailable assigned holders stay explicit; callers must not drop them. */
  async measurementWorkForCameras(input:unknown){
      const parsed=CameraMeasurementWorkSnapshotBatchRequestSchema.safeParse(input);
      if(!parsed.success)throw new BadRequestException('Invalid bounded measurement snapshot batch');
      const request=parsed.data;
      const prefetched=await this.store.listMeasurementWorkForScopes(request.tenantId,request.scopes);
      const snapshots:Array<Awaited<ReturnType<AiWorkerAuthorityService['cameraMeasurementWorkSnapshot']>>['data']>=new Array(request.scopes.length);
      let next=0;
      await Promise.all(Array.from({length:Math.min(4,request.scopes.length)},async()=>{
        while(next<request.scopes.length){const index=next++,scope=request.scopes[index];
          snapshots[index]=(await this.cameraMeasurementWorkSnapshot({tenantId:request.tenantId,...scope},{
            rows:prefetched.rows.filter(row=>(row.desired as any)?.registryId===scope.registryId),hasRetainedMembership:prefetched.historyRegistryIds.includes(scope.registryId),legacyEligible:prefetched.legacyEligibleRegistryIds.includes(scope.registryId)})).data;
        }
      }));
      return {data:{tenantId:request.tenantId,complete:true as const,snapshots}};
  }

  async measurementWorkForCamera(input:unknown){return this.cameraMeasurementWorkSnapshot(input);}

  private async cameraMeasurementWorkSnapshot(input:unknown,prefetched?:{rows:JsonRecord[];hasRetainedMembership:boolean;legacyEligible:boolean}) {
    const parsed = CameraMeasurementWorkSnapshotRequestSchema.safeParse(input);
    if (!parsed.success) throw new BadRequestException('Invalid measurement camera scope');
    const scope = parsed.data, {tenantId,registryId}=scope;
    const proof = MeasurementWorkTopologyProofSchema.parse(await this.topology.validateMeasurementWork(scope,true));
    if (proof.tenantId!==tenantId || proof.registryId!==registryId || JSON.stringify(proof.measurementBindingIds)!==JSON.stringify(scope.measurementBindingIds)) this.deny();
    const loaded = prefetched ? undefined : await this.store.listMeasurementWorkForScopes(tenantId,[scope]);
    const rows = prefetched?.rows ?? loaded!.rows;
    const hasRetainedMembership = prefetched?.hasRetainedMembership ?? loaded!.historyRegistryIds.includes(registryId);
    const legacyEligible = prefetched?.legacyEligible ?? loaded!.legacyEligibleRegistryIds.includes(registryId);
    if (rows.length > 256) throw new ServiceUnavailableException('Measurement assignment camera exceeds complete read limit');
    const assignments: Array<Record<string, unknown>> = [];
    const covered=new Set<string>();
    for (const row of rows) {
      const desired = MeasurementWorkFenceSchema.parse(row.desired);
      if (desired.tenantId !== tenantId || desired.registryId !== registryId) throw new ServiceUnavailableException('Measurement owner scope mismatch');
      const requested=desired.measurementBindingIds.filter(id=>scope.measurementBindingIds.includes(id));
      if (!requested.length || requested.some(id=>covered.has(id))) throw new ServiceUnavailableException('Measurement membership is inconsistent');
      requested.forEach(id=>covered.add(id));
      const effective = MeasurementWorkFenceSchema.safeParse(row.effective);
      const identity = {assignmentId:desired.assignmentId,measurementBindingIds:requested,
        desiredGeneration:desired.workGeneration,pendingWriterAck:row.pending===true,
        ...(typeof row.effectiveAuthorityEventId==='string'?{effectiveAuthorityEventId:row.effectiveAuthorityEventId}:{})};
      if (!effective.success) { assignments.push({...identity,status:'pending_writer_ack'}); continue; }
      const fence = effective.data;
      if (fence.tenantId!==tenantId||fence.registryId!==registryId||fence.assignmentId!==desired.assignmentId||
        JSON.stringify(fence.measurementBindingIds)!==JSON.stringify(desired.measurementBindingIds)) throw new ServiceUnavailableException('Effective assignment scope mismatch');
      if (typeof row.effectiveAuthorityEventId!=='string') throw new ServiceUnavailableException('Effective assignment lacks exact writer ACK');
      if (fence.state !== 'active' || Date.parse(fence.expiresAt) <= Date.now()) {
        assignments.push({...identity,status:fence.state==='revoked'?'revoked':'expired',workGeneration:fence.workGeneration}); continue;
      }
      try {
        const current=await this.currentGrant(tenantId,fence.publisherId,undefined,'ai_rule_measurements_ingest');
        if (current.assignment.state!=='active' || current.grant.installationRef!==fence.installationRef || current.grant.sessionEpoch!==fence.sessionEpoch ||
          fence.measurementBindingIds.some(id=>!scope.measurementBindingIds.includes(id)) || !this.hasMeasurementCameraScope(current,proof,fence.measurementBindingIds)) this.deny();
        assignments.push({...identity,status:row.pending===true?'pending_writer_ack':'active',workGeneration:fence.workGeneration,
          ...(row.pending!==true?{authority:{fence,authorityEventId:row.effectiveAuthorityEventId,projectionSeq:proof.projectionSeq,calibrationVersion:proof.calibrationVersion}}:{})});
      } catch (error) {
        if (!(error instanceof ForbiddenException)) throw error;
        assignments.push({...identity,status:'unavailable',workGeneration:fence.workGeneration});
      }
    }
    const missing=scope.measurementBindingIds.filter(id=>!covered.has(id));
    for(let start=0;start<missing.length;start+=128) assignments.push({assignmentId:null,measurementBindingIds:missing.slice(start,start+128),status:'missing',pendingWriterAck:false});
    return {data:{...scope,calibrationVersion:proof.calibrationVersion,projectionSeq:proof.projectionSeq,complete:true as const,hasRetainedMembership,legacyEligible,assignments}};
  }

  async resolve(input: unknown) {
    const parsed = AiWorkerResolveRequestSchema.safeParse(input);
    if (!parsed.success) throw new BadRequestException('invalid AI worker identity');
    const { tenantId, identity } = parsed.data;
    const { grant } = await this.currentGrant(tenantId, identity.serviceClientId);
    if (
      grant.installationRef !== identity.installationRef ||
      grant.sessionEpoch !== identity.sessionEpoch
    )
      this.deny();
    return { data: grant };
  }

  async authorizeRequest(input: unknown) {
    const parsed = AiSourceRequestAuthorizeSchema.safeParse(input);
    if (!parsed.success) throw new BadRequestException('invalid AI source request');
    const { tenantId, request } = parsed.data;
    const scopeKind = request.binding.scopeKind;
    const scopeCheck: Omit<AiCameraScopeCheck, 'connectorAgentId'> | undefined = scopeKind
      ? {
          cameraRef: request.binding.cameraRef,
          scopeKind,
          scopeRef: request.binding.scopeRef,
        }
      : undefined;
    const { grant, assignment } = await this.currentGrant(
      tenantId,
      request.binding.serviceClientId,
      scopeCheck,
    );
    if (
      assignment.state !== 'active' ||
      !this.matchesAssociation(grant, request.binding) ||
      !grant.cameraRefs.includes(request.binding.cameraRef) ||
      !grant.scopeRefs.includes(request.binding.scopeRef) ||
      (scopeCheck !== undefined &&
        !this.hasScopeCameraRelation(
          assignment,
          request.binding.cameraRef,
          request.binding.scopeRef,
        )) ||
      !Object.prototype.hasOwnProperty.call(grant.capabilities, request.capability) ||
      !grant.kinds.includes(request.kind) ||
      Date.parse(request.deadlineAt) <= Date.now()
    )
      this.deny();
    // Actual source, configuration revision, result/fact meaning remain source-owner checks.
    return { data: grant };
  }

  async resolveRequestAssignment(input: unknown) {
    const parsed = AiRequestAssignmentResolveSchema.safeParse(input);
    if (!parsed.success) throw new BadRequestException('invalid AI assignment lookup');
    const request = parsed.data;
    const candidateIds = await this.store.listAiAssignmentCandidateIdsForRequest(request);
    if (candidateIds.length > AI_REQUEST_ASSIGNMENT_CANDIDATE_LIMIT)
      throw new ServiceUnavailableException('AI assignment lookup exceeds complete read limit');

    const matches: unknown[] = [];
    for (const serviceClientId of candidateIds) {
      try {
        const current = await this.currentGrant(request.tenantId, serviceClientId, {
          cameraRef: request.cameraRef,
          scopeKind: request.scopeKind,
          scopeRef: request.scopeRef,
        });
        if (
          current.assignment.state !== 'active' ||
          !current.grant.cameraRefs.includes(request.cameraRef) ||
          !current.grant.scopeRefs.includes(request.scopeRef) ||
          !Object.prototype.hasOwnProperty.call(current.grant.capabilities, request.capability) ||
          !current.grant.kinds.includes(request.kind) ||
          !this.hasScopeCameraRelation(current.assignment, request.cameraRef, request.scopeRef)
        )
          continue;
        matches.push({
          tenantId: request.tenantId,
          serviceClientId: current.grant.association.serviceClientId,
          connectorAgentId: current.grant.association.connectorAgentId,
          associationVersion: current.grant.association.associationVersion,
        });
        if (matches.length > 1) this.deny();
      } catch (error) {
        if (error instanceof ForbiddenException) continue;
        throw error;
      }
    }
    if (matches.length !== 1) this.deny();
    return { data: AiResolvedAssignmentRouteSchema.parse(matches[0]) };
  }

  async authorizeNotice(input: unknown) {
    const parsed = AiNoticeAuthorizeRequestSchema.safeParse(input);
    if (!parsed.success) throw new BadRequestException('invalid AI wake notice');
    const { tenantId, notice } = parsed.data;
    try {
      const { grant, connector } = notice.kind === 'ai.sync.changed' &&
        (notice.family === 'topology' || notice.family === 'watchlist')
        ? await this.currentSyncGrant(tenantId, notice.serviceClientId, notice.family)
        : await this.currentGrant(tenantId, notice.serviceClientId);
      if (!(await this.mqttConnectorReady(tenantId, connector)))
        return { data: { authorized: false } };
      try {
        const { tenantId, connectorAgentId, serviceClientId } = grant.association;
        validateAiWakeNotice({
          topic: buildAiWakeTopic({ tenantId, connectorAgentId, serviceClientId }),
          payload: JSON.stringify(notice),
          currentAssociation: grant.association,
          nowMs: Date.now(),
        });
        return { data: { authorized: true } };
      } catch {
        return { data: { authorized: false } };
      }
    } catch (error) {
      if (error instanceof ForbiddenException) return { data: { authorized: false } };
      throw error;
    }
  }

  async runtimeSnapshot(input: unknown) {
    if (
      !record(input) ||
      Object.keys(input).some((key) => !['tenantId', 'family'].includes(key)) ||
      (input.family !== undefined && input.family !== 'topology' && input.family !== 'watchlist') ||
      !AiRouteIdSchema.safeParse(input.tenantId).success
    )
      throw new BadRequestException('invalid AI association tenant');
    const tenantId = String(input.tenantId);
    const syncFamily = input.family === 'topology' || input.family === 'watchlist' ? input.family : undefined;
    const candidates = syncFamily
      ? await this.store.listTopologySyncCandidates(tenantId)
      : await this.store.listAiAssignmentCandidates(tenantId);
    if (candidates.length > 10000)
      throw new ServiceUnavailableException('AI association snapshot exceeds complete read limit');
    const aiWakeAssociations: AiWakeRuntimeAssociation[] = [];
    for (const candidate of candidates) {
      if (candidate.tenantId !== tenantId || typeof candidate.clientId !== 'string')
        throw new ServiceUnavailableException('AI association snapshot owner mismatch');
      try {
        const { grant, connector } = syncFamily
          ? await this.currentSyncGrant(tenantId, candidate.clientId, syncFamily)
          : await this.currentGrant(tenantId, candidate.clientId);
        if (!(await this.mqttConnectorReady(tenantId, connector))) continue;
        aiWakeAssociations.push({
          ...grant.association,
          enabled: true,
          connectorDeviceId: String(connector.deviceId),
          ...(syncFamily ? { family: syncFamily } : {}),
        });
      } catch (error) {
        if (error instanceof ForbiddenException) continue;
        throw error;
      }
    }
    return { data: { aiWakeAssociations } };
  }

  private async currentSyncGrant(tenantId: string, clientId: string, family: 'topology' | 'watchlist') {
    const client = await this.store.getServiceClient(tenantId, clientId);
    if (!client) this.deny();
    // Watchlist permission is independent of transport authority and AI job admission.
    if (family === 'watchlist' && (!Array.isArray(client.requestedPurposes) ||
      !client.requestedPurposes.includes('watchlist_sync'))) this.deny();
    const { association, connector } = await validateTopologySyncBinding(
      tenantId, clientId, client, client.topologySyncBinding, this.store, this.topology,
    );
    return { grant: { association }, connector };
  }

  private async mqttConnectorReady(tenantId: string, connector: JsonRecord) {
    if (connector.mqttIdentityEnabled !== true || typeof connector.deviceId !== 'string')
      return false;
    const certificate = await this.store.getActiveCertificate(
      tenantId,
      'device',
      connector.deviceId,
    );
    const now = Date.now();
    return Boolean(
      certificate &&
        certificate.tenantId === tenantId &&
        certificate.deviceId === connector.deviceId &&
        !certificate.revokedAt &&
        typeof certificate.validFrom === 'string' &&
        Date.parse(certificate.validFrom) <= now &&
        typeof certificate.validTo === 'string' &&
        Date.parse(certificate.validTo) > now,
    );
  }

  private async currentGrant(
    tenantId: string,
    clientId: string,
    aiScopeCheck?: Omit<AiCameraScopeCheck, 'connectorAgentId'>,
    requiredPurpose = 'ai_jobs',
  ) {
    const client = await this.store.getServiceClient(tenantId, clientId);
    if (
      !client ||
      client.tenantId !== tenantId ||
      client.clientId !== clientId ||
      client.adminStatus !== 'active' ||
      !Array.isArray(client.requestedPurposes) ||
      !client.requestedPurposes.includes(requiredPurpose)
    )
      this.deny();
    const certificate = await this.store.getActiveCertificate(tenantId, 'service_client', clientId);
    const now = Date.now();
    if (
      !certificate ||
      certificate.tenantId !== tenantId ||
      certificate.clientId !== clientId ||
      certificate.revokedAt ||
      typeof certificate.validFrom !== 'string' ||
      !(Date.parse(certificate.validFrom) <= now) ||
      typeof certificate.validTo !== 'string' ||
      !(Date.parse(certificate.validTo) > now)
    )
      this.deny();
    const assignment = client.aiWorkerAssignment;
    if (
      !record(assignment) ||
      typeof assignment.connectorDeviceId !== 'string' ||
      !assignment.connectorDeviceId.trim()
    )
      this.deny();
    const parsed = AiInboxGrantSchema.safeParse(assignment.grant);
    if (!parsed.success) this.deny();
    const grant = parsed.data;
    if (
      !grant.association.enabled ||
      grant.association.tenantId !== tenantId ||
      grant.association.serviceClientId !== clientId
    )
      this.deny();
    const connector = await this.store.getDevice(tenantId, assignment.connectorDeviceId);
    if (
      !connector ||
      connector.tenantId !== tenantId ||
      connector.deviceId !== assignment.connectorDeviceId ||
      connector.status !== 'active'
    )
      this.deny();
    const mappings = Array.isArray(connector.cameras) ? connector.cameras.filter(record) : [];
    const agent = grant.association.connectorAgentId;
    const assignedAgent = Array.isArray(connector.agents) && connector.agents.includes(agent);
    if (!assignedAgent && !mappings.some((mapping) => mapping.agentId === agent)) this.deny();
    const cameras = grant.cameraRefs.map((cameraRef) => {
      const mapped = mappings.find(
        (mapping) => mapping.cameraId === cameraRef && mapping.agentId === agent,
      );
      if (!mapped) this.deny();
      return {
        cameraId: cameraRef,
        agentId: agent,
        ...(typeof mapped.siteId === 'string' ? { siteId: mapped.siteId } : {}),
      };
    });
    const scopeCheck = aiScopeCheck ? { ...aiScopeCheck, connectorAgentId: agent } : undefined;
    const validation = await this.topology.validateMappings(tenantId, [agent], cameras, scopeCheck);
    if (
      !record(validation) ||
      validation.valid !== true ||
      (scopeCheck !== undefined && validation.aiScopeValid !== true)
    )
      this.deny();
    return { grant, connector, assignment, client, certificate };
  }

  private hasScopeCameraRelation(assignment: JsonRecord, cameraRef: string, scopeRef: string) {
    return (
      Array.isArray(assignment.scopeCameraRelations) &&
      assignment.scopeCameraRelations.some(
        (relation) =>
          record(relation) && relation.cameraRef === cameraRef && relation.scopeRef === scopeRef,
      )
    );
  }

  private hasMeasurementCameraScope(current: {grant:AiInboxGrant;assignment:JsonRecord},
    proof:{registryId:string;cameraRef:string;connectorAgentId:string},bindingIds:readonly string[]) {
    // These are two explicit identifiers attested on ONE exact canonical owner row, never an alias search.
    const references=[proof.registryId,proof.cameraRef];
    return current.grant.association.connectorAgentId===proof.connectorAgentId && references.some(reference=>current.grant.cameraRefs.includes(reference)) && bindingIds.every(binding=>
      current.grant.scopeRefs.includes(binding) && references.some(reference=>current.grant.cameraRefs.includes(reference) &&
        this.hasScopeCameraRelation(current.assignment,reference,binding)));
  }

  private matchesAssociation(
    grant: AiInboxGrant,
    routing: AiInboxGrant['association'] | Omit<AiInboxGrant['association'], 'enabled'>,
  ) {
    return (
      routing.tenantId === grant.association.tenantId &&
      routing.serviceClientId === grant.association.serviceClientId &&
      routing.connectorAgentId === grant.association.connectorAgentId &&
      routing.associationVersion === grant.association.associationVersion
    );
  }

  private deny(): never {
    throw new ForbiddenException('AI worker assignment is unavailable or unauthorized');
  }
}

function record(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
