import { MeasurementWorkLifecycleAuthorityV2Schema } from '@veyviz/contracts/dist/measurement-work-lifecycle-v2';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  AiInboxGrantSchema,
  AiClientDeliverySettingsSchema,
  AiClientMqttTargetsRequestSchema,
  AiClientProjectionAppliedSchema,
  AiClientNoticeRecordSchema,
  AiClientWakeSchema,
  aiClientDeliveryTopic,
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
import { topologySyncVersion, validateTopologySyncBinding } from './topology-sync-binding';
import { MeasurementRuntimeIamClient } from './measurement-runtime-iam.client';
import { MeasurementPlanIntentClient } from './measurement-plan-intent.client';
import type { MeasurementRuntimeSession } from './measurement-runtime-session';
import { MeasurementRuntimeWorkBodySchema, MeasurementRuntimeWorkReplySchema } from '@veyviz/contracts/dist/measurement-runtime-session-v1';
import { measurementCommissioningAllows } from '@veyviz/contracts/dist/measurement-ai-plan-v1';
import { createHash } from 'node:crypto';
import { MeasurementWorkTransitionSchema, MeasurementWorkLifecycleAuthoritySchema, MeasurementWorkTopologyProofSchema,
  MeasurementWorkResolveSchema, MeasurementWorkFenceSchema, MeasurementWorkClaimResolveSchema, MeasurementWorkLegacyAuthorizeSchema, CameraMeasurementWorkSnapshotRequestSchema, CameraMeasurementWorkSnapshotBatchRequestSchema, measurementWorkCanonical, type MeasurementWorkFence } from '@veyviz/contracts/dist/ai-measurement-work-v1';
import { readAiClientMqttGrant } from './ai-client-delivery';

const AI_REQUEST_ASSIGNMENT_CANDIDATE_LIMIT = 64;

/** Persisted owner assignments are the only authority; these handlers never create grants. */
@Injectable()
export class AiWorkerAuthorityService {
  constructor(
    private readonly store: DeviceIdentityStore,
    private readonly topology: TopologyIdentityDependenciesClient,
    @Optional() private readonly measurementIam?: MeasurementRuntimeIamClient,
    @Optional() private readonly measurementTenant?: MeasurementPlanIntentClient,
  ) {}

  async mqttGrant(input: unknown) {
    const data = await readAiClientMqttGrant(input, this.store, this.topology, async (tenantId, clientId) => {
      try {
        const { grant } = await this.currentGrant(tenantId, clientId);
        return grant.kinds.includes('read_investigation') &&
          Object.keys(grant.capabilities).some((capability) => capability.startsWith('forensics.'))
          ? grant.cameraRefs : [];
      } catch (error) {
        if (error instanceof ForbiddenException) return [];
        throw error;
      }
    });
    return { data };
  }

  private async currentMqttRoutes(tenantId: string, serviceClientId: string) {
    const certificate = await this.store.getActiveCertificate(tenantId, 'service_client', serviceClientId);
    if (typeof certificate?.fingerprint !== 'string') return [];
    try {
      const { data } = await this.mqttGrant({ tenantId, serviceClientId,
        certificateFingerprint: certificate.fingerprint.toLowerCase().replace(/:/g, '') });
      return data.routes;
    } catch (error) {
      if (error instanceof ForbiddenException) return [];
      throw error;
    }
  }

  async mqttTargets(input: unknown) {
    const { tenantId, family, scopeRef } = AiClientMqttTargetsRequestSchema.parse(input);
    if (family === 'forensics') throw new BadRequestException('Forensics routes must come from the assigned job');
    const clients = await this.store.listServiceClients(tenantId);
    const data = [];
    for (const client of clients) {
      const settings = AiClientDeliverySettingsSchema.safeParse(client.aiDelivery);
      if (!settings.success || settings.data.mode !== 'mqtt' || !settings.data.enabled[family]) continue;
      const routes = await this.currentMqttRoutes(tenantId, String(client.clientId));
      data.push(...routes.filter((route) => route.family === family && route.scopeRef === scopeRef));
    }
    return { data };
  }

