import { MeasurementWorkLifecycleAuthorityV2Schema, type MeasurementWorkLifecycleAuthorityV2,
  MeasurementWorkReconciliationAuthorityV1Schema, type MeasurementWorkReconciliationAuthorityV1 } from '@veyviz/contracts/dist/measurement-work-lifecycle-v2';
import { measurementCommissioningAllows } from '@veyviz/contracts/dist/measurement-ai-plan-v1';
import { BadRequestException, ConflictException, ServiceUnavailableException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { MeasurementWorkInstallSchema, MeasurementWorkTransitionSchema, MeasurementWorkFenceSchema, MeasurementWorkLifecycleAuthoritySchema, measurementWorkCanonical,
  type MeasurementWorkFence, type MeasurementWorkInstall, type MeasurementWorkLifecycleAuthority,
  type MeasurementWorkTransition, MeasurementWorkHolderSchema } from '@veyviz/contracts/dist/ai-measurement-work-v1';
import {
  MeasurementPlanControlInstallSchema, MeasurementPlanControlAckSchema, MeasurementPlanControlFenceSchema,
  MeasurementPlanControlAcceptedReceiptSchema,
  MeasurementCommercialAuthoritySchema, MeasurementPlanWorkInstallV2Schema, MeasurementPlanWorkAckV2Schema,
  type MeasurementCommercialAuthority, type MeasurementPlanWorkInstallV2,
} from '@veyviz/contracts/dist/measurement-plan-control-v1';
import { assignmentVersion, auditAssignment } from '../domain/service-client-ai-assignment';
import { RuntimeProjectionIntentReadSchema, RuntimeProjectionIntentReadResponseSchema,
  MeasurementWorkDestinationAcksSchema, MeasurementPlanDestinationAcksSchema } from '@veyviz/contracts/dist/runtime-projection-intent-v1';
import type { AiRequestAssignmentResolve } from '@veyviz/contracts';
import type { z } from 'zod';
import { AiClientDeliveryChangeSchema, AiClientDeliveryFamilySchema, AiClientDeliverySettingsSchema,
  type AiClientNoticeRecord, type AiClientProjectionApplied } from '@veyviz/contracts';
import type { PoolClient, QueryResultRow } from 'pg';
import { DeviceIdentityPostgresService } from './device-identity-postgres.service';

export type IdentitySubjectKind = 'device' | 'service_client';
export type JsonRecord = Record<string, unknown>;

function topologySyncAccessState(client: JsonRecord | undefined) {
  const purposes = Array.isArray(client?.requestedPurposes) ? client.requestedPurposes : [];
  return {
    active: client?.adminStatus === 'active',
    topologySync: purposes.includes('topology_sync'),
    calibrationReadiness: purposes.includes('calibration_readiness'),
  };
}

function nextTopologySyncAssociationVersion(current: JsonRecord, next: JsonRecord) {
  const rawVersion = current.topologySyncAssociationVersion;
  const version =
    Number.isSafeInteger(rawVersion) && Number(rawVersion) > 0 ? Number(rawVersion) : 1;
  const before = topologySyncAccessState(current);
  const after = topologySyncAccessState(next);
  const changed =
    before.active !== after.active ||
    before.topologySync !== after.topologySync ||
    before.calibrationReadiness !== after.calibrationReadiness;
  if (!changed) return version;
  if (version >= Number.MAX_SAFE_INTEGER)
    throw new ConflictException('topology sync association version exhausted');
  return version + 1;
}

type DocumentRow = QueryResultRow & { document: JsonRecord };
export type MeasurementWorkDelivery = MeasurementWorkInstall | MeasurementPlanWorkInstallV2;
export type CurrentMeasurementPlanIntent = (tenantId: string, authorityEventId: string) => Promise<unknown>;

function measurementCredentialState(client: JsonRecord | undefined) {
  const session = client?.measurementRuntimeSession as JsonRecord | undefined;
  if (!session || typeof session !== 'object' || Array.isArray(session)) return client;
  const { requestReceipts: _receipts, ...authority } = session;
  return { ...client, measurementRuntimeSession: authority };
}

const RETAINED_MEASUREMENT_HOLDER = `(document->'desired'->>'state'='active'
  or (document->'effective'->>'state'='active' and document->>'certificateWithdrawal' is not null))`;

type CertificateRow = DocumentRow & { revoked_at?: Date | null };
type AuthorityRow = QueryResultRow & {
  cert_pem: string;
  key_pem: string;
  issuer_common_name: string;
};

type CertificateInsert = {
  tenantId: string;
  kind: IdentitySubjectKind;
  subjectId: string;
  serial: string;
  document: JsonRecord;
};

// Params: $1 tenant_id, $2 event_id, $3 action. One tenant has at most one pending
// projection row; re-scheduling resets the whole failure/lease state.
const RUNTIME_PROJECTION_UPSERT_SQL = `insert into device_identity_runtime_projection_outbox
         (tenant_id, event_id, action, status, attempts, next_attempt_at, lease_until,
          last_attempt_at, last_failure_at, last_failure_reason, delivered_at)
       values ($1, $2, $3, 'pending', 0, now(), null, null, null, null, null)
       on conflict (tenant_id) do update
       set event_id = excluded.event_id,
           action = excluded.action,
           status = 'pending',
           attempts = 0,
           next_attempt_at = now(),
           lease_until = null,
           last_attempt_at = null,
           last_failure_at = null,
           last_failure_reason = null,
           delivered_at = null,
           updated_at = now()`;

export type RuntimeProjectionEvent = {
  tenantId: string;
  eventId: string;
  action: string;
  attempts: number;
};

@Injectable()
export class DeviceIdentityStore {
  constructor(private readonly db: DeviceIdentityPostgresService) {}


  private async lockMeasurementTenant(client: Pick<DeviceIdentityPostgresService, 'query'>, tenantId: string) {
    await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))',
      [measurementWorkCanonical(['measurement-plan', tenantId])]);
  }

  private async measurementPlanRow(client: Pick<DeviceIdentityPostgresService, 'query'>, tenantId: string, lock = false) {
    const result = await client.query<DocumentRow>('select document from device_identity_measurement_plan_control where tenant_id=$1' + (lock ? ' for update' : ''), [tenantId]);
    return result.rows[0]?.document;
  }

  private commercialAuthority(row: JsonRecord | undefined, tenantId: string, cameraCounting = false): MeasurementCommercialAuthority | undefined {
    const marker=process.env.MEASUREMENT_PLAN_FENCE_REQUIRED;
    if(marker!==undefined&&marker!=='false'&&marker!=='true')throw new ConflictException('Current commercial measurement admission is held');
    if (!row){if(marker==='true')throw new ConflictException('Current commercial measurement admission is held');return undefined;}
    const fence = MeasurementPlanControlFenceSchema.safeParse(row.effective);
    const install = MeasurementPlanControlInstallSchema.safeParse(row.install);
    if (row.pending !== false || row.admissionBlocked !== false || row.parkedWithdrawal || !fence.success ||
      fence.data.state !== 'enabled' || fence.data.tenantId !== tenantId || !install.success ||
      measurementWorkCanonical(fence.data) !== measurementWorkCanonical(install.data.fence) ||
      measurementWorkCanonical(row.desired) !== measurementWorkCanonical(fence.data) ||
      row.effectiveAuthorityEventId !== install.data.authorityEventId || row.effectivePayloadHash !== install.data.payloadHash)
      throw new ConflictException('Current commercial measurement admission is held');
    const { payloadHash, ...payload } = install.data;
    if (createHash('sha256').update(measurementWorkCanonical(payload)).digest('hex') !== payloadHash)
      throw new ConflictException('Current commercial measurement admission is held');
    const decision = fence.data.decision;
    if (!cameraCounting && decision.status === 'eligible' && decision.reason === 'commissioning_grant' &&
        (Date.parse(decision.commissioning.issuedAt) > Date.now() || Date.parse(decision.commissioning.expiresAt) <= Date.now()))
      throw new ConflictException('Measurement commissioning admission is held');
    return MeasurementCommercialAuthoritySchema.parse({ version: 1, planGeneration: fence.data.planGeneration,
      authorityEventId: row.effectiveAuthorityEventId, payloadHash: row.effectivePayloadHash });
  }

  async getMeasurementPlanControl(tenantId: string) {
    return await this.measurementPlanRow(this.db, tenantId) ?? null;
  }

  /** Read an already committed command after a lost reply; this never authorizes or accepts work. */
  async readMeasurementPlanControlReceipt(input: unknown) {
    const install = MeasurementPlanControlInstallSchema.parse(input), { payloadHash, ...payload } = install;
    if (createHash('sha256').update(measurementWorkCanonical(payload)).digest('hex') !== payloadHash) return { data: null };
    const result = await this.db.query<DocumentRow>(
      'select document from device_identity_measurement_plan_commands where tenant_id=$1 and authority_event_id=$2 and payload_hash=$3',
      [install.fence.tenantId, install.authorityEventId, payloadHash]);
    const receipt = MeasurementPlanControlAcceptedReceiptSchema.safeParse(result.rows[0]?.document);
    if (!receipt.success || measurementWorkCanonical(receipt.data.install) !== measurementWorkCanonical(install)) return { data: null };
    return { data: receipt.data };
  }

  async readMeasurementPlanControlAck(tenantId: string) {
    const row = await this.measurementPlanRow(this.db, tenantId);
    const install = MeasurementPlanControlInstallSchema.safeParse(row?.install);
    if (!row || row.pending !== false || row.parkedWithdrawal || !install.success ||
      install.data.fence.tenantId !== tenantId ||
      row.admissionBlocked !== (install.data.fence.state !== 'enabled') ||
      measurementWorkCanonical(row.desired) !== measurementWorkCanonical(install.data.fence)) return { data: null };
    const ack = MeasurementPlanControlAckSchema.safeParse({ data: { version: 1,
      authorityEventId: row.effectiveAuthorityEventId, payloadHash: row.effectivePayloadHash, fence: row.effective } });
    const { expectedGeneration: _expectedGeneration, ...expected } = install.data;
    const { payloadHash, ...payload } = install.data;
    if (!ack.success || measurementWorkCanonical(ack.data.data) !== measurementWorkCanonical(expected) ||
      createHash('sha256').update(measurementWorkCanonical(payload)).digest('hex') !== payloadHash) return { data: null };
    return ack.data;
  }

  async currentMeasurementCommercialAuthority(tenantId: string, cameraCounting = false) {
    return this.commercialAuthority(await this.measurementPlanRow(this.db, tenantId), tenantId, cameraCounting);
  }

  /** The callback is a trusted owner port, never a request-body eligibility proof. No RPC under PG locks. */
  async acceptMeasurementPlanControl(input: unknown, resolveCurrentIntent: CurrentMeasurementPlanIntent) {
    const install = MeasurementPlanControlInstallSchema.parse(input), { payloadHash, ...payload } = install;
    if (createHash('sha256').update(measurementWorkCanonical(payload)).digest('hex') !== payloadHash)
      throw new BadRequestException('Measurement plan payload hash mismatch');
    if (typeof resolveCurrentIntent !== 'function') throw new ServiceUnavailableException('Current Tenancy measurement plan intent unavailable');
    let issued: unknown;
    try { issued = await resolveCurrentIntent(install.fence.tenantId, install.authorityEventId); }
    catch { throw new ServiceUnavailableException('Current Tenancy measurement plan intent unavailable'); }
    const verified = MeasurementPlanControlInstallSchema.safeParse(issued);
    if (!verified.success || measurementWorkCanonical(verified.data) !== measurementWorkCanonical(install))
      throw new ConflictException('Measurement plan differs from the current Tenancy-issued intent');
    return this.db.transaction(async client => {
      const tenantId = install.fence.tenantId;
      await this.lockMeasurementTenant(client, tenantId);
      const prior = await client.query<DocumentRow>('select document from device_identity_measurement_plan_commands where tenant_id=$1 and authority_event_id=$2', [tenantId, install.authorityEventId]);
      if (prior.rows[0]) {
        if (measurementWorkCanonical(prior.rows[0].document.install) !== measurementWorkCanonical(install))
          throw new ConflictException('Measurement plan authority event reused');
        return prior.rows[0].document;
      }
      const current = await this.measurementPlanRow(client, tenantId, true);
      const desired = current ? MeasurementPlanControlFenceSchema.parse(current.desired) : undefined;
      if (current && typeof current.pending !== 'boolean') throw new ConflictException('Stored commercial intent requires reconciliation');
      if ((desired?.planGeneration ?? 0) !== install.expectedGeneration)
        throw new ConflictException('Measurement plan generation changed');
      let document: JsonRecord, result = 'pending_writer_ack';
      if (current?.pending === true) {
        if (desired!.state !== 'enabled' || install.fence.state !== 'disabled' || current.parkedWithdrawal)
          throw new ConflictException('Exact measurement plan writer ACK is still pending');
        // Retain the issued in-flight envelope; a verified withdrawal closes admission immediately.
        document = { ...current, parkedWithdrawal: install, admissionBlocked: true };
        result = 'parked_pending_control_ack';
      } else {
        document = { desired: install.fence, install, effective: current?.effective ?? null,
          effectiveAuthorityEventId: current?.effectiveAuthorityEventId ?? null,
          effectivePayloadHash: current?.effectivePayloadHash ?? null, pending: true, admissionBlocked: true };
      }
      const receipt = { install, result, recordedAt: new Date().toISOString() };
      await client.query(`insert into device_identity_measurement_plan_control (tenant_id,document) values ($1,$2::jsonb)
        on conflict (tenant_id) do update set document=excluded.document,updated_at=now()`, [tenantId, JSON.stringify(document)]);
      await client.query('insert into device_identity_measurement_plan_commands (tenant_id,authority_event_id,payload_hash,document) values ($1,$2,$3,$4::jsonb)',
        [tenantId, install.authorityEventId, payloadHash, JSON.stringify(receipt)]);
      await this.scheduleRuntimeProjection(client, tenantId, 'device_identity.measurement_plan_control_changed.v1');
      return receipt;
    });
  }

  async listPendingMeasurementPlanControl(tenantId: string) {
    const row = await this.measurementPlanRow(this.db, tenantId);
    return row?.pending === true ? [MeasurementPlanControlInstallSchema.parse(row.install)] : [];
  }

  async acknowledgeMeasurementPlanControl(input: unknown) {
    const receipts = MeasurementPlanDestinationAcksSchema.parse(input);
    const ack = receipts.analytics.data;
    if (measurementWorkCanonical(receipts.alerts.data) !== measurementWorkCanonical(ack))
      throw new ConflictException('Alerts ACK does not match Analytics commercial ACK');
    return this.db.transaction(async client => {
      await this.lockMeasurementTenant(client, ack.fence.tenantId);
      const current = await this.measurementPlanRow(client, ack.fence.tenantId, true);
      const install = MeasurementPlanControlInstallSchema.safeParse(current?.install);
      if (!install.success || measurementWorkCanonical({ ...ack, expectedGeneration: install.data.expectedGeneration }) !== measurementWorkCanonical(install.data))
        throw new ConflictException('Writer ACK does not match the complete pending commercial intent');
      if (current!.pending === true) {
        const parked = current!.parkedWithdrawal ? MeasurementPlanControlInstallSchema.parse(current!.parkedWithdrawal) : undefined;
        const document: JsonRecord = { ...current, effective: ack.fence, effectiveAuthorityEventId: ack.authorityEventId,
          effectivePayloadHash: ack.payloadHash, destinationAcks: receipts, ...(parked ? { desired: parked.fence, install: parked } : {}),
          pending: !!parked, admissionBlocked: !!parked || ack.fence.state !== 'enabled' };
        delete document.parkedWithdrawal;
        await client.query('update device_identity_measurement_plan_control set document=$2::jsonb,updated_at=now() where tenant_id=$1',
          [ack.fence.tenantId, JSON.stringify(document)]);
      }
      return { data: ack };
    });
  }

  private assertCommercialInstall(install: MeasurementWorkDelivery, row: JsonRecord | undefined) {
    if (install.fence.state !== 'active') return;
    const cameraCounting = 'admission' in install && install.admission === 'camera_counting_v1';
    const current = this.commercialAuthority(row, install.fence.tenantId, cameraCounting);
    if (!cameraCounting) this.assertCommissioningScope(install.fence, row);
    if (!current) {
      if ('version' in install) throw new ConflictException('Commercial measurement authority has not been installed');
      return;
    }
    if (!('version' in install) || measurementWorkCanonical(install.commercialAuthority) !== measurementWorkCanonical(current))
      throw new ConflictException('Pending measurement work requires current commercial authority; reconciliation is held');
  }

  private assertCommissioningScope(fence: Pick<MeasurementWorkFence, 'tenantId' | 'registryId' | 'publisherId' | 'measurementBindingIds' | 'expiresAt'>, plan: JsonRecord | undefined) {
    if (!plan) return;
    const decision = MeasurementPlanControlFenceSchema.parse(plan.effective).decision;
    if (!measurementCommissioningAllows(decision, { tenantId: fence.tenantId, registryId: fence.registryId,
      clientId: fence.publisherId, measurementBindingIds: fence.measurementBindingIds, expiresAt: fence.expiresAt }))
      throw new ConflictException('Measurement commissioning scope denied');
  }

  async assertMeasurementWorkInstallAdmissible(install: MeasurementWorkDelivery) {
    this.assertCommercialInstall(install, await this.measurementPlanRow(this.db, install.fence.tenantId));
  }

  /** Immutable membership and retained tombstones prevent generation reset or arbitrary regrouping. */
  async transitionMeasurementWork(input: MeasurementWorkTransition, authority: MeasurementWorkLifecycleAuthority | MeasurementWorkLifecycleAuthorityV2 | MeasurementWorkReconciliationAuthorityV1,
    credential?: { client: JsonRecord; connector: JsonRecord; certificate: JsonRecord }, commercialInput?: unknown): Promise<JsonRecord> {
    const request = MeasurementWorkTransitionSchema.parse(input);
    const v2Authority = MeasurementWorkLifecycleAuthorityV2Schema.safeParse(authority);
    const v1Authority = MeasurementWorkLifecycleAuthoritySchema.safeParse(authority);
    const automated = MeasurementWorkReconciliationAuthorityV1Schema.safeParse(authority);
    const cameraCounting = automated.success && automated.data.requiresCommissioningScope !== true;
    if (automated.success
      ? !credential || automated.data.action !== request.action || automated.data.publisherId !== request.holder?.publisherId
      : v2Authority.success ? v2Authority.data.action !== request.action : !v1Authority.success || !['grant','renew','takeover'].includes(request.action))
      throw new ConflictException('Measurement work authority does not match the requested action');
    return this.db.transaction(async client => {
      await this.lockMeasurementTenant(client, request.tenantId);
      const plan = await this.measurementPlanRow(client, request.tenantId, true);
      const currentCommercial = request.holder ? this.commercialAuthority(plan, request.tenantId, cameraCounting) : undefined;
      let commercial: MeasurementCommercialAuthority | undefined;
      if (request.holder && plan) {
        if (!automated.success) {
          if (!v2Authority.success || !('planDecision' in v2Authority.data))
            throw new ConflictException('Current measurement plan decision is required');
          const completedInstall = MeasurementPlanControlInstallSchema.parse(plan.install);
          if (measurementWorkCanonical(v2Authority.data.planDecision) !== measurementWorkCanonical(completedInstall.fence.decision))
            throw new ConflictException('Current measurement plan decision changed');
        }
        if (!cameraCounting) this.assertCommissioningScope({ ...request, ...request.holder }, plan);
        commercial = MeasurementCommercialAuthoritySchema.parse(commercialInput);
        if (measurementWorkCanonical(commercial) !== measurementWorkCanonical(currentCommercial))
          throw new ConflictException('Measurement assignment requires current commercial authority');
      } else if (request.holder && (v2Authority.success || commercialInput !== undefined || (automated.success && !cameraCounting))) {
        throw new ConflictException('Commercial measurement authority has not been installed');
      }
      const commandAuthority = 'actorId' in authority ? { actorId: authority.actorId, reason: authority.reason } : { reconciliation: authority };
      const requestHash = createHash('sha256').update(measurementWorkCanonical(commercial
        ? { version: 2, request, ...commandAuthority, commercialAuthority: commercial }
        : { request, ...commandAuthority })).digest('hex');
      // A camera-scoped owner lock also serializes first assignment of previously absent membership rows.
      await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [measurementWorkCanonical([request.tenantId, request.registryId])]);
      if (automated.success) {
        const cutoff = await client.query('select 1 from device_identity_tenant_cutoffs where tenant_id=$1', [request.tenantId]);
        if (cutoff.rows.length) throw new ConflictException('Measurement tenant is unavailable');
        const otherHolder = await client.query(
          `select 1 from device_identity_measurement_work where tenant_id=$1 and registry_id=$2 and ${RETAINED_MEASUREMENT_HOLDER} and document->'desired'->>'publisherId'<>$3 limit 1`,
          [request.tenantId, request.registryId, automated.data.publisherId],
        );
        if (otherHolder.rows.length) throw new ConflictException('The camera already has a different measurement holder');
      }
      if (credential) {
        const connector = await client.query<DocumentRow>('select document from device_identity_devices where tenant_id=$1 and device_id=$2 for share', [request.tenantId, credential.connector.deviceId]);
        const certificates = await client.query<DocumentRow>('select document from device_identity_service_client_certificates where tenant_id=$1 and client_id=$2 and revoked_at is null for share', [request.tenantId, request.holder!.publisherId]);
        const current = await client.query<DocumentRow>('select document from device_identity_service_clients where tenant_id=$1 and client_id=$2 for share', [request.tenantId, request.holder!.publisherId]);
        if (measurementWorkCanonical(measurementCredentialState(current.rows[0]?.document)) !==
          measurementWorkCanonical(measurementCredentialState(credential.client)) ||
          measurementWorkCanonical(connector.rows[0]?.document) !== measurementWorkCanonical(credential.connector) ||
          !certificates.rows.some(row => measurementWorkCanonical(row.document) === measurementWorkCanonical(credential.certificate)) ||
          Date.parse(String(credential.certificate.validTo)) <= Date.now()) throw new ConflictException('Measurement credential changed; reauthorize assignment');
      }
      const prior = await client.query<DocumentRow>('select document from device_identity_measurement_work_commands where tenant_id=$1 and command_id=$2', [request.tenantId, request.commandId]);
      if (prior.rows[0]) {
        if (prior.rows[0].document.requestHash !== requestHash) throw new ConflictException('Measurement command ID reused');
        return prior.rows[0].document;
      }
      const result = await client.query<DocumentRow>('select document from device_identity_measurement_work where tenant_id=$1 and registry_id=$2 and assignment_id=$3 for update', [request.tenantId, request.registryId, request.assignmentId]);
      const current = result.rows[0]?.document;
      const desired = current?.desired as MeasurementWorkFence | undefined;
      const effective = current?.effective as MeasurementWorkFence | undefined;
      if (current?.pending === true) throw new ConflictException('Exact writer ACK is still pending');
      if (automated.success && request.action === 'takeover') {
        const withdrawal = current && effective?.publisherId !== automated.data.publisherId &&
          await this.canTakeOverCertificateWithdrawal(current, client);
        if (!withdrawal && (!current ||
          !await this.canRecoverAutomaticMeasurementWork(current, request.holder!, credential!.client, client)))
          throw new ConflictException('Automatic takeover requires acknowledged certificate withdrawal or recoverable counting work');
      }
      if (current?.certificateWithdrawal && request.action === 'renew')
        throw new ConflictException('Measurement holder certificate was withdrawn');
      if (request.action === 'renew' && commercial &&
        measurementWorkCanonical((current?.install as MeasurementPlanWorkInstallV2 | undefined)?.commercialAuthority) !== measurementWorkCanonical(commercial))
        throw new ConflictException('Commercial generation changed; a new bundle work generation is required');
      if (desired && measurementWorkCanonical(desired.measurementBindingIds) !== measurementWorkCanonical(request.measurementBindingIds)) throw new ConflictException('Assignment bundle is immutable');
      if (request.action === 'grant') {
        if (current) throw new ConflictException('Historical assignment requires takeover with its retained generation');
        const overlap = await client.query('select assignment_id from device_identity_measurement_work_members where tenant_id=$1 and registry_id=$2 and measurement_binding_id=any($3::text[]) limit 1', [request.tenantId, request.registryId, request.measurementBindingIds]);
        if (overlap.rows.length) throw new ConflictException('Historical binding membership requires reconciliation');
      } else if (!effective || effective.workGeneration !== request.expectedGeneration) throw new ConflictException('Measurement assignment generation changed');
      if (request.action === 'expire' && Date.parse(effective!.expiresAt) > Date.now()) throw new ConflictException('Measurement assignment is not due');
      if (request.action === 'renew' && (effective!.state !== 'active' || Date.parse(effective!.expiresAt) <= Date.now() ||
        ['publisherId', 'installationRef', 'sessionEpoch', 'sourceInstanceId'].some(key => (effective as any)[key] !== (request.holder as any)[key]) ||
        Date.parse(request.holder!.expiresAt) <= Date.parse(effective!.expiresAt))) throw new ConflictException('Renew requires the same unexpired holder and an expiry extension');
      const workGeneration = request.action === 'renew' ? effective!.workGeneration : (effective?.workGeneration ?? 0) + 1;
      if (!Number.isSafeInteger(workGeneration)) throw new ConflictException('Measurement generation exhausted');
      const holder = request.holder ?? effective!;
      if (request.holder && Date.parse(request.holder.expiresAt) <= Date.now()) throw new ConflictException('Measurement lease must expire in the future');
      const fence: MeasurementWorkFence = { tenantId: request.tenantId, registryId: request.registryId, assignmentId: request.assignmentId,
        measurementBindingIds: request.measurementBindingIds, publisherId: holder.publisherId, installationRef: holder.installationRef,
        sessionEpoch: holder.sessionEpoch, sourceInstanceId: holder.sourceInstanceId, expiresAt: holder.expiresAt, workGeneration,
        state: request.action === 'revoke' || request.action === 'expire' ? 'revoked' : 'active' };
      const authorityEventId = this.newId();
      const payload = commercial ? { version: 2 as const, authorityEventId, expectedGeneration: request.expectedGeneration, fence, commercialAuthority: commercial,
        ...(cameraCounting ? { admission: 'camera_counting_v1' as const } : {}) }
        : { authorityEventId, expectedGeneration: request.expectedGeneration, fence };
      const payloadHash = createHash('sha256').update(measurementWorkCanonical(payload)).digest('hex');
      const install: MeasurementWorkDelivery = commercial
        ? MeasurementPlanWorkInstallV2Schema.parse({ ...payload, payloadHash }) : { ...payload, payloadHash };
      const receipt = { requestHash, request, authority, install, result: 'pending_writer_ack', recordedAt: new Date().toISOString() };
      const document = { desired: fence, effective: effective ?? null, effectiveAuthorityEventId: current?.effectiveAuthorityEventId ?? null, effectiveCommercialAuthority: current?.effectiveCommercialAuthority ?? null, pending: true, install,
        ...(automated.success ? { reconciliation: automated.data } : current?.reconciliation ? { reconciliation: current.reconciliation } : {}) };
      await client.query(`insert into device_identity_measurement_work (tenant_id,registry_id,assignment_id,document) values ($1,$2,$3,$4::jsonb)
        on conflict (tenant_id,registry_id,assignment_id) do update set document=excluded.document,updated_at=now()`, [request.tenantId, request.registryId, request.assignmentId, JSON.stringify(document)]);
      if (!current) for (const binding of request.measurementBindingIds) await client.query('insert into device_identity_measurement_work_members (tenant_id,registry_id,measurement_binding_id,assignment_id) values ($1,$2,$3,$4)', [request.tenantId, request.registryId, binding, request.assignmentId]);
      await client.query('insert into device_identity_measurement_work_commands (tenant_id,command_id,document) values ($1,$2,$3::jsonb)', [request.tenantId, request.commandId, JSON.stringify(receipt)]);
      await this.scheduleRuntimeProjection(client, request.tenantId, 'device_identity.measurement_work_changed.v1');
      return receipt;
    });
  }

  private assertEffectiveCommercial(row: JsonRecord, plan: JsonRecord | undefined) {
    const effective=MeasurementWorkFenceSchema.safeParse(row.effective);
    if(!effective.success || effective.data.state!=='active') return;
    const counting = row.effectiveAdmission === 'camera_counting_v1';
    const commercial = this.commercialAuthority(plan, effective.data.tenantId, counting);
    if (!counting) this.assertCommissioningScope(effective.data, plan);
    const actual=MeasurementCommercialAuthoritySchema.safeParse(row.effectiveCommercialAuthority);
    if(commercial ? !actual.success || measurementWorkCanonical(actual.data)!==measurementWorkCanonical(commercial) : row.effectiveCommercialAuthority!=null)
      throw new ConflictException('Effective measurement authority is not current');
  }

  async getAuthorizedMeasurementWork(tenantId: string, registryId: string, assignmentId: string) {
    return this.db.transaction(async client=>{
      await this.lockMeasurementTenant(client,tenantId);
      const plan=await this.measurementPlanRow(client,tenantId,true);
      const rows=await client.query<DocumentRow>('select document from device_identity_measurement_work where tenant_id=$1 and registry_id=$2 and assignment_id=$3 for share',[tenantId,registryId,assignmentId]);
      const row=rows.rows[0]?.document;
      if(row)this.assertEffectiveCommercial(row,plan);
      return row??null;
    });
  }

  async assertLegacyMeasurementScope(tenantId: string, registryId: string, measurementBindingIds: string[]) {
    return this.db.transaction(async client => {
      await this.lockMeasurementTenant(client,tenantId);
      if (this.commercialAuthority(await this.measurementPlanRow(client,tenantId,true),tenantId))
        throw new ConflictException('Legacy measurement authority is held');
      const result = measurementBindingIds.length === 0
        ? await client.query('select 1 from device_identity_measurement_work where tenant_id=$1 and registry_id=$2 limit 1',[tenantId,registryId])
        : await client.query('select 1 from device_identity_measurement_work_members where tenant_id=$1 and registry_id=$2 and measurement_binding_id=any($3::text[]) limit 1',[tenantId,registryId,measurementBindingIds]);
      if (result.rows.length) throw new ConflictException('Legacy measurement authority is held');
    });
  }

  async getMeasurementWork(tenantId: string, registryId: string, assignmentId: string) {
    const rows = await this.db.query<DocumentRow>('select document from device_identity_measurement_work where tenant_id=$1 and registry_id=$2 and assignment_id=$3', [tenantId, registryId, assignmentId]);
    return rows.rows[0]?.document ?? null;
  }

  async readRuntimeProjectionIntent(input: unknown) {
    const request = RuntimeProjectionIntentReadSchema.parse(input);
    const result = request.kind === 'work'
      ? await this.db.query<DocumentRow>(`select document from device_identity_measurement_work
          where tenant_id=$1 and registry_id=$2 and assignment_id=$3
          and not exists(select 1 from device_identity_tenant_cutoffs where tenant_id=$1)`,
          [request.tenantId, request.registryId, request.assignmentId])
      : await this.db.query<DocumentRow>(`select document from device_identity_measurement_plan_control
          where tenant_id=$1 and not exists(select 1 from device_identity_tenant_cutoffs where tenant_id=$1)`, [request.tenantId]);
    const current = result.rows[0]?.document;
    if (!current || (current.pending !== true && current.pending !== false)) return { data: null };
    const rawInstall = current?.install as Record<string, unknown> | undefined;
    const schema = request.kind === 'plan' ? MeasurementPlanControlInstallSchema
      : rawInstall?.version === 2 ? MeasurementPlanWorkInstallV2Schema : MeasurementWorkInstallSchema;
    const parsed = schema.safeParse(current?.install);
    if (!parsed.success || parsed.data.fence.tenantId !== request.tenantId ||
        parsed.data.authorityEventId !== request.authorityEventId || parsed.data.payloadHash !== request.payloadHash)
      return { data: null };
    if (request.kind === 'work' && (!('registryId' in parsed.data.fence) ||
        parsed.data.fence.registryId !== request.registryId || parsed.data.fence.assignmentId !== request.assignmentId))
      return { data: null };
    return RuntimeProjectionIntentReadResponseSchema.parse({ data: { kind: request.kind, install: parsed.data,
      disposition: current!.pending === true ? 'current_pending' : 'current_acknowledged' } });
  }

  async listMeasurementCameraClients(tenantId: string, agentId: string, cameraRef: string) {
    const result = await this.db.query<DocumentRow>(
      `select document from device_identity_service_clients where tenant_id=$1 and document->>'adminStatus'='active'
       and jsonb_exists(document->'requestedPurposes','ai_rule_measurements_ingest')
       and document->'topologySyncBinding'->>'connectorAgentId'=$2
       and jsonb_exists(document->'topologySyncBinding'->'cameraRefs',$3)
       order by client_id limit 65`, [tenantId, agentId, cameraRef],
    );
    if (result.rows.length > 64) throw new ConflictException('Measurement sender selection exceeds the camera limit');
    return result.rows.map(row => row.document);
  }

  async listMeasurementCameraHolders(tenantId: string, registryId: string) {
    const result = await this.db.query<{ publisher_id: string }>(
      `select distinct document->'desired'->>'publisherId' as publisher_id from device_identity_measurement_work where tenant_id=$1 and registry_id=$2 and ${RETAINED_MEASUREMENT_HOLDER} limit 2`,
      [tenantId, registryId],
    );
    return result.rows.map(row => row.publisher_id);
  }

  async listMeasurementWorkForCamera(tenantId: string, registryId: string, measurementBindingIds: string[]) {
    if (measurementBindingIds.length > 256) throw new BadRequestException('Current camera binding limit exceeded');
    const rows = await this.db.query<DocumentRow>(`select w.document from device_identity_measurement_work w
      join (select distinct assignment_id from device_identity_measurement_work_members
        where tenant_id=$1 and registry_id=$2 and measurement_binding_id=any($3::text[])) m on m.assignment_id=w.assignment_id
      where w.tenant_id=$1 and w.registry_id=$2 order by w.assignment_id limit 257`, [tenantId, registryId, measurementBindingIds]);
    return rows.rows.map(row => row.document);
  }

  async canTakeOverCertificateWithdrawal(row: JsonRecord, reader: Pick<DeviceIdentityPostgresService, 'query'> = this.db) {
    const effective = MeasurementWorkFenceSchema.safeParse(row.effective);
    if (row.pending !== false || !effective.success || effective.data.state !== 'revoked' ||
      measurementWorkCanonical(row.desired) !== measurementWorkCanonical(effective.data)) return false;
    if (row.certificateWithdrawal === 'reclaimable') return true;
    if (row.certificateWithdrawal !== 'manual') return false;
    const install = MeasurementWorkInstallSchema.safeParse(row.install);
    if (!install.success || measurementWorkCanonical(install.data.fence) !== measurementWorkCanonical(effective.data) ||
      install.data.expectedGeneration !== effective.data.workGeneration - 1) return false;

    // Legacy automatic installs carry their issuer in the immutable command, not on the writer install.
    const { tenantId, registryId, assignmentId, publisherId } = effective.data;
    const result = await reader.query<{ automatic: boolean }>(
      `select count(*)>0 and bool_and(coalesce(document->'authority'->>'principalType'='device_identity_reconciler',false)) as automatic
       from device_identity_measurement_work_commands where tenant_id=$1
       and document->'install'->'fence'->>'registryId'=$2
       and document->'install'->'fence'->>'assignmentId'=$3
       and document->'install'->'fence'->>'publisherId'=$4
       and document->'install'->'fence'->>'workGeneration'=$5
       and document->'install'->'fence'->>'state'='active'`,
      [tenantId, registryId, assignmentId, publisherId, String(install.data.expectedGeneration)]);
    return result.rows[0]?.automatic === true;
  }

  async canRecoverAutomaticMeasurementWork(row: JsonRecord, holder: z.infer<typeof MeasurementWorkHolderSchema>,
    credentialClient: JsonRecord, reader: Pick<DeviceIdentityPostgresService, 'query'> = this.db) {
    if (row.pending !== false || row.certificateWithdrawal) return false;
    const prior = MeasurementWorkFenceSchema.safeParse(row.effective);
    if (!prior.success || prior.data.state !== 'active' ||
        measurementWorkCanonical(row.desired) !== measurementWorkCanonical(prior.data)) return false;
    const fence = prior.data;
    if (fence.publisherId !== holder.publisherId || fence.installationRef !== holder.installationRef ||
        fence.sourceInstanceId !== holder.sourceInstanceId) return false;
    const session = credentialClient.measurementRuntimeSession as JsonRecord | undefined;
    if (session?.state !== 'active' || session.sessionEpoch !== holder.sessionEpoch ||
        session.installationRef !== holder.installationRef || session.sourceInstanceId !== holder.sourceInstanceId) return false;
    const recoveryFrom = session.recoveryFromEpoch;
    const advanced = typeof recoveryFrom === 'number' && recoveryFrom <= fence.sessionEpoch && fence.sessionEpoch < holder.sessionEpoch;
    const expired = fence.sessionEpoch === holder.sessionEpoch && Date.parse(fence.expiresAt) <= Date.now();
    if (!advanced && !expired) return false;

    const acks = MeasurementWorkDestinationAcksSchema.safeParse(row.destinationAcks);
    if (!acks.success) return false;
    const { analytics, alerts } = acks.data;
    const install = row.install as MeasurementWorkDelivery | undefined;
    if (!install || analytics.data.authorityEventId !== row.effectiveAuthorityEventId ||
        measurementWorkCanonical(analytics.data.fence) !== measurementWorkCanonical(fence) ||
        measurementWorkCanonical(analytics.data) !== measurementWorkCanonical(alerts.data) ||
        measurementWorkCanonical({ ...analytics.data, expectedGeneration: install.expectedGeneration }) !== measurementWorkCanonical(install)) return false;
    if ('version' in install && install.admission !== 'camera_counting_v1' &&
        MeasurementWorkReconciliationAuthorityV1Schema.safeParse(row.reconciliation).data?.requiresCommissioningScope !== true) return false;

    // A renewal can retain a human-issued generation. Confirm the full generation's issuer.
    const command = await reader.query<{ automatic: boolean }>(
      `select count(*) filter (where document->'install'=$5::jsonb)=1
         and bool_and(coalesce(document->'authority'->>'principalType'='device_identity_reconciler',false)) as automatic
       from device_identity_measurement_work_commands where tenant_id=$1
       and document->'install'->'fence'->>'registryId'=$2
       and document->'install'->'fence'->>'assignmentId'=$3
       and document->'install'->'fence'->>'workGeneration'=$4
       and document->'install'->'fence'->>'state'='active'`,
       [fence.tenantId, fence.registryId, fence.assignmentId, String(fence.workGeneration), JSON.stringify(install)]);
    return command.rows[0]?.automatic === true;
  }

  async listMeasurementWorkForScopes(tenantId:string,scopes:{registryId:string;measurementBindingIds:string[]}[]){
    if(scopes.length>128||scopes.reduce((sum,scope)=>sum+scope.measurementBindingIds.length,0)>4096)throw new BadRequestException('Snapshot batch exceeds owner bounds');
    return this.db.transaction(async client=>{
      await client.query('set transaction isolation level repeatable read');
      await this.lockMeasurementTenant(client,tenantId);
      const plan=await this.measurementPlanRow(client,tenantId,true);
      const commercial=this.commercialAuthority(plan,tenantId,true);
      const rows=await client.query<DocumentRow>(`with requested as (
        select r."registryId" as registry_id,jsonb_array_elements_text(r."measurementBindingIds") as measurement_binding_id
        from jsonb_to_recordset($2::jsonb) r("registryId" text,"measurementBindingIds" jsonb))
        select distinct w.registry_id,w.assignment_id,w.document from device_identity_measurement_work w
        join device_identity_measurement_work_members m on m.tenant_id=w.tenant_id and m.registry_id=w.registry_id and m.assignment_id=w.assignment_id
        join requested r on r.registry_id=m.registry_id and r.measurement_binding_id=m.measurement_binding_id
        where w.tenant_id=$1 order by w.registry_id,w.assignment_id limit 4097`,[tenantId,JSON.stringify(scopes)]);
      if(rows.rows.length>4096)throw new BadRequestException('Snapshot owner membership exceeds complete bound');
      for (const row of rows.rows) this.assertEffectiveCommercial(row.document, plan);
      const history=await client.query<{registry_id:string}>(`select r.registry_id from unnest($2::text[]) r(registry_id)
        where exists(select 1 from device_identity_measurement_work w where w.tenant_id=$1 and w.registry_id=r.registry_id limit 1)`,[tenantId,scopes.map(scope=>scope.registryId)]);
      const historyRegistryIds=history.rows.map(row=>row.registry_id);
      return {rows:rows.rows.map(row=>row.document),historyRegistryIds,legacyEligibleRegistryIds:commercial===undefined?scopes.map(scope=>scope.registryId).filter(id=>!historyRegistryIds.includes(id)):[]};
    });
  }

  async listPendingMeasurementWork(tenantId: string, limit = 100) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new BadRequestException('Invalid work projection limit');
    const rows = await this.db.query<DocumentRow>(`select document from device_identity_measurement_work where tenant_id=$1 and document->>'pending'='true' order by registry_id,assignment_id limit $2`, [tenantId, limit]);
    return rows.rows.map(row => row.document.install as MeasurementWorkDelivery);
  }

  async stageMeasurementCertificateWithdrawals(tenantId: string, limit: number) {
    const ready = `from device_identity_measurement_work where tenant_id=$1
      and document->>'certificateWithdrawal' is not null
      and document->'desired'->>'state'='active' and document->>'pending'='false'`;
    if (!(await this.db.query(`select 1 ${ready} limit 1`, [tenantId])).rows.length) return 0;
    return this.db.transaction(async client => {
      await this.lockMeasurementTenant(client, tenantId);
      const rows = await client.query<DocumentRow>(
        `select document ${ready} order by registry_id,assignment_id limit $2 for update`, [tenantId, limit]);
      for (const { document } of rows.rows) {
        const previous = MeasurementWorkFenceSchema.parse(document.effective);
        const fence = MeasurementWorkFenceSchema.parse({ ...previous, state: 'revoked', workGeneration: previous.workGeneration + 1 });
        const payload = { authorityEventId: this.newId(), expectedGeneration: previous.workGeneration, fence };
        const payloadHash = createHash('sha256').update(measurementWorkCanonical(payload)).digest('hex');
        const install = MeasurementWorkInstallSchema.parse({ ...payload, payloadHash });
        await client.query(`update device_identity_measurement_work set document=$4::jsonb,updated_at=now()
          where tenant_id=$1 and registry_id=$2 and assignment_id=$3`,
        [tenantId, fence.registryId, fence.assignmentId, JSON.stringify({ ...document, desired: fence, install, pending: true })]);
      }
      return rows.rows.length;
    });
  }

  async acknowledgeMeasurementWork(input: unknown) {
    const receipts = MeasurementWorkDestinationAcksSchema.parse(input);
    const ack = receipts.analytics.data;
    if (measurementWorkCanonical(receipts.alerts.data) !== measurementWorkCanonical(ack))
      throw new ConflictException('Alerts ACK does not match Analytics work ACK');
    const v2 = MeasurementPlanWorkAckV2Schema.safeParse(receipts.analytics);
    return this.db.transaction(async client => {
      const fence = ack.fence;
      await this.lockMeasurementTenant(client, fence.tenantId);
      const plan = await this.measurementPlanRow(client, fence.tenantId, true);
      await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [measurementWorkCanonical([fence.tenantId, fence.registryId])]);
      const result = await client.query<DocumentRow>('select document from device_identity_measurement_work where tenant_id=$1 and registry_id=$2 and assignment_id=$3 for update', [fence.tenantId, fence.registryId, fence.assignmentId]);
      const current = result.rows[0]?.document;
      const install = current?.install as MeasurementWorkDelivery | undefined;
      if (!install || measurementWorkCanonical({ ...ack, expectedGeneration: install.expectedGeneration }) !== measurementWorkCanonical(install))
        throw new ConflictException('Writer ACK does not match the complete pending intent');
      this.assertCommercialInstall(install, plan);
      if (current!.pending === true) await client.query('update device_identity_measurement_work set document=$4::jsonb,updated_at=now() where tenant_id=$1 and registry_id=$2 and assignment_id=$3',
        [fence.tenantId, fence.registryId, fence.assignmentId, JSON.stringify({ ...current, effective: fence, effectiveAuthorityEventId: ack.authorityEventId, effectiveCommercialAuthority: v2.success ? v2.data.data.commercialAuthority : null, effectiveAdmission: v2.success ? v2.data.data.admission : undefined, destinationAcks: receipts, pending: false })]);
      return { data: { authorityEventId: ack.authorityEventId, payloadHash: ack.payloadHash, fence } };
    });
  }

  async listDevices(tenantId: string, limit: number, offset = 0) {
    const rows = await this.db.query<DocumentRow>(
      `select document from device_identity_devices
       where tenant_id = $1 order by updated_at desc, device_id asc limit $2 offset $3`,
      [tenantId, limit, offset],
    );
    return rows.rows.map((row) => row.document);
  }

  async getDevice(tenantId: string, deviceId: string) {
    const row = await this.db.query<DocumentRow>(
      `select document from device_identity_devices where tenant_id = $1 and device_id = $2`,
      [tenantId, deviceId],
    );
    return row.rows[0]?.document ?? null;
  }

  async saveMeasurementRuntimeSession(input: {
    tenantId: string; clientId: string; requestId: string; sourceInstanceId: string;
    expectedSessionEpoch?: number; registryId?: string; certificateFingerprint: string;
    client: JsonRecord; connector: JsonRecord; certificate: JsonRecord;
  }) {
    return this.db.transaction(async runner => {
      const automatic = input.registryId !== undefined;
      if (automatic) {
        await this.lockMeasurementTenant(runner, input.tenantId);
        const cutoff = await runner.query('select 1 from device_identity_tenant_cutoffs where tenant_id=$1', [input.tenantId]);
        if (cutoff.rows.length) throw new ConflictException('Measurement tenant is unavailable');
      }
      const device = await runner.query<DocumentRow>('select document from device_identity_devices where tenant_id=$1 and device_id=$2 for share', [input.tenantId, input.connector.deviceId]);
      const certificates = await runner.query<DocumentRow>('select document from device_identity_service_client_certificates where tenant_id=$1 and client_id=$2 and revoked_at is null order by created_at desc for share', [input.tenantId, input.clientId]);
      const clients = await runner.query<DocumentRow>('select document from device_identity_service_clients where tenant_id=$1 and client_id=$2 for update', [input.tenantId, input.clientId]);
      const current = clients.rows[0]?.document;
      const certificate = certificates.rows.find(row => certificateExpiryTime(row.document) > Date.now())?.document;
      const withoutSession = (row: JsonRecord) => { const { measurementRuntimeSession: _session, ...rest } = row; return rest; };
      if (!current || measurementWorkCanonical(withoutSession(current)) !== measurementWorkCanonical(withoutSession(input.client)) ||
          measurementWorkCanonical(device.rows[0]?.document) !== measurementWorkCanonical(input.connector) ||
          measurementWorkCanonical(certificate) !== measurementWorkCanonical(input.certificate) ||
          certificate?.fingerprint !== input.certificateFingerprint || certificate?.revokedAt ||
          !(Date.parse(String(certificate?.validFrom)) <= Date.now()) || !(Date.parse(String(certificate?.validTo)) > Date.now()))
        throw new ConflictException('Measurement credential changed; retry');
      const prior = current.measurementRuntimeSession as JsonRecord | undefined;
      if (Object.prototype.hasOwnProperty.call(current, 'measurementRuntimeSession') &&
          (!prior || typeof prior !== 'object' || Array.isArray(prior) || !Number.isSafeInteger(prior.sessionEpoch) ||
           Number(prior.sessionEpoch) < 1 || typeof prior.installationRef !== 'string' || typeof prior.sourceInstanceId !== 'string' ||
           typeof prior.certificateFingerprint !== 'string' || prior.state !== 'active'))
        throw new ConflictException('Measurement session state invalid');
      const epoch = Number(prior?.sessionEpoch ?? 0);
      const binding = current.topologySyncBinding as JsonRecord;
      const sameBinding = prior?.connectorDeviceId === binding.connectorDeviceId && prior?.connectorAgentId === binding.connectorAgentId;
      const associationVersion = Number.isSafeInteger(current.topologySyncAssociationVersion) && Number(current.topologySyncAssociationVersion) > 0
        ? Number(current.topologySyncAssociationVersion) : 1;
      const sameSource = prior?.sourceInstanceId === input.sourceInstanceId;
      const sameCertificate = prior?.certificateFingerprint === input.certificateFingerprint;
      const resume = Boolean(prior && sameBinding && sameSource && sameCertificate && prior.associationVersion === associationVersion);
      const legacyBody = { requestId: input.requestId, sourceInstanceId: input.sourceInstanceId,
        expectedSessionEpoch: input.expectedSessionEpoch ?? 0, certificateFingerprint: input.certificateFingerprint };
      const legacyHash = createHash('sha256').update(measurementWorkCanonical(legacyBody)).digest('hex');
      const requestHash = automatic ? createHash('sha256').update(measurementWorkCanonical({
        ...legacyBody, registryId: input.registryId,
      })).digest('hex') : legacyHash;
      const requestReceipts = { ...prior?.requestReceipts as Record<string, { requestHash: string; sessionEpoch: number }> | undefined };
      const receipt = requestReceipts[input.requestId];
      const legacyRetry = !receipt && prior?.requestId === input.requestId;
      if (receipt ? receipt.requestHash !== requestHash : legacyRetry && prior?.requestHash !== legacyHash)
        throw new ConflictException('Measurement request ID reused');
      if (((receipt || legacyRetry) && !resume) || (receipt && receipt.sessionEpoch !== epoch))
        throw new ConflictException('Measurement session epoch changed');
      if (receipt) return { installationRef: prior!.installationRef as string, sessionEpoch: epoch,
        sourceInstanceId: input.sourceInstanceId, state: 'active' as const };

      const rotate = prior && !sameCertificate && sameBinding && sameSource &&
        await this.canAdvanceMeasurementCertificate(runner, input.tenantId, input.clientId, String(prior.certificateFingerprint));
      const reuseEpoch = resume && (automatic || legacyRetry);
      if (!reuseEpoch && ((automatic ? prior && !rotate : epoch !== input.expectedSessionEpoch) ||
          !Number.isSafeInteger(epoch + 1))) throw new ConflictException('Measurement session epoch changed');

      const reply = { installationRef: sameBinding ? prior!.installationRef as string : randomUUID(),
        sessionEpoch: reuseEpoch ? epoch : epoch + 1, sourceInstanceId: input.sourceInstanceId, state: 'active' as const };
      if (prior && typeof prior.requestId === 'string' && typeof prior.requestHash === 'string' && !requestReceipts[prior.requestId])
        requestReceipts[prior.requestId] = { requestHash: prior.requestHash, sessionEpoch: epoch };
      requestReceipts[input.requestId] = { requestHash, sessionEpoch: reply.sessionEpoch };
      const session = { ...reply, connectorDeviceId: binding.connectorDeviceId, connectorAgentId: binding.connectorAgentId,
        associationVersion, certificateFingerprint: input.certificateFingerprint, requestReceipts,
        ...(rotate ? { recoveryFromEpoch: prior.recoveryFromEpoch ?? epoch } : {}),
        requestId: input.requestId, expectedSessionEpoch: legacyBody.expectedSessionEpoch, requestHash: legacyHash, reply };
      await runner.query('update device_identity_service_clients set document = document || $3::jsonb, updated_at=now() where tenant_id=$1 and client_id=$2',
        [input.tenantId, input.clientId, JSON.stringify({ measurementRuntimeSession: reuseEpoch ? { ...prior, requestReceipts } : session })]);
      return reply;
    });
  }

  private async canAdvanceMeasurementCertificate(runner: PoolClient, tenantId: string, clientId: string, fingerprint: string) {
    const prior = await runner.query<CertificateRow & { reason: string | null }>(
      `select cert.document, cert.revoked_at, revocation.reason
       from device_identity_service_client_certificates cert
       left join device_identity_revocations revocation on revocation.tenant_id=cert.tenant_id
         and revocation.subject_kind='service_client' and revocation.subject_id=cert.client_id and revocation.serial=cert.serial
       where cert.tenant_id=$1 and cert.client_id=$2 and cert.document->>'fingerprint'=$3 limit 2 for share of cert`,
      [tenantId, clientId, fingerprint]);
    if (prior.rows.length !== 1) return false;
    const certificate = prior.rows[0];
    return certificate.revoked_at ? certificate.reason === 'rotated' : certificateExpiryTime(certificate.document) <= Date.now();
  }

  async requireDevice(tenantId: string, deviceId: string) {
    const row = await this.getDevice(tenantId, deviceId);
    if (!row) throw new NotFoundException('device not found');
    return row;
  }

  async upsertDevice(tenantId: string, deviceId: string, patch: JsonRecord) {
    const now = new Date().toISOString();
    const current = await this.getDevice(tenantId, deviceId);
    const document = {
      ...(current ?? {}),
      ...patch,
      tenantId,
      deviceId,
      createdAt: current?.createdAt ?? now,
      updatedAt: now,
    };
    await this.db.query(
      `insert into device_identity_devices (tenant_id, device_id, document)
       values ($1, $2, $3::jsonb)
       on conflict (tenant_id, device_id) do update
       set document = excluded.document, updated_at = now()`,
      [tenantId, deviceId, JSON.stringify(document)],
    );
    return document;
  }

  async upsertDeviceAndScheduleRuntimeProjection(
    tenantId: string,
    deviceId: string,
    patch: JsonRecord,
    action: string,
  ) {
    return this.db.transaction(async (client) => {
      const currentResult = await client.query<DocumentRow>(
        `select document from device_identity_devices where tenant_id = $1 and device_id = $2 for update`,
        [tenantId, deviceId],
      );
      const current = currentResult.rows[0]?.document;
      const now = new Date().toISOString();
      const document = {
        ...(current ?? {}),
        ...patch,
        tenantId,
        deviceId,
        createdAt: current?.createdAt ?? now,
        updatedAt: now,
      };
      await client.query(
        `insert into device_identity_devices (tenant_id, device_id, document)
         values ($1, $2, $3::jsonb)
         on conflict (tenant_id, device_id) do update
         set document = excluded.document, updated_at = now()`,
        [tenantId, deviceId, JSON.stringify(document)],
      );
      if (['status', 'mqttIdentityEnabled', 'agents', 'cameras'].some(
        (key) => JSON.stringify(current?.[key]) !== JSON.stringify(document[key as keyof typeof document]),
      )) await this.advanceTopologyBindings(client, tenantId, 'device', deviceId);
      await this.scheduleRuntimeProjection(client, tenantId, action);
      return document;
    });
  }

  async deleteDevice(tenantId: string, deviceId: string) {
    return this.db.transaction(async (client) => {
      const deletedDevice = await client.query(
        `delete from device_identity_devices where tenant_id = $1 and device_id = $2`,
        [tenantId, deviceId],
      );
      const deletedCertificates = await client.query(
        `delete from device_identity_device_certificates where tenant_id = $1 and device_id = $2`,
        [tenantId, deviceId],
      );
      const deletedBootstrapTokens = await client.query(
        `delete from device_identity_bootstrap_tokens
         where tenant_id = $1 and subject_kind = 'device' and subject_id = $2`,
        [tenantId, deviceId],
      );
      const deletedRevocations = await client.query(
        `delete from device_identity_revocations
         where tenant_id = $1 and subject_kind = 'device' and subject_id = $2`,
        [tenantId, deviceId],
      );
      await this.advanceTopologyBindings(client, tenantId, 'device', deviceId);
      await this.scheduleRuntimeProjection(client, tenantId, 'device_identity.device_deleted.v1');
      return {
        deletedDevice: deletedDevice.rowCount === 1,
        deletedCertificates: deletedCertificates.rowCount ?? 0,
        deletedBootstrapTokens: deletedBootstrapTokens.rowCount ?? 0,
        deletedCertificateRevocations: deletedRevocations.rowCount ?? 0,
      };
    });
  }

  async enqueueRuntimeProjectionForAllTenants(action = 'device_identity.startup_reconcile.v1') {
    const tenants = await this.db.query<{ tenant_id: string }>(
      `select tenant_id from device_identity_devices
       union
       select tenant_id from device_identity_runtime_projection_outbox
       order by tenant_id asc`,
    );
    for (const row of tenants.rows) {
      await this.scheduleRuntimeProjectionForTenant(row.tenant_id, action);
    }
  }

  /** One bounded page; unrelated tenants never enter the periodic AI expiry scan. */
  async enqueueAiAssignmentRuntimeProjectionPage(afterTenantId: string | null, limit = 200) {
    const boundedLimit = Number.isFinite(limit)
      ? Math.max(1, Math.min(200, Math.trunc(limit)))
      : 200;
    const result = await this.db.query<{ tenant_id: string }>(
      `select distinct tenant_id from device_identity_service_clients
       where (document->'aiWorkerAssignment'->'grant'->'association'->>'enabled' = 'true'
              or document->'topologySyncBinding'->>'connectorDeviceId' is not null)
         and ($1::text is null or tenant_id > $1)
       order by tenant_id asc limit $2`,
      [afterTenantId, boundedLimit + 1],
    );
    const page = result.rows.slice(0, boundedLimit);
    for (const row of page) {
      await this.scheduleRuntimeProjectionForTenant(
        row.tenant_id,
        'device_identity.ai_assignment_expiry_reconcile.v1',
      );
    }
    return {
      hasMore: result.rows.length > boundedLimit,
      lastTenantId: page[page.length - 1]?.tenant_id ?? afterTenantId,
    };
  }

  async claimRuntimeProjectionEvents(
    limit: number,
    leaseMs: number,
  ): Promise<RuntimeProjectionEvent[]> {
    const boundedLimit = Math.max(1, Math.min(100, Math.trunc(limit)));
    const boundedLeaseMs = Math.max(1_000, Math.min(300_000, Math.trunc(leaseMs)));
    const result = await this.db.query<{
      tenant_id: string;
      event_id: string;
      action: string;
      attempts: number;
    }>(
      `with ready as (
         select tenant_id, event_id
         from device_identity_runtime_projection_outbox
         where status = 'pending'
           and next_attempt_at <= now()
           and (lease_until is null or lease_until < now())
         order by updated_at asc
         limit $1
         for update skip locked
       )
       update device_identity_runtime_projection_outbox outbox
       set lease_until = now() + ($2::bigint * interval '1 millisecond'),
           attempts = outbox.attempts + 1,
           last_attempt_at = now(),
           updated_at = now()
       from ready
       where outbox.tenant_id = ready.tenant_id and outbox.event_id = ready.event_id
       returning outbox.tenant_id, outbox.event_id, outbox.action, outbox.attempts`,
      [boundedLimit, boundedLeaseMs],
    );
    return result.rows.map((row) => ({
      tenantId: row.tenant_id,
      eventId: row.event_id,
      action: row.action,
      attempts: row.attempts,
    }));
  }

  async markRuntimeProjectionDelivered(event: RuntimeProjectionEvent) {
    await this.db.query(
      `update device_identity_runtime_projection_outbox
       set status = 'delivered', lease_until = null, delivered_at = now(), updated_at = now()
       where tenant_id = $1 and event_id = $2`,
      [event.tenantId, event.eventId],
    );
  }

  async markRuntimeProjectionFailed(
    event: RuntimeProjectionEvent,
    retryAfterMs: number,
    reason: string,
  ) {
    const boundedRetryMs = Math.max(1_000, Math.min(300_000, Math.trunc(retryAfterMs)));
    const safeReason = sanitizeRuntimeProjectionFailure(reason);
    await this.db.query(
      `update device_identity_runtime_projection_outbox
       set lease_until = null,
           next_attempt_at = now() + ($3::bigint * interval '1 millisecond'),
           last_failure_at = now(),
           last_failure_reason = $4,
           updated_at = now()
       where tenant_id = $1 and event_id = $2 and status = 'pending'`,
      [event.tenantId, event.eventId, boundedRetryMs, safeReason || 'runtime_projection_failed'],
    );
  }

  async aiCertificateInvalidations(tenantId: string, clientIds: string[]) {
    if (clientIds.length > 500) throw new Error('AI client reconciliation exceeds bound');
    if (!clientIds.length) return [];
    const result = await this.db.query<{ client_id: string; revoked_at: Date | null }>(
      `select requested.client_id,
         case when registry.document is null or registry.document->>'adminStatus' is distinct from 'active'
              or not exists (select 1 from device_identity_service_client_certificates cert
                 where cert.tenant_id = $1 and cert.client_id = requested.client_id and cert.revoked_at is null
                 and coalesce(nullif(cert.document->>'validTo',''), nullif(cert.document->>'expiresAt',''))::timestamptz > now())
           then now()
           else (select max(revoked_at) from device_identity_revocations rev
                 where rev.tenant_id = $1 and rev.subject_kind = 'service_client'
                   and rev.subject_id = requested.client_id and rev.reason <> 'rotated')
         end as revoked_at
       from unnest($2::text[]) as requested(client_id)
       left join device_identity_service_clients registry on registry.tenant_id = $1 and registry.client_id = requested.client_id`,
      [tenantId, clientIds],
    );
    return result.rows
      .filter((row) => row.revoked_at)
      .map((row) => ({ clientId: row.client_id, revokedAt: new Date(row.revoked_at!).getTime() }));
  }

  async listServiceClients(tenantId: string) {
    const rows = await this.db.query<DocumentRow>(
      `select document from device_identity_service_clients
       where tenant_id = $1 order by document->>'displayName', client_id`,
      [tenantId],
    );
    return rows.rows.map((row) => row.document);
  }

  async listAiAssignmentCandidates(tenantId: string) {
    const rows = await this.db.query<DocumentRow>(
      `select document from device_identity_service_clients
       where tenant_id = $1 and document->'aiWorkerAssignment'->'grant'->'association'->>'enabled' = 'true'
       order by client_id limit 10001`,
      [tenantId],
    );
    return rows.rows.map((row) => row.document);
  }

  async listTopologySyncCandidates(tenantId: string) {
    const rows = await this.db.query<DocumentRow>(
      `select document from device_identity_service_clients
       where tenant_id = $1 and document->'topologySyncBinding'->>'connectorDeviceId' is not null
       order by client_id limit 10001`, [tenantId],
    );
    return rows.rows.map((row) => row.document);
  }

  async saveTopologySyncBinding(tenantId: string, clientId: string, patch: JsonRecord,
    expectedVersion: number, binding: JsonRecord | null, transactionClient?: PoolClient) {
    const apply = async (client: PoolClient) => {
      const found = await client.query<DocumentRow>(
        'select document from device_identity_service_clients where tenant_id = $1 and client_id = $2 for update',
        [tenantId, clientId],
      );
      const current = found.rows[0]?.document;
      if (!current) throw new NotFoundException('service client not found');
      const version = nextTopologySyncAssociationVersion(current, current);
      if (version !== expectedVersion || version >= Number.MAX_SAFE_INTEGER)
        throw new ConflictException('topology sync binding changed; reload before saving');
      const lease = current.topologyWebhookDeliveryLease as JsonRecord | undefined;
      if (lease && Date.parse(String(lease.expiresAt)) > Date.now())
        throw new ConflictException('topology webhook delivery is in progress; retry after it finishes');
      const document: JsonRecord = { ...current, ...patch, tenantId, clientId, topologySyncBinding: binding,
        topologySyncAssociationVersion: version + 1, updatedAt: new Date().toISOString() };
      if (current.aiDelivery) {
        document.aiDeliveryVersion = this.nextAiDeliveryVersion(current);
        document.aiDeliveryStatus = {};
        document.topologySyncTransport = current.topologySyncTransport;
        await client.query(
          'update device_identity_service_clients set document = $3::jsonb, updated_at = now() where tenant_id = $1 and client_id = $2',
          [tenantId, clientId, JSON.stringify(document)],
        );
        await this.scheduleRuntimeProjection(client, tenantId, 'device_identity.topology_sync_binding_changed.v1');
        return document;
      }
      const subscription = await client.query<DocumentRow>(
        `select document from device_identity_integration_subscriptions
         where tenant_id = $1 and client_id = $2 and domain = 'topology' for update`, [tenantId, clientId]);
      const webhook = subscription.rows[0]?.document;
      const webhookActive = patch.topologySyncTransport === 'webhook';
      if (webhookActive && (document.adminStatus !== 'active' ||
          !Array.isArray(document.requestedPurposes) || !document.requestedPurposes.includes('topology_sync')))
        throw new BadRequestException('an active topology sync client is required for Webhook/HTTPS');
      if (webhookActive && (!webhook?.webhookUrl || !webhook.signingSecretRef))
        throw new BadRequestException('save the Webhook/HTTPS configuration before selecting it');
      if (webhook) await client.query(
        `update device_identity_integration_subscriptions
         set enabled = $3, document = document || jsonb_build_object('enabled', $3::boolean, 'updatedAt', $4::text), updated_at = now()
         where tenant_id = $1 and client_id = $2 and domain = 'topology'`,
        [tenantId, clientId, webhookActive, document.updatedAt]);
      await client.query(
        'update device_identity_service_clients set document = $3::jsonb, updated_at = now() where tenant_id = $1 and client_id = $2',
        [tenantId, clientId, JSON.stringify(document)],
      );
      await this.scheduleRuntimeProjection(client, tenantId, 'device_identity.topology_sync_binding_changed.v1');
      return document;
    };
    return transactionClient ? apply(transactionClient) : this.db.transaction(apply);
  }

  async acquireTopologyWebhookDelivery(tenantId: string, clientId: string, expectedUpdatedAt: string,
    domain: 'topology' | 'watchlist' = 'topology') {
    return this.db.transaction(async (client) => {
      const found = await client.query<DocumentRow>(
        'select document from device_identity_service_clients where tenant_id = $1 and client_id = $2 for update', [tenantId, clientId]);
      const row = found.rows[0]?.document;
      const settings = AiClientDeliverySettingsSchema.safeParse(row?.aiDelivery);
      if (!row) return null;
      if ((settings.success || domain === 'topology') && (row.adminStatus !== 'active' ||
          !Array.isArray(row.requestedPurposes) || !row.requestedPurposes.includes(`${domain}_sync`) ||
          (settings.success ? settings.data.mode !== 'webhook' || !settings.data.enabled[domain]
            : row.topologySyncTransport === 'mqtt' || (!row.topologySyncTransport && row.topologySyncBinding)))) return null;
      const leaseField = domain === 'watchlist' ? 'watchlistWebhookDeliveryLease' : 'topologyWebhookDeliveryLease';
      const activeLease = row[leaseField] as JsonRecord | undefined;
      if (activeLease && Date.parse(String(activeLease.expiresAt)) > Date.now()) return null;
      const subscriptions = await client.query<DocumentRow>(
        `select document from device_identity_integration_subscriptions where tenant_id = $1 and client_id = $2
         and domain = $3 and enabled = true for update`, [tenantId, clientId, domain]);
      if (subscriptions.rows[0]?.document.updatedAt !== expectedUpdatedAt) return null;
      const lease = { id: randomUUID(), expiresAt: new Date(Date.now() + 120000).toISOString() };
      await client.query(
        `update device_identity_service_clients set document = document || jsonb_build_object($3::text, $4::jsonb)
         where tenant_id = $1 and client_id = $2`, [tenantId, clientId, leaseField, JSON.stringify(lease)]);
      return lease;
    });
  }

  async releaseTopologyWebhookDelivery(tenantId: string, clientId: string, leaseId: string,
    domain: 'topology' | 'watchlist' = 'topology') {
    const leaseField = domain === 'watchlist' ? 'watchlistWebhookDeliveryLease' : 'topologyWebhookDeliveryLease';
    await this.db.query(
      `update device_identity_service_clients set document = document - $4::text
       where tenant_id = $1 and client_id = $2 and (document -> $4::text) ->> 'id' = $3`,
      [tenantId, clientId, leaseId, leaseField]);
    return { released: true };
  }

  async listAiAssignmentCandidateIdsForRequest(request: AiRequestAssignmentResolve) {
    const rows = await this.db.query<{ client_id: string }>(
      `select client_id from device_identity_service_clients
       where tenant_id = $1
         and ($6::boolean or (
           document->>'adminStatus' = 'active'
           and document->'requestedPurposes' @> '["ai_jobs"]'::jsonb
           and document->'aiWorkerAssignment'->>'state' = 'active'
           and document->'aiWorkerAssignment'->'grant'->'association'->>'enabled' = 'true'
         ))
         and document->'aiWorkerAssignment'->'grant'->'cameraRefs' @> jsonb_build_array($2::text)
         and document->'aiWorkerAssignment'->'grant'->'scopeRefs' @> jsonb_build_array($3::text)
         and document->'aiWorkerAssignment'->'grant'->'capabilities' ? $4
         and document->'aiWorkerAssignment'->'grant'->'kinds' @> jsonb_build_array($5::text)
         and document->'aiWorkerAssignment'->'scopeCameraRelations' @>
             jsonb_build_array(jsonb_build_object('scopeRef', $3::text, 'cameraRef', $2::text))
       order by client_id
       limit 65`,
      [request.tenantId, request.cameraRef, request.scopeRef, request.capability, request.kind, request.allowUnassigned === true],
    );
    return rows.rows.map((row) => row.client_id);
  }

  async saveAiClientDelivery(tenantId: string, clientId: string, input: z.infer<typeof AiClientDeliveryChangeSchema>, actorId: string) {
    const { expectedVersion, ...settings } = AiClientDeliveryChangeSchema.parse(input);
    return this.db.transaction(async (client) => {
      const found = await client.query<DocumentRow>(
        'select document from device_identity_service_clients where tenant_id = $1 and client_id = $2 for update',
        [tenantId, clientId],
      );
      const current = found.rows[0]?.document;
      if (!current) throw new NotFoundException('service client not found');
      const nextVersion = this.nextAiDeliveryVersion(current);
      if (nextVersion - 1 !== expectedVersion) throw new ConflictException('AI delivery settings changed; reload before saving');
      const lease = current.topologyWebhookDeliveryLease as JsonRecord | undefined;
      if (lease && Date.parse(String(lease.expiresAt)) > Date.now())
        throw new ConflictException('topology webhook delivery is in progress; retry after it finishes');
      const processorLease = current.forensicsWebhookDeliveryLease as JsonRecord | undefined;
      if (processorLease && Date.parse(String(processorLease.expiresAt)) > Date.now())
        throw new ConflictException('Forensics processor delivery is in progress; retry after it finishes');
      const watchlistLease = current.watchlistWebhookDeliveryLease as JsonRecord | undefined;
      if (watchlistLease && Date.parse(String(watchlistLease.expiresAt)) > Date.now())
        throw new ConflictException('Watchlist webhook delivery is in progress; retry after it finishes');
      if (current.adminStatus !== 'active' && Object.values(settings.enabled).some(Boolean))
        throw new BadRequestException('An active service client is required to enable delivery');
      const callbacks = await client.query<DocumentRow & { domain: string }>(
        `select domain, document from device_identity_integration_subscriptions
         where tenant_id = $1 and client_id = $2 order by domain for update`, [tenantId, clientId]);
      const updatedAt = new Date().toISOString();
      for (const family of AiClientDeliveryFamilySchema.options) {
        const callback = callbacks.rows.find((row) => row.domain === family)?.document;
        const webhookActive = settings.mode === 'webhook' && settings.enabled[family];
        if (webhookActive && (!callback?.webhookUrl || !callback.signingSecretRef))
          throw new BadRequestException(`Save the ${family} webhook destination before enabling it`);
        if (callback && callback.enabled !== webhookActive) await client.query(
          `update device_identity_integration_subscriptions
           set enabled = $4, document = document || jsonb_build_object('enabled', $4::boolean, 'updatedAt', $5::text), updated_at = now()
           where tenant_id = $1 and client_id = $2 and domain = $3`,
          [tenantId, clientId, family, webhookActive, updatedAt],
        );
      }
      const patch = { aiDelivery: settings, aiDeliveryVersion: nextVersion, aiDeliveryStatus: {}, updatedBy: actorId, updatedAt };
      await client.query(
        `update device_identity_service_clients set document = document || $3::jsonb, updated_at = now()
         where tenant_id = $1 and client_id = $2`, [tenantId, clientId, JSON.stringify(patch)],
      );
      await this.scheduleRuntimeProjection(client, tenantId, 'device_identity.topology_sync_binding_changed.v1');
    });
  }

  async acquireForensicsWebhookDelivery(tenantId: string, clientId: string, routeVersion: number,
    expectedAssociationVersion: number, endpointVersion: string) {
    return this.db.transaction(async (client) => {
      const found = await client.query<DocumentRow>(
        'select document from device_identity_service_clients where tenant_id = $1 and client_id = $2 for update',
        [tenantId, clientId]);
      const row = found.rows[0]?.document;
      const settings = AiClientDeliverySettingsSchema.safeParse(row?.aiDelivery);
      const assignment = row?.aiWorkerAssignment as { state?: string; grant?: { association?: { associationVersion?: number; enabled?: boolean } } } | undefined;
      const association = assignment?.grant?.association;
      const active = row?.forensicsWebhookDeliveryLease as JsonRecord | undefined;
      if (row?.adminStatus !== 'active' || row.aiDeliveryVersion !== routeVersion || !settings.success ||
          settings.data.mode !== 'webhook' || !settings.data.enabled.forensics || assignment?.state !== 'active' ||
          association?.associationVersion !== expectedAssociationVersion || association.enabled !== true ||
          (active && Date.parse(String(active.expiresAt)) > Date.now())) return null;
      const certificate = await this.getActiveCertificate(tenantId, 'service_client', clientId, client);
      if (!certificate || typeof certificate.validFrom !== 'string' || !(Date.parse(certificate.validFrom) <= Date.now())) return null;
      const subscriptions = await client.query<DocumentRow>(
        `select document from device_identity_integration_subscriptions where tenant_id = $1 and client_id = $2
         and domain = 'forensics' and enabled = true for update`, [tenantId, clientId]);
      if (subscriptions.rows[0]?.document.updatedAt !== endpointVersion) return null;
      const lease = { id: randomUUID(), expiresAt: new Date(Date.now() + 120000).toISOString() };
      await client.query(
        `update device_identity_service_clients set document = document || jsonb_build_object('forensicsWebhookDeliveryLease', $3::jsonb)
         where tenant_id = $1 and client_id = $2`, [tenantId, clientId, JSON.stringify(lease)]);
      return lease;
    });
  }

  async releaseForensicsWebhookDelivery(tenantId: string, clientId: string, leaseId: string) {
    await this.db.query(
      `update device_identity_service_clients set document = document - 'forensicsWebhookDeliveryLease'
       where tenant_id = $1 and client_id = $2 and document->'forensicsWebhookDeliveryLease'->>'id' = $3`,
      [tenantId, clientId, leaseId]);
    return { released: true };
  }

  private nextAiDeliveryVersion(current: JsonRecord) {
    const version = Number(current.aiDeliveryVersion ?? 0);
    if (!Number.isSafeInteger(version) || version < 0 || version >= Number.MAX_SAFE_INTEGER)
      throw new ConflictException('AI delivery route version exhausted');
    return version + 1;
  }

  async recordAiClientNotice({ notice, stage }: AiClientNoticeRecord) {
    return this.db.transaction(async (client) => {
      const found = await client.query<DocumentRow>(
        'select document from device_identity_service_clients where tenant_id = $1 and client_id = $2 for update',
        [notice.tenantId, notice.serviceClientId],
      );
      const row = found.rows[0]?.document;
      const settings = AiClientDeliverySettingsSchema.safeParse(row?.aiDelivery);
      if (!row || row.adminStatus !== 'active' || Number(row.aiDeliveryVersion) !== notice.routeVersion ||
          !settings.success || settings.data.mode !== 'mqtt' || !settings.data.enabled[notice.family]) throw new ConflictException('AI notice route changed');
      const status = row.aiDeliveryStatus as Record<string, JsonRecord> | undefined;
      const previous = status?.[notice.family];
      if (stage === 'publishing') {
        if (previous?.noticeId === notice.noticeId || Date.parse(String(previous?.createdAt)) > Date.parse(notice.createdAt)) return;
      } else if (previous?.noticeId !== notice.noticeId || previous.scopeRef !== notice.scopeRef ||
          previous.createdAt !== notice.createdAt || previous.expiresAt !== notice.expiresAt) {
        throw new ConflictException('MQTT receipt does not identify the current published notice');
      }
      if (previous?.noticeId === notice.noticeId && previous.state === 'mqtt_received') return;
      if (previous?.noticeId === notice.noticeId && previous.state === 'applied' && stage !== 'mqtt_received') return;
      if (previous?.noticeId === notice.noticeId && previous.state === 'broker_accepted' && stage === 'failed') return;
      const now = new Date().toISOString();
      const next = { ...(previous?.noticeId === notice.noticeId ? previous : {}), noticeId: notice.noticeId,
        scopeRef: notice.scopeRef, createdAt: notice.createdAt, expiresAt: notice.expiresAt,
        ...(stage === 'mqtt_received' ? { mqttReceivedAt: now } : {}),
        state: previous?.noticeId === notice.noticeId && previous.state === 'applied' ? 'applied' : stage === 'publishing' ? 'awaiting_delivery' : stage,
        at: previous?.noticeId === notice.noticeId && previous.state === 'applied' ? previous.at : now };
      await client.query(
        `update device_identity_service_clients set document = document || $3::jsonb
         where tenant_id = $1 and client_id = $2`,
        [notice.tenantId, notice.serviceClientId, JSON.stringify({ aiDeliveryStatus: { ...status, [notice.family]: next } })],
      );
    });
  }

  async recordAiProjectionApplied(tenantId: string, clientId: string, scopeRef: string, report: AiClientProjectionApplied) {
    return this.db.transaction(async (client) => {
      const found = await client.query<DocumentRow>(
        'select document from device_identity_service_clients where tenant_id = $1 and client_id = $2 for update', [tenantId, clientId]);
      const row = found.rows[0]?.document;
      const settings = AiClientDeliverySettingsSchema.safeParse(row?.aiDelivery);
      if (!row || row.adminStatus !== 'active' || row.aiDeliveryVersion !== report.routeVersion ||
          !settings.success || settings.data.mode !== 'mqtt' || !settings.data.enabled.topology)
        throw new ConflictException('AI projection route changed');
      const status = row.aiDeliveryStatus as Record<string, JsonRecord> | undefined;
      const previous = status?.topology;
      if (previous?.scopeRef === scopeRef && previous.state === 'applied' &&
          Number(previous.calibrationVersion) === report.calibrationVersion && Number(previous.projectionSeq) >= report.projectionSeq) return;
      const topology = { ...(previous?.scopeRef === scopeRef ? previous : {}), ...report, scopeRef, state: 'applied', at: new Date().toISOString() };
      await client.query('update device_identity_service_clients set document = document || $3::jsonb where tenant_id = $1 and client_id = $2',
        [tenantId, clientId, JSON.stringify({ aiDeliveryStatus: { ...status, topology } })]);
    });
  }

  async getServiceClient(tenantId: string, clientId: string) {
    const row = await this.db.query<DocumentRow>(
      `select document from device_identity_service_clients
       where tenant_id = $1 and client_id = $2`,
      [tenantId, clientId],
    );
    return row.rows[0]?.document ?? null;
  }

  async requireServiceClient(tenantId: string, clientId: string) {
    const row = await this.getServiceClient(tenantId, clientId);
    if (!row) throw new NotFoundException('register the client first in /setup/service-clients');
    return row;
  }

  async createServiceClient(tenantId: string, clientId: string, document: JsonRecord) {
    try {
      await this.db.query(
        `insert into device_identity_service_clients (tenant_id, client_id, document)
         values ($1, $2, $3::jsonb)`,
        [tenantId, clientId, JSON.stringify(document)],
      );
      return document;
    } catch (error) {
      if ((error as { code?: string }).code === '23505') {
        throw new ConflictException('service client already exists');
      }
      throw error;
    }
  }

  async updateServiceClient(tenantId: string, clientId: string, patch: JsonRecord, transactionClient?: PoolClient) {
    const current = await this.requireServiceClient(tenantId, clientId);
    const document = {
      ...current,
      ...patch,
      tenantId,
      clientId,
      updatedAt: new Date().toISOString(),
    };
    // Merge in PostgreSQL so unrelated edits cannot restore a stale AI grant.
    const merge = async (
      runner: {
        query: (text: string, values: unknown[]) => Promise<{ rows: DocumentRow[] }>;
      },
      mergedPatch = patch,
    ) => {
      const result = await runner.query(
        `update device_identity_service_clients set document = document || $3::jsonb, updated_at = now()
         where tenant_id = $1 and client_id = $2 returning document`,
        [
          tenantId,
          clientId,
          JSON.stringify({ ...mergedPatch, tenantId, clientId, updatedAt: document.updatedAt }),
        ],
      );
      return result.rows[0]?.document ?? { ...document, ...mergedPatch };
    };
    if ('adminStatus' in patch || 'requestedPurposes' in patch) {
      const apply = async (client: PoolClient) => {
        const locked = await client.query<DocumentRow>(
          'select document from device_identity_service_clients where tenant_id = $1 and client_id = $2 for update',
          [tenantId, clientId],
        );
        const latest = locked.rows[0]?.document;
        if (!latest) throw new NotFoundException('service client not found');
        const accessPatch = {
          ...patch,
          topologySyncAssociationVersion: nextTopologySyncAssociationVersion(latest, {
            ...latest,
            ...patch,
          }),
        };
        const saved = await merge(client, accessPatch);
        await this.scheduleRuntimeProjection(
          client,
          tenantId,
          'device_identity.service_client_access_changed.v1',
        );
        return saved;
      };
      return transactionClient ? apply(transactionClient) : this.db.transaction(apply);
    }
    return merge(transactionClient ?? this.db);
  }

  async saveServiceClientAssignment(
    tenantId: string,
    clientId: string,
    patch: JsonRecord,
    expectedVersion: number,
    assignment: JsonRecord,
    actorId: string,
    create: boolean,
    transactionClient?: PoolClient,
  ) {
    try {
      const apply = async (client: PoolClient) => {
        const found = await client.query<DocumentRow>(
          'select document from device_identity_service_clients where tenant_id = $1 and client_id = $2 for update',
          [tenantId, clientId],
        );
        const current = found.rows[0]?.document;
        if (create && current) throw new ConflictException('service client already exists');
        if (!create && !current) throw new NotFoundException('service client not found');
        if (
          assignmentVersion(current?.aiWorkerAssignment) !== expectedVersion ||
          assignmentVersion(assignment) !== expectedVersion + 1
        )
          throw new ConflictException('AI Connector assignment changed; reload before saving');
        const nextClient = { ...current, ...patch };
        const document = {
          ...current,
          ...patch,
          topologySyncAssociationVersion: current
            ? nextTopologySyncAssociationVersion(current, nextClient)
            : 1,
          tenantId,
          clientId,
          aiWorkerAssignment: assignment,
          updatedAt: new Date().toISOString(),
        };
        await client.query(
          create
            ? 'insert into device_identity_service_clients (tenant_id, client_id, document) values ($1, $2, $3::jsonb)'
            : 'update device_identity_service_clients set document = $3::jsonb, updated_at = now() where tenant_id = $1 and client_id = $2',
          [tenantId, clientId, JSON.stringify(document)],
        );
        await client.query(
          `insert into device_identity_ai_assignment_audit
           (tenant_id, client_id, association_version, actor_id, action, before_assignment, after_assignment)
           values ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb)`,
          [
            tenantId,
            clientId,
            expectedVersion + 1,
            actorId,
            assignment.state,
            JSON.stringify(auditAssignment(current?.aiWorkerAssignment)),
            JSON.stringify(auditAssignment(assignment)),
          ],
        );
        await this.scheduleRuntimeProjection(
          client,
          tenantId,
          'device_identity.ai_assignment_changed.v1',
        );
        return document;
      };
      return transactionClient ? await apply(transactionClient) : await this.db.transaction(apply);
    } catch (error) {
      if ((error as { code?: string })?.code === '23505')
        throw new ConflictException('AI Connector assignment changed; reload before saving');
      throw error;
    }
  }

  async putBootstrapToken(input: {
    tenantId: string;
    kind: IdentitySubjectKind;
    subjectId: string;
    tokenHash: string;
    expiresAt: Date;
  }) {
    await this.db.transaction(async (client) => {
      await client.query(
        `delete from device_identity_bootstrap_tokens
         where tenant_id = $1 and subject_kind = $2 and subject_id = $3 and used_at is null`,
        [input.tenantId, input.kind, input.subjectId],
      );
      await client.query(
        `insert into device_identity_bootstrap_tokens
         (tenant_id, subject_kind, subject_id, token_hash, expires_at)
         values ($1, $2, $3, $4, $5)`,
        [input.tenantId, input.kind, input.subjectId, input.tokenHash, input.expiresAt],
      );
    });
  }

  async consumeBootstrapToken(input: {
    tenantId: string;
    kind: IdentitySubjectKind;
    subjectId: string;
    tokenHash: string;
  }) {
    const result = await this.db.query(
      `update device_identity_bootstrap_tokens set used_at = now()
       where tenant_id = $1 and subject_kind = $2 and subject_id = $3
         and token_hash = $4 and used_at is null and expires_at > now()
       returning token_hash`,
      [input.tenantId, input.kind, input.subjectId, input.tokenHash],
    );
    return result.rowCount === 1;
  }

  async consumeBootstrapTokenBySubject(input: {
    kind: IdentitySubjectKind;
    subjectId: string;
    tokenHash: string;
    tenantId?: string;
  }) {
    const match = `where subject_kind = $1 and subject_id = $2 and token_hash = $3
         and used_at is null and expires_at > statement_timestamp()
         and ($4::text is null or tenant_id = $4)`;
    const parameters = [input.kind, input.subjectId, input.tokenHash, input.tenantId ?? null];
    const consume = async (runner: Pick<DeviceIdentityPostgresService, 'query'>, tenantId: string | null) => {
      const result = await runner.query<{ tenant_id: string }>(
        `update device_identity_bootstrap_tokens set used_at = statement_timestamp()
         ${match}
         returning tenant_id`,
        [...parameters.slice(0, 3), tenantId],
      );
      return result.rows[0]?.tenant_id ?? null;
    };
    if (input.kind === 'device') return consume(this.db, input.tenantId ?? null);

    return this.db.transaction(async (client) => {
      const matches = await client.query<{ tenant_id: string }>(
        `select tenant_id from device_identity_bootstrap_tokens ${match} limit 2`, parameters,
      );
      if (matches.rows.length !== 1) return null;
      const tenantId = matches.rows[0].tenant_id;
      await this.lockServiceClientBootstrapAccess(client, tenantId, input.subjectId);
      return consume(client, tenantId);
    });
  }

  async restoreBootstrapToken(input: {
    tenantId: string;
    kind: IdentitySubjectKind;
    subjectId: string;
    tokenHash: string;
  }) {
    await this.db.query(
      `update device_identity_bootstrap_tokens set used_at = null
       where tenant_id = $1 and subject_kind = $2 and subject_id = $3
         and token_hash = $4 and used_at is not null and expires_at > now()`,
      [input.tenantId, input.kind, input.subjectId, input.tokenHash],
    );
  }

  async insertCertificate(input: CertificateInsert) {
    await this.db.transaction(async (client) => {
      await this.insertCertificateWith(client, input);
      // The admin update and issuance serialize on the same registry row.
      // A block committed during signing rolls back the insert before publication.
      if (input.kind === 'service_client') {
        await this.lockServiceClientBootstrapAccess(client, input.tenantId, input.subjectId);
      }
      await this.advanceTopologyBindings(client, input.tenantId, input.kind, input.subjectId);
      await this.scheduleRuntimeProjection(
        client,
        input.tenantId,
        'device_identity.certificate_issued.v1',
      );
    });
  }

  private async lockServiceClientBootstrapAccess(client: PoolClient, tenantId: string, subjectId: string) {
    const result = await client.query<DocumentRow>(
      'select document from device_identity_service_clients where tenant_id = $1 and client_id = $2 for update',
      [tenantId, subjectId],
    );
    if (!result.rows[0]) throw new NotFoundException('service client not found');
    if (result.rows[0].document.adminStatus === 'bootstrap_blocked') {
      throw new BadRequestException('bootstrap issuance is blocked for this service client');
    }
  }

  /**
   * Rotation, as one transaction. Revoking the old certificate and recording the
   * new one are the same event: half of it leaves a device with no usable
   * identity and no way back, so they commit together or not at all. Revoke runs
   * first inside the transaction because "the active certificate" is the newest
   * unrevoked row — insert first and it would revoke the replacement.
   */
  async revokeActiveAndInsertCertificate(
    input: CertificateInsert & { actorId: string; reason: string },
    transactionClient?: PoolClient,
  ) {
    const apply = async (client: PoolClient) => {
      await this.revokeActiveWithin(client, input);
      await this.insertCertificateWith(client, input);
      await this.advanceTopologyBindings(client, input.tenantId, input.kind, input.subjectId);
      await this.scheduleRuntimeProjection(
        client,
        input.tenantId,
        'device_identity.certificate_rotated.v1',
      );
    };
    if (transactionClient) await apply(transactionClient); else await this.db.transaction(apply);
  }

  async listCertificates(
    tenantId: string,
    kind: IdentitySubjectKind,
    subjectId: string,
    includeRevoked: boolean,
    transactionClient?: PoolClient,
  ) {
    const table = this.certificateTable(kind);
    const subjectColumn = this.subjectColumn(kind);
    const query = `select document, revoked_at from ${table}
       where tenant_id = $1 and ${subjectColumn} = $2
         and ($3::boolean or revoked_at is null)
       order by created_at desc`;
    const parameters = [tenantId, subjectId, includeRevoked];
    const result = transactionClient
      ? await transactionClient.query<CertificateRow>(query, parameters)
      : await this.db.query<CertificateRow>(query, parameters);
    return result.rows.map((row) => ({
      ...row.document,
      ...(row.revoked_at ? { revokedAt: row.revoked_at.toISOString() } : {}),
    }));
  }

  async getActiveCertificate(tenantId: string, kind: IdentitySubjectKind, subjectId: string, transactionClient?: PoolClient) {
    const rows = (await this.listCertificates(tenantId, kind, subjectId, false, transactionClient)) as JsonRecord[];
    return rows.find((row) => certificateExpiryTime(row) > Date.now()) ?? null;
  }

  async revokeActiveCertificate(input: {
    tenantId: string;
    kind: IdentitySubjectKind;
    subjectId: string;
    actorId: string;
    reason: string;
  }, transactionClient?: PoolClient): Promise<JsonRecord> {
    const apply = async (client: PoolClient) => {
      if (input.kind === 'service_client') await this.lockMeasurementTenant(client, input.tenantId);
      const revoked = await this.revokeActiveWithin(client, input);
      if (!revoked) throw new NotFoundException('active certificate not found');
      if (input.kind === 'service_client') {
        await client.query(`update device_identity_measurement_work
          set document=document || jsonb_build_object('certificateWithdrawal',
            case when document->'install'->>'admission'='camera_counting_v1'
              then 'reclaimable' else 'manual' end),updated_at=now()
          where tenant_id=$1 and document->'desired'->>'publisherId'=$2 and document->'desired'->>'state'='active'`,
        [input.tenantId, input.subjectId]);
      }
      await this.advanceTopologyBindings(client, input.tenantId, input.kind, input.subjectId);
      await this.scheduleRuntimeProjection(
        client,
        input.tenantId,
        'device_identity.certificate_revoked.v1',
      );
      return revoked;
    };
    return transactionClient ? apply(transactionClient) : this.db.transaction(apply);
  }

  private async insertCertificateWith(
    runner: { query: (text: string, values: unknown[]) => Promise<unknown> },
    input: CertificateInsert,
  ) {
    const table = this.certificateTable(input.kind);
    const subjectColumn = this.subjectColumn(input.kind);
    await runner.query(
      `insert into ${table} (tenant_id, ${subjectColumn}, serial, document)
       values ($1, $2, $3, $4::jsonb)`,
      [input.tenantId, input.subjectId, input.serial, JSON.stringify(input.document)],
    );
  }

  private async advanceTopologyBindings(client: PoolClient, tenantId: string,
    kind: IdentitySubjectKind, subjectId: string) {
    const found = await client.query<DocumentRow>(
      `select document from device_identity_service_clients where tenant_id = $1
       and (($2 = 'service_client' and client_id = $3)
         or ($2 = 'device' and document->'topologySyncBinding'->>'connectorDeviceId' = $3))
       order by client_id for update`, [tenantId, kind, subjectId],
    );
    for (const { document } of found.rows) {
      const version = nextTopologySyncAssociationVersion(document, document);
      if (version >= Number.MAX_SAFE_INTEGER)
        throw new ConflictException('topology sync association version exhausted');
      await client.query(
        `update device_identity_service_clients set document = document || $3::jsonb, updated_at = now()
         where tenant_id = $1 and client_id = $2`,
        [tenantId, document.clientId, JSON.stringify({ topologySyncAssociationVersion: version + 1 })],
      );
    }
  }

  private async revokeActiveWithin(
    client: PoolClient,
    input: {
      tenantId: string;
      kind: IdentitySubjectKind;
      subjectId: string;
      actorId: string;
      reason: string;
    },
  ): Promise<JsonRecord | null> {
    const table = this.certificateTable(input.kind);
    const subjectColumn = this.subjectColumn(input.kind);
    const active = await client.query<CertificateRow & { serial: string }>(
      `select serial, document, revoked_at from ${table}
       where tenant_id = $1 and ${subjectColumn} = $2 and revoked_at is null
         and coalesce(
           nullif(document->>'validTo', ''),
           nullif(document->>'expiresAt', '')
         )::timestamptz > now()
       order by created_at desc limit 1 for update`,
      [input.tenantId, input.subjectId],
    );
    const row = active.rows[0];
    if (!row) return null;
    await client.query(
      `update ${table} set revoked_at = now() where tenant_id = $1 and serial = $2`,
      [input.tenantId, row.serial],
    );
    await client.query(
      `insert into device_identity_revocations
       (tenant_id, subject_kind, subject_id, serial, reason, actor_id)
       values ($1, $2, $3, $4, $5, $6)
       on conflict (tenant_id, subject_kind, serial) do nothing`,
      [input.tenantId, input.kind, input.subjectId, row.serial, input.reason, input.actorId],
    );
    return { ...row.document, revokedAt: new Date().toISOString() } as JsonRecord;
  }

  async getAuthority(tenantId: string, kind: IdentitySubjectKind) {
    const result = await this.db.query<AuthorityRow>(
      `select cert_pem, key_pem, issuer_common_name
       from device_identity_certificate_authorities
       where tenant_id = $1 and subject_kind = $2`,
      [tenantId, kind],
    );
    return result.rows[0] ?? null;
  }

  async putAuthority(input: {
    tenantId: string;
    kind: IdentitySubjectKind;
    certPem: string;
    keyPem: string;
    issuerCommonName: string;
  }) {
    await this.db.query(
      `insert into device_identity_certificate_authorities
       (tenant_id, subject_kind, cert_pem, key_pem, issuer_common_name)
       values ($1, $2, $3, $4, $5)
       on conflict (tenant_id, subject_kind) do nothing`,
      [input.tenantId, input.kind, input.certPem, input.keyPem, input.issuerCommonName],
    );
    return this.getAuthority(input.tenantId, input.kind);
  }

  newId() {
    return randomUUID();
  }

  private certificateTable(kind: IdentitySubjectKind) {
    return kind === 'device'
      ? 'device_identity_device_certificates'
      : 'device_identity_service_client_certificates';
  }

  private subjectColumn(kind: IdentitySubjectKind) {
    return kind === 'device' ? 'device_id' : 'client_id';
  }

  private async scheduleRuntimeProjection(
    client: { query: (...args: unknown[]) => Promise<unknown> },
    tenantId: string,
    action: string,
  ) {
    await client.query(RUNTIME_PROJECTION_UPSERT_SQL, [tenantId, this.newId(), action]);
  }

  private async scheduleRuntimeProjectionForTenant(tenantId: string, action: string) {
    await this.db.query(RUNTIME_PROJECTION_UPSERT_SQL, [tenantId, this.newId(), action]);
  }
}

export function certificateExpiryTime(document: JsonRecord) {
  const value = document['validTo'] ?? document['expiresAt'];
  const parsed = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

export function sanitizeRuntimeProjectionFailure(reason: string) {
  return reason
    .replace(/https?:\/\/[^\s?]+\?[^\s]+/gi, '[redacted-url-query]')
    .replace(/\b(token|password|secret|authorization)\s*[=:]\s*[^\s,;]+/gi, '$1=[redacted]')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 256);
}
