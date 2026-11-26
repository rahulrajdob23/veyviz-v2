import {ServiceUnavailableException} from '@nestjs/common';
import type {ClientSession,Connection,Model} from 'mongoose';
import {z} from 'zod';
import {ResolveGenericLedgerOpeningBodySchema,ResolveGenericLedgerOpeningResultSchema} from '@veyviz/contracts/dist/generic-staff-opening-v1';
import {AlertEntity} from '../models/alert.model';
import {AlertIncidentEntity} from '../models/alert-incident.model';
import {AlertTriageGenerationEntity} from '../models/alert-triage.model';
import {AlertsWorkspaceStore} from '../services/alerts-workspace.store';
import type {MongoNotificationSourceOwner} from '../notification-decisions/source-owner/notification-source-owner';
import {CatalogEventBindingSchema,CATALOG_EVENT_BINDING_KIND,validCatalogEventBinding} from '../notification-decisions/source-owner/catalog-event-binding';
import {SourceFactRecordSchema,SOURCE_FACT_KIND,sourceControlPolicyId} from '../notification-decisions/source-owner/notification-source-owner.contract';
import {GenericEventAdmissionReceiptSchema,GENERIC_EVENT_ADMISSION_KIND} from './response-policy-v2-generic-admission';
import {policyCatalogFenceScope,RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from './response-policy.store';
import {TICKETING_SOURCE_BINDING_KIND,ticketingSourceBindingKey} from './ticketing-group-routing-publication.owner';
import {policyHash} from './response-policy.contract';
import type {GenericCameraScopeProjection} from './response-policy-v2-generic-camera-authority';
import { isTestReplay } from '@veyviz/shared/dist/domain/operator-presentation';
import type { TicketingNativeOpeningOrigin } from './ticketing-native-opening.producer';
import type {AlertsMediaOwnerService} from '../services/media-owner.service';

const unavailable=()=>new ServiceUnavailableException('generic_incident_opening_unavailable');
const ref=z.string().min(1).max(200).refine(value=>value===value.trim()&&!/[\u0000-\u001f\u007f]/u.test(value));
type OpeningScope = {tenantId:string;incidentId:string;sourceActionableId:string;allowedCameraIds:string[]};

/** Ledger may read only the actual committed generic SOURCE; body fields are lookup keys, not evidence. */
export class ResponsePolicyV2GenericLedgerOpening {
  private readonly rows:Model<ResponsePolicyRecord>;
  private readonly alerts:Model<AlertEntity>;
  private readonly incidents:Model<AlertIncidentEntity>;
  private readonly generations:Model<AlertTriageGenerationEntity>;
  constructor(private readonly connection:Connection,private readonly workspace:AlertsWorkspaceStore,
    private readonly source:Pick<MongoNotificationSourceOwner,'readRetainedGenericInSession'>,private readonly camera:Pick<GenericCameraScopeProjection,'useCurrentInSession'>,
    private readonly media?:Pick<AlertsMediaOwnerService,'retainedSnapshotObjectKey'>){
    this.rows=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);this.alerts=connection.model<AlertEntity>(AlertEntity.name);
    this.incidents=connection.model<AlertIncidentEntity>(AlertIncidentEntity.name);this.generations=connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name);
    if(!workspace.sharesConnection(connection)||[this.rows,this.alerts,this.incidents,this.generations].some(model=>model.db!==connection))throw unavailable();
  }
  usesConnection(connection:Connection){return this.connection===connection&&this.workspace.sharesConnection(connection);}
  async resolve(input:OpeningScope){
    if(!ResolveGenericLedgerOpeningBodySchema.safeParse({incidentId:input.incidentId,sourceActionableId:input.sourceActionableId,allowedCameraIds:input.allowedCameraIds}).success||!ref.safeParse(input.tenantId).success)throw unavailable();
    return this.workspace.transaction(input.tenantId,session=>this.resolveInSession(session,input));
  }
  async resolveInSession(session:ClientSession,input:OpeningScope){
    return (await this.resolveRoutingSourceInSession(session,input)).result;
  }
  /** The producer and catalog revision are private Alerts owner facts, outside the legacy Ledger response. */
  async resolveRoutingSourceInSession(session:ClientSession,input:OpeningScope){
    return this.readInSession(session,input,true);
  }
  async resolveLegacyStaffOpeningInSession(session: ClientSession, input: OpeningScope) {
    const { result, source } = await this.resolveRoutingSourceInSession(session, input);
    // A retained V3 binding fences legacy assignment even when the V3 path is disabled or cannot verify current facts.
    if (await this.rows.exists({ tenantId: source.tenantId, policyId: policyCatalogFenceScope(source.tenantId).policyId,
      kind: TICKETING_SOURCE_BINDING_KIND, key: ticketingSourceBindingKey(source) }).session(session).exec())
      throw new ServiceUnavailableException('ticketing_v3_opening_required');
    return result;
  }
  /** Native provenance is supplied only by the exact retained V3 reservation owner. */
  async projectNativeOpeningInSession(session: ClientSession, origin: TicketingNativeOpeningOrigin, generation?: number) {
    if (!session.inTransaction() || Reflect.get(session, 'client') !== this.connection.getClient()) return null;
    const { tenantId, incidentId, registryId, siteId, openingEventId } = origin;
    const alert = await this.alerts.findOne({ tenantId, incidentId, id: openingEventId, cameraId: registryId, siteId })
      .session(session).lean().exec();
    if (!alert || isTestReplay(alert) || alert.ts !== origin.admission.occurredAtMs ||
        alert.incidentJournalRevision !== origin.incidentJournalRevision || alert.type !== origin.catalog.key) return null;
    const incident = await this.incidents.findOne({ tenantId, id: incidentId, cameraId: registryId, siteId,
      status: 'active', 'sourceEventIds.0': openingEventId }).session(session).lean().exec();
    if (!incident) return null;
    const fence = await this.generations.findOne({ tenantId }).session(session).lean().exec();
    if (!fence || fence.purgedAt || !Number.isSafeInteger(fence.generation) || fence.generation < 0 ||
        (generation !== undefined && fence.generation < generation)) return null;
    await this.camera.useCurrentInSession(session, tenantId, registryId, siteId);
    const snapshot = this.media?.retainedSnapshotObjectKey(alert, { tenantId, registryId });
    const result = ResolveGenericLedgerOpeningResultSchema.safeParse({
      version: 1, tenantId, workspaceGeneration: generation ?? fence.generation,
      opening: { sourceKind: 'generic_alert', incidentId, siteId, registryId,
        openingAlertId: openingEventId, sourceEventId: openingEventId, sourceActionableId: origin.decisionId,
        sourceActionableHash: origin.digest, admissionDigest: policyHash(['ticket-native-admission-v3', origin.admission]),
        catalogBindingDigest: policyHash(['ticket-native-catalog-v3', tenantId, siteId, registryId, openingEventId, origin.catalog]) },
      display: { typeKey: origin.catalog.key, typeLabel: alert.typeLabel?.trim() || alert.type, category: alert.category,
        severity: alert.severity, occurredAtMs: origin.admission.occurredAtMs, receivedAtMs: origin.admission.receivedAtMs,
        timeAssurance: origin.admission.assurance },
      evidence: snapshot ? { available: true, refs: { snapshotObjectId: snapshot } }
        : { available: false, reason: 'source_media_unavailable' },
    });
    return result.success ? result.data : null;
  }
  /** Historical projection only: this never grants authority for a new task effect. */
  async resolveRetainedInSession(session:ClientSession,input:OpeningScope){
    return (await this.readInSession(session,input,false)).result;
  }
  private async readInSession(session:ClientSession,input:OpeningScope,requireCurrent:boolean){
    const scope=ResolveGenericLedgerOpeningBodySchema.safeParse({incidentId:input.incidentId,sourceActionableId:input.sourceActionableId,allowedCameraIds:input.allowedCameraIds});
    if(!scope.success||!ref.safeParse(input.tenantId).success||!ref.safeParse(input.sourceActionableId).success||
      !session.inTransaction()||Reflect.get(session,'client')!==this.connection.getClient())throw unavailable();
      const partition={tenantId:input.tenantId,policyId:sourceControlPolicyId(input.tenantId)};
      const receiptRow=await this.rows.findOne({...partition,kind:GENERIC_EVENT_ADMISSION_KIND,key:input.sourceActionableId}).session(session).lean().exec();
      const receipt=GenericEventAdmissionReceiptSchema.safeParse(receiptRow?.data);
      if(!receipt.success||receipt.data.incidentId!==scope.data.incidentId||receipt.data.reference.id!==input.sourceActionableId||
        receipt.data.reference.kind!=='source_actionable'||receipt.data.admission.tenantId!==input.tenantId||
        !scope.data.allowedCameraIds.includes(receipt.data.admission.registryId))throw unavailable();
      const reference=receipt.data.reference,source=await this.source.readRetainedGenericInSession(session,reference);
      if(!source||source.incidentId!==scope.data.incidentId||source.eventId!==receipt.data.admission.eventId||source.registryId!==receipt.data.admission.registryId)throw unavailable();
      const rawFact=await this.rows.findOne({...partition,kind:SOURCE_FACT_KIND,key:source.id}).session(session).lean().exec();
      const rawBinding=await this.rows.findOne({...partition,kind:CATALOG_EVENT_BINDING_KIND,key:source.id}).session(session).lean().exec();
      const alerts=await this.alerts.find({tenantId:input.tenantId,id:source.eventId,incidentId:source.incidentId,cameraId:source.registryId}).limit(2).session(session).lean().exec();
      const incidents=await this.incidents.find({tenantId:input.tenantId,id:source.incidentId,cameraId:source.registryId}).limit(2).session(session).lean().exec();
      const fence=await this.generations.findOne({tenantId:input.tenantId}).session(session).lean().exec();
      const fact=SourceFactRecordSchema.safeParse(rawFact?.data),binding=CatalogEventBindingSchema.safeParse(rawBinding?.data);
      if(!fact.success||!binding.success||alerts.length!==1||incidents.length!==1||!fence||fence.purgedAt||
        !Number.isSafeInteger(fence.generation)||fence.generation<0||policyHash(fact.data.fact)!==policyHash(source)||
        binding.data.digest!==receipt.data.catalogBindingHash)throw unavailable();
      const alert=alerts[0];
      if(typeof alert.siteId!=='string'||typeof alert.category!=='string'||!Number.isSafeInteger(alert.incidentJournalRevision)||
        !validCatalogEventBinding(binding.data,fact.data,{tenantId:input.tenantId,registryId:source.registryId,siteId:alert.siteId,eventId:source.eventId,
          incidentId:source.incidentId,typeKey:alert.type,category:alert.category,sourceRevision:alert.incidentJournalRevision!,occurredAt:alert.ts,severity:alert.severity,
          agentId:alert.agentId,floorId:alert.floorId,zoneId:alert.zoneId}))throw unavailable();
      if(requireCurrent)await this.camera.useCurrentInSession(session,input.tenantId,source.registryId,alert.siteId);
      const typeLabel=alert.typeLabel?.trim()||alert.type;
      if(!typeLabel||typeLabel.length>200||alert.ts!==receipt.data.admission.occurredAtMs)throw unavailable();
      const snapshot=this.media?.retainedSnapshotObjectKey(alert,{tenantId:input.tenantId,registryId:source.registryId});
      const result=ResolveGenericLedgerOpeningResultSchema.parse({version:1 as const,tenantId:input.tenantId,workspaceGeneration:fence.generation,opening:{sourceKind:'generic_alert' as const,
        incidentId:source.incidentId,siteId:alert.siteId,registryId:source.registryId,openingAlertId:source.eventId,sourceEventId:source.eventId,
        sourceActionableId:source.id,sourceActionableHash:reference.hash,admissionDigest:receipt.data.digest,catalogBindingDigest:binding.data.digest},
        display:{typeKey:source.typeKey,typeLabel,category:alert.category,severity:source.severity,occurredAtMs:receipt.data.admission.occurredAtMs,
          receivedAtMs:receipt.data.admission.receivedAtMs,timeAssurance:receipt.data.admission.assurance},
        evidence:snapshot?{available:true,refs:{snapshotObjectId:snapshot}}:{available:false,reason:'source_media_unavailable'}});
      return {result,source:{tenantId:input.tenantId,siteId:alert.siteId,registryId:source.registryId,alertTypeKey:source.typeKey,
        alertTypeRevision:binding.data.catalogSemanticRevision,principalId:receipt.data.admission.principalId}};
  }
}