  private async authorizeMqttNotice(input: unknown) {
    const { notice } = input as { notice: unknown };
    const parsed = AiClientWakeSchema.parse(notice);
    const routes = await this.currentMqttRoutes(parsed.tenantId, parsed.serviceClientId);
    return { data: { authorized: routes.some((route) => aiClientDeliveryTopic(route) === aiClientDeliveryTopic(parsed)) } };
  }

  async recordMqttNotice(input: JsonRecord) {
    const { tenantId, ...body } = input;
    const record = AiClientNoticeRecordSchema.parse(body);
    if (tenantId !== record.notice.tenantId || Date.parse(record.notice.expiresAt) <= Date.now()) this.deny();
    const { data } = await this.authorizeMqttNotice(record);
    if (!data.authorized) this.deny();
    await this.store.recordAiClientNotice(record);
    return { data: { noticeId: record.notice.noticeId, stage: record.stage } };
  }

  async recordMqttProjectionApplied(input: JsonRecord) {
    const tenantId = AiRouteIdSchema.parse(input.tenantId);
    const serviceClientId = AiRouteIdSchema.parse(input.serviceClientId);
    const scopeRef = AiRouteIdSchema.parse(input.scopeRef);
    const report = AiClientProjectionAppliedSchema.parse(input.report);
    const routes = await this.currentMqttRoutes(tenantId, serviceClientId);
    if (!routes.some((route) => route.family === 'topology' && route.scopeRef === scopeRef &&
        route.routeVersion === report.routeVersion)) this.deny();
    await this.store.recordAiProjectionApplied(tenantId, serviceClientId, scopeRef, report);
    return { data: { accepted: true } };
  }

  async reconcileMeasurementRuntimeWork(tenantId: string, publisherId: string, fingerprint: string,
    raw: unknown, sessions: MeasurementRuntimeSession) {
    const requestBody = MeasurementRuntimeWorkBodySchema.parse(raw);
    const { registryId, sourceInstanceId } = requestBody;
    await this.assertCountingTenant(tenantId);
    if (!this.measurementIam) throw new ServiceUnavailableException('Measurement camera authorization unavailable');
    if (!await this.measurementIam.allowsCamera(tenantId, publisherId, registryId)) this.deny();
    const proof = await this.topology.discoverMeasurementWork(tenantId, registryId);
    const eligibleBindingIds = proof.eligibleBindingIds ?? proof.countingBindingIds;
    const holders = await this.store.listMeasurementCameraHolders(tenantId, registryId);
    if (holders.length > 1) throw new ConflictException('Multiple retained measurement holders; resolve camera assignment');
    if (holders.length === 1 && holders[0] !== publisherId)
      throw new ConflictException('The camera already has a different measurement holder');
    if (!holders.length) await this.assertSoleCameraSender(tenantId, publisherId, proof);
    const created = await sessions.resumeForWork(tenantId, publisherId, fingerprint, requestBody, proof);
    const credential = await this.currentMeasurementGrant(tenantId, publisherId);
    if (!credential.commissioned || credential.certificate.fingerprint !== fingerprint ||
        credential.grant.installationRef !== created.data.installationRef ||
        credential.grant.sessionEpoch !== created.data.sessionEpoch || credential.sourceInstanceId !== sourceInstanceId) this.deny();
    await this.assertMeasurementScope(credential, proof, eligibleBindingIds);

    const scope = { tenantId, registryId, measurementBindingIds: proof.measurementBindingIds };
    const holder = { publisherId, installationRef: created.data.installationRef, sessionEpoch: created.data.sessionEpoch,
      sourceInstanceId, expiresAt: new Date(String(credential.certificate.validTo)).toISOString() };
    const rows = await this.store.listMeasurementWorkForCamera(tenantId, registryId, eligibleBindingIds);
    const covered = new Set<string>();
    const eligible = new Set(eligibleBindingIds);
    const counting = new Set(proof.countingBindingIds);
    const decision = eligibleBindingIds.some(id => !counting.has(id))
      ? (await this.store.readMeasurementPlanControlAck(tenantId)).data?.fence.decision : undefined;
    const commissioning = decision?.reason === 'commissioning_grant' ? decision.commissioning : undefined;
    const holderFor = (bindingIds: string[]) => {
      if (bindingIds.every(id => counting.has(id))) return holder;
      if (!decision) return undefined;
      const expiresAt = commissioning && Date.parse(commissioning.expiresAt) < Date.parse(holder.expiresAt)
        ? commissioning.expiresAt : holder.expiresAt;
      return measurementCommissioningAllows(decision, { tenantId, registryId, clientId: publisherId,
        measurementBindingIds: bindingIds, expiresAt }) ? { ...holder, expiresAt } : undefined;
    };
    const work = [];
    for (const row of rows) {
      const fence = MeasurementWorkFenceSchema.parse(row.desired);
      fence.measurementBindingIds.forEach(id => covered.add(id));
      if (row.pending || !fence.measurementBindingIds.every(id => eligible.has(id))) continue;
      const currentHolder = holderFor(fence.measurementBindingIds);
      if (!currentHolder) continue;
      if (fence.state === 'revoked' && fence.publisherId !== publisherId &&
          await this.store.canTakeOverCertificateWithdrawal(row)) {
        work.push({ action: 'takeover' as const, assignmentId: fence.assignmentId,
          measurementBindingIds: fence.measurementBindingIds, expectedGeneration: fence.workGeneration });
        continue;
      }
      if (row.certificateWithdrawal || fence.state !== 'active' || fence.publisherId !== publisherId ||
          fence.installationRef !== holder.installationRef || fence.sourceInstanceId !== sourceInstanceId) continue;
      if (fence.sessionEpoch !== holder.sessionEpoch || Date.parse(fence.expiresAt) <= Date.now()) {
        if (await this.store.canRecoverAutomaticMeasurementWork(row, currentHolder, credential.client))
          work.push({ action: 'takeover' as const, assignmentId: fence.assignmentId,
            measurementBindingIds: fence.measurementBindingIds, expectedGeneration: fence.workGeneration });
        continue;
      }
      if (Date.parse(fence.expiresAt) >= Date.parse(currentHolder.expiresAt)) continue;
      work.push({ action: 'renew' as const, assignmentId: fence.assignmentId,
        measurementBindingIds: fence.measurementBindingIds, expectedGeneration: fence.workGeneration });
    }
    const commissionedIds = commissioning?.scopes.find(scope => scope.registryId === registryId)?.measurementBindingIds;
    const initialBundle = commissionedIds?.some(id => !counting.has(id)) &&
      commissionedIds.every(id => eligible.has(id) && !covered.has(id)) ? [...commissionedIds].sort() : undefined;
    for (const id of eligibleBindingIds) {
      if (covered.has(id)) continue;
      const ids = initialBundle?.includes(id) ? initialBundle : [id];
      if (!holderFor(ids)) continue;
      const prefix = ids.every(bindingId => counting.has(bindingId)) ? 'count:' : 'measurement:';
      const assignmentId = prefix + createHash('sha256').update(measurementWorkCanonical([tenantId, registryId,
        ids.length === 1 ? id : ids])).digest('hex');
      ids.forEach(bindingId => covered.add(bindingId));
      work.push({ action: 'grant' as const, assignmentId, measurementBindingIds: ids, expectedGeneration: 0 });
    }
    for (const change of work) {
      const current = await this.topology.validateMeasurementWork({ ...scope, measurementBindingIds: change.measurementBindingIds });
      if (current.calibrationVersion !== proof.calibrationVersion || current.projectionSeq !== proof.projectionSeq)
        throw new ConflictException('Measurement configuration changed; retry discovery');
      const currentHolder = holderFor(change.measurementBindingIds);
      if (!currentHolder) throw new ConflictException('Measurement commissioning scope changed; retry discovery');
      const request = { tenantId, registryId, holder: currentHolder, ...change };
      const countingOnly = change.measurementBindingIds.every(id => counting.has(id));
      const authority = { version: 1 as const, principalType: 'device_identity_reconciler' as const,
        publisherId, action: change.action, calibrationVersion: proof.calibrationVersion, projectionSeq: proof.projectionSeq,
        ...(!countingOnly && { requiresCommissioningScope: true as const }) };
      const commandId = 'reconcile:' + createHash('sha256').update(measurementWorkCanonical({ request, authority })).digest('hex');
      await this.store.transitionMeasurementWork({ ...request, commandId }, authority, credential,
        await this.store.currentMeasurementCommercialAuthority(tenantId, countingOnly));
    }
    const reply = await this.cameraMeasurementWorkSnapshot(scope, undefined, proof);
    const after = await this.topology.discoverMeasurementWork(tenantId, registryId);
    if (measurementWorkCanonical(proof) !== measurementWorkCanonical(after))
      throw new ConflictException('Measurement configuration changed; retry discovery');
    return MeasurementRuntimeWorkReplySchema.parse({ data: {
      session: created.data, work: { ...reply.data, assignments: reply.data.assignments.map(row => {
        const authority = row.authority as { fence: MeasurementWorkFence } | undefined;
        if (!authority || (authority.fence.publisherId === publisherId &&
          authority.fence.installationRef === holder.installationRef && authority.fence.sessionEpoch === holder.sessionEpoch &&
          authority.fence.sourceInstanceId === sourceInstanceId)) return row;
        const { authority: _authority, ...rest } = row;
        return { ...rest, status: 'unavailable' };
      }) },
    } });
  }

  private async assertCountingTenant(tenantId: string) {
    if (!this.measurementTenant) throw new ServiceUnavailableException('Measurement tenant authorization unavailable');
    try { await this.measurementTenant.assertCountingTenant(tenantId); }
    catch { this.deny(); }
  }

  private async assertSoleCameraSender(tenantId: string, publisherId: string,
    proof: { registryId: string; cameraRef: string; connectorAgentId: string }) {
    const clients = await this.store.listMeasurementCameraClients(tenantId, proof.connectorAgentId, proof.cameraRef);
    let selected: string | undefined;
    for (const client of clients) {
      const id = String(client.clientId);
      const binding = client.topologySyncBinding as JsonRecord;
      const connector = await this.store.getDevice(tenantId, String(binding.connectorDeviceId));
      if (!connector || connector.status !== 'active' || !Array.isArray(connector.cameras) ||
          !connector.cameras.some(row => record(row) && row.cameraId === proof.cameraRef && row.agentId === proof.connectorAgentId)) continue;
      const cert = await this.store.getActiveCertificate(tenantId, 'service_client', id);
      if (!cert || cert.revokedAt || !(Date.parse(String(cert.validFrom)) <= Date.now()) || !(Date.parse(String(cert.validTo)) > Date.now())) continue;
      if (!await this.measurementIam!.allowsCamera(tenantId, id, proof.registryId)) continue;
      if (selected) throw new ConflictException('Multiple eligible measurement senders; resolve camera scope in Service clients');
      selected = id;
    }
    if (selected !== publisherId) this.deny();
  }

  /** Only the authorized owner registry lifecycle calls this; never expose it to measurement credentials. */
  async transitionMeasurementWork(input: unknown, trustedLifecycleAuthority: unknown) {
    const parsed = MeasurementWorkTransitionSchema.safeParse(input);
    const v2 = MeasurementWorkLifecycleAuthorityV2Schema.safeParse(trustedLifecycleAuthority);
    const v1 = MeasurementWorkLifecycleAuthoritySchema.safeParse(trustedLifecycleAuthority);
    if (!parsed.success) throw new BadRequestException('Invalid measurement work transition');
    if (v2.success ? v2.data.action !== parsed.data.action : !v1.success || !['grant','renew','takeover'].includes(parsed.data.action)) this.deny();
    const request = parsed.data, authority = v2.success ? v2.data : v1.success ? v1.data : this.deny();
    if (!authority.allowedRegistryIds.includes(request.registryId)) this.deny();
    let credential: Awaited<ReturnType<AiWorkerAuthorityService['currentMeasurementGrant']>> | undefined;
    if (request.holder) {
      credential = await this.currentMeasurementGrant(request.tenantId, request.holder.publisherId);
      if (credential.assignment.state !== 'active' || credential.grant.installationRef !== request.holder.installationRef ||
        credential.grant.sessionEpoch !== request.holder.sessionEpoch || (credential.commissioned && credential.sourceInstanceId !== request.holder.sourceInstanceId) || Date.parse(request.holder.expiresAt) > Date.parse(String(credential.certificate.validTo))) this.deny();
    }
    if (!request.holder) return { data: await this.store.transitionMeasurementWork(request, authority) };
    // Published binding/camera proof is an owner RPC, not a caller assertion or Forensics grant.
    const proof = MeasurementWorkTopologyProofSchema.parse(await this.topology.validateMeasurementWork(request));
    if (proof.tenantId !== request.tenantId || proof.registryId !== request.registryId ||
      JSON.stringify(proof.measurementBindingIds) !== JSON.stringify(request.measurementBindingIds)) this.deny();
    if (credential) await this.assertMeasurementScope(credential, proof, request.measurementBindingIds);
    return { data: await this.store.transitionMeasurementWork(request, authority, credential, request.holder ? await this.store.currentMeasurementCommercialAuthority(request.tenantId) : undefined) };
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
    const current = await this.currentMeasurementGrant(request.tenantId, request.publisherId);
    if (current.assignment.state !== 'active' || current.grant.installationRef !== request.installationRef || current.grant.sessionEpoch !== request.sessionEpoch || (current.commissioned && current.sourceInstanceId !== request.sourceInstanceId)) this.deny();
    const row = await this.store.getAuthorizedMeasurementWork(request.tenantId, request.registryId, request.assignmentId);
    if (row?.reconciliation) await this.assertCountingTenant(request.tenantId);
    const parsedFence = MeasurementWorkFenceSchema.safeParse(row?.effective);
    if (!parsedFence.success) this.deny();
    const fence: MeasurementWorkFence = parsedFence.data;
    if (fence.state !== 'active' || Date.parse(fence.expiresAt) <= Date.now() ||
      fence.publisherId !== request.publisherId || fence.installationRef !== request.installationRef ||
      fence.sessionEpoch !== request.sessionEpoch || fence.sourceInstanceId !== request.sourceInstanceId ||
      JSON.stringify(fence.measurementBindingIds) !== JSON.stringify(request.measurementBindingIds)) this.deny();
    const proof = MeasurementWorkTopologyProofSchema.parse(await this.topology.validateMeasurementWork(request));
    if (proof.tenantId !== request.tenantId || proof.registryId !== request.registryId ||
      JSON.stringify(proof.measurementBindingIds) !== JSON.stringify(request.measurementBindingIds)) this.deny();
    if (row?.reconciliation) {
      const issued = await this.topology.discoverMeasurementWork(request.tenantId, request.registryId);
      const eligibleBindingIds = issued.eligibleBindingIds ?? issued.countingBindingIds;
      if (issued.calibrationVersion !== proof.calibrationVersion || issued.projectionSeq !== proof.projectionSeq ||
          !fence.measurementBindingIds.every(id => eligibleBindingIds.includes(id))) this.deny();
      if (fence.measurementBindingIds.some(id => !issued.countingBindingIds.includes(id)) &&
          (!row.effectiveCommercialAuthority || row.effectiveAdmission === 'camera_counting_v1')) this.deny();
    }
    await this.assertMeasurementScope(current, proof, fence.measurementBindingIds);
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
    if (Object.prototype.hasOwnProperty.call(current.client, 'measurementRuntimeSession')) this.deny();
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

  private async cameraMeasurementWorkSnapshot(input:unknown,prefetched?:{rows:JsonRecord[];hasRetainedMembership:boolean;legacyEligible:boolean},
    discovered?: Awaited<ReturnType<TopologyIdentityDependenciesClient['discoverMeasurementWork']>>) {
    const parsed = CameraMeasurementWorkSnapshotRequestSchema.safeParse(input);
    if (!parsed.success) throw new BadRequestException('Invalid measurement camera scope');
    const scope = parsed.data, {tenantId,registryId}=scope;
    const proof = discovered ?? MeasurementWorkTopologyProofSchema.parse(await this.topology.validateMeasurementWork(scope,true));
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
        if (row.reconciliation) {
          await this.assertCountingTenant(tenantId);
          const currentProjection = discovered ?? await this.topology.discoverMeasurementWork(tenantId, registryId);
          const eligibleBindingIds = currentProjection.eligibleBindingIds ?? currentProjection.countingBindingIds;
          if (currentProjection.calibrationVersion !== proof.calibrationVersion ||
              currentProjection.projectionSeq !== proof.projectionSeq ||
              !fence.measurementBindingIds.every(id => eligibleBindingIds.includes(id))) this.deny();
          if (fence.measurementBindingIds.some(id => !currentProjection.countingBindingIds.includes(id)) &&
              (!row.effectiveCommercialAuthority || row.effectiveAdmission === 'camera_counting_v1')) this.deny();
        }
        const current=await this.currentMeasurementGrant(tenantId,fence.publisherId);
        if (current.assignment.state!=='active' || current.grant.installationRef!==fence.installationRef || current.grant.sessionEpoch!==fence.sessionEpoch ||
          (current.commissioned && current.sourceInstanceId !== fence.sourceInstanceId) || fence.measurementBindingIds.some(id=>!scope.measurementBindingIds.includes(id))) this.deny();
        await this.assertMeasurementScope(current,proof,fence.measurementBindingIds);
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
    if (request.allowUnassigned && !candidateIds.length) return { data: null };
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
          const delivery = AiClientDeliverySettingsSchema.safeParse(current.client.aiDelivery);
          matches.push({
          tenantId: request.tenantId,
          serviceClientId: current.grant.association.serviceClientId,
          connectorAgentId: current.grant.association.connectorAgentId,
          associationVersion: current.grant.association.associationVersion,
            ...(delivery.success ? { aiDelivery: delivery.data, aiDeliveryVersion: current.client.aiDeliveryVersion } : {}),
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
      if (notice.kind === 'ai.jobs.available' &&
          (await this.store.getServiceClient(tenantId, notice.serviceClientId))?.aiDelivery !== undefined)
        return { data: { authorized: false } };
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
    if (!client || client.aiDelivery !== undefined) this.deny();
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

  async currentMeasurementHolder(tenantId: string, clientId: string, registryId: string, measurementBindingIds: string[], expiresAt: string) {
    const current = await this.currentMeasurementGrant(tenantId, clientId);
    if (!current.commissioned || !Number.isFinite(Date.parse(expiresAt)) || Date.parse(expiresAt) <= Date.now() || Date.parse(expiresAt) > Date.parse(String(current.certificate.validTo))) this.deny();
    const proof = MeasurementWorkTopologyProofSchema.parse(await this.topology.validateMeasurementWork({ tenantId, registryId, measurementBindingIds }));
    if (proof.tenantId !== tenantId || proof.registryId !== registryId || JSON.stringify(proof.measurementBindingIds) !== JSON.stringify(measurementBindingIds)) this.deny();
    await this.assertMeasurementScope(current, proof, measurementBindingIds);
    return { publisherId: clientId, installationRef: current.grant.installationRef, sessionEpoch: current.grant.sessionEpoch, sourceInstanceId: current.sourceInstanceId, expiresAt };
  }

  private async currentMeasurementGrant(tenantId: string, clientId: string) {
    const client = await this.store.getServiceClient(tenantId, clientId);
    if (!client || !Object.prototype.hasOwnProperty.call(client, 'measurementRuntimeSession')) {
      const legacy = await this.currentGrant(tenantId, clientId, undefined, 'ai_rule_measurements_ingest');
      if (Object.prototype.hasOwnProperty.call(legacy.client, 'measurementRuntimeSession')) this.deny();
      return { ...legacy, commissioned: false as const };
    }
    const session = client.measurementRuntimeSession, binding = client.topologySyncBinding;
    if (!record(session) || !record(binding) || client.tenantId !== tenantId || client.clientId !== clientId || client.adminStatus !== 'active' ||
        !Array.isArray(client.requestedPurposes) || !client.requestedPurposes.includes('ai_rule_measurements_ingest') ||
        session.state !== 'active' || typeof session.installationRef !== 'string' || !session.installationRef ||
        !Number.isSafeInteger(session.sessionEpoch) || Number(session.sessionEpoch) < 1 || typeof session.sourceInstanceId !== 'string' || !session.sourceInstanceId ||
        typeof session.certificateFingerprint !== 'string' || !session.certificateFingerprint ||
        typeof binding.connectorDeviceId !== 'string' || typeof binding.connectorAgentId !== 'string' || !Array.isArray(binding.cameraRefs) ||
        !binding.cameraRefs.length || !binding.cameraRefs.every(id => typeof id === 'string' && id.length > 0) ||
        session.connectorDeviceId !== binding.connectorDeviceId || session.connectorAgentId !== binding.connectorAgentId || session.associationVersion !== topologySyncVersion(client)) this.deny();
    const connector = await this.store.getDevice(tenantId, binding.connectorDeviceId as string);
    if (!connector || connector.tenantId !== tenantId || connector.deviceId !== binding.connectorDeviceId || connector.status !== 'active') this.deny();
    const certificate = await this.store.getActiveCertificate(tenantId, 'service_client', clientId);
    if (!certificate || certificate.tenantId !== tenantId || certificate.clientId !== clientId || certificate.revokedAt ||
        certificate.fingerprint !== session.certificateFingerprint || !(Date.parse(String(certificate.validFrom)) <= Date.now()) ||
        !(Date.parse(String(certificate.validTo)) > Date.now())) this.deny();
    return { commissioned: true as const, client, connector, certificate, sourceInstanceId: session.sourceInstanceId as string,
      assignment: { state: 'active' }, grant: { installationRef: session.installationRef as string,
        sessionEpoch: Number(session.sessionEpoch), connectorAgentId: binding.connectorAgentId as string,
        cameraRefs: binding.cameraRefs as unknown[] } };
  }

  private async assertMeasurementScope(current: Awaited<ReturnType<AiWorkerAuthorityService['currentMeasurementGrant']>>,
    proof: {registryId:string;cameraRef:string;connectorAgentId:string}, bindingIds: readonly string[]) {
    if (!current.commissioned) {
      if (!this.hasMeasurementCameraScope(current, proof, bindingIds)) this.deny();
      return;
    }
    const mappings = Array.isArray(current.connector.cameras) ? current.connector.cameras.filter(record) : [];
    if (current.grant.connectorAgentId !== proof.connectorAgentId ||
        !current.grant.cameraRefs.includes(proof.cameraRef) ||
        !mappings.some(row => row.cameraId === proof.cameraRef && row.agentId === proof.connectorAgentId)) this.deny();
    if (!this.measurementIam) this.deny();
    try { await this.measurementIam.assertCamera(String(current.client.tenantId), String(current.client.clientId), proof.registryId); }
    catch { this.deny(); }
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
