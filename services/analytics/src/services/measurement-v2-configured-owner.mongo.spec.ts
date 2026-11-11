import {configuredHandoffOwnerFixture} from './__fixtures__/configured-handoff-owner.fixture';
import { createConnection, type Connection } from 'mongoose';
import { createHash, randomUUID } from 'node:crypto';
import { measurementWorkCanonical, type MeasurementWorkFence } from '@veyviz/contracts/dist/ai-measurement-work-v1';
import { MeasurementConfigProjectionV2Schema, type MeasurementConfigProjectionV2 } from '@veyviz/shared/dist/domain/measurement-v2';
import { MEASUREMENT_V2_DURABLE_MODELS, MeasurementConfigProjectionEntity, MeasurementConfigProjectionSchema, MeasurementConfigHandoffReceiptEntity, MeasurementConfigHandoffReceiptSchema } from '../models/measurement-v2.model';
import { MeasurementV2Service } from './measurement-v2.service';
import { MeasurementConfigProjectionService } from './measurement-config-projection.service';
import { MeasurementConfiguredEvaluationOwner } from './measurement-v2-configured-owner';
import { CONFIGURED_EVALUATION_CONTRACT, ConfiguredEvaluationUnavailable } from './measurement-v2-configured-authority';
import { projectionFixture } from './__fixtures__/measurement-config.fixture';
import { MEASUREMENT_V2_REDIS_STREAM, MEASUREMENT_V2_REDIS_GROUP } from '@veyviz/shared/dist/domain/redis-publisher';

const uri = process.env.ANALYTICS_V2_MONGO_URI;
// Real local owner transactions; the D1 RPC response is a fixture, not a live-grant acceptance proof.
(uri ? describe : describe.skip)('REAL Mongo configured issuer and current local fences', () => {
  let handoff:Awaited<ReturnType<typeof configuredHandoffOwnerFixture>>;
  let connection: Connection, writer: MeasurementV2Service, issuer: MeasurementConfiguredEvaluationOwner;
  let projector: MeasurementConfigProjectionService, projection: MeasurementConfigProjectionV2, fence: MeasurementWorkFence;
  let resolve: jest.SpyInstance, commercial: { version: 1; planGeneration: number; authorityEventId: string; payloadHash: string };
  let workEvent: string;
  const dbName = `veyviz_configured_issuer_${randomUUID().replaceAll('-', '')}`;
  const oldEnv = { ...process.env };
  const hash = (value: unknown) => createHash('sha256').update(measurementWorkCanonical(value)).digest('hex');
  const model = (name: string) => connection.model<Record<string, any>>(name);
  const request = () => ({ tenantId: 'tenant-a', registryId: projection.registryId, publisherId: fence.publisherId,
    fence, calibrationVersion: projection.calibrationVersion, projectionSeq: projection.projectionSeq });
  const frame = () => {
    const binding = projection.bindings[0], at = new Date().toISOString();
    return { schemaVersion: 2, registryId: projection.registryId, eventId: randomUUID(), sequence: 1, sourceInstanceId: fence.sourceInstanceId,
      occurredAt: at, emittedAt: at, calibrationVersion: projection.calibrationVersion, projectionSeq: projection.projectionSeq,
      deliveryMode: 'live', ruleTargets: [], observations: [{ geometryId: binding.geometryId, measurementBindingId: binding.measurementBindingId,
        bindingRevisionId: binding.bindingRevisionId, bindingHash: binding.bindingHash, objectClass: binding.objectClass,
        measurementKind: 'queue_depth', queueDepth: 20 }] };
  };
  async function plan(state: 'enabled' | 'disabled', generation: number) {
    const data = { version: 1 as const, authorityEventId: randomUUID(), expectedGeneration: generation - 1,
      fence: { tenantId: 'tenant-a', planGeneration: generation, state,
        decision: { version: 1, tenantId: 'tenant-a', planId: 'premium', planRevision: 1, entitlementRevision: 1,
          status: state === 'enabled' ? 'eligible' : 'ineligible', reason: state === 'enabled' ? 'plan_includes_ai' : 'plan_excludes_ai' },
        sourceOperationId: randomUUID(), actorId: 'qualified-plan-owner' } };
    const result = await writer.installMeasurementPlanControl({ ...data, payloadHash: hash(data) });
    return { version: 1 as const, planGeneration: generation, authorityEventId: result.data.authorityEventId, payloadHash: result.data.payloadHash };
  }
  async function install(next: MeasurementWorkFence, expectedGeneration: number) {
    const data = { version: 2 as const, authorityEventId: randomUUID(), expectedGeneration, fence: next, commercialAuthority: commercial };
    await writer.installMeasurementWork({ ...data, payloadHash: hash(data) });
    return data.authorityEventId;
  }
  beforeAll(async () => {
    connection = await createConnection(uri!, { dbName }).asPromise();
    const config = connection.model(MeasurementConfigProjectionEntity.name, MeasurementConfigProjectionSchema);
    await config.createIndexes();
    await connection.model(MeasurementConfigHandoffReceiptEntity.name,MeasurementConfigHandoffReceiptSchema).createIndexes();
    for (const { name, schema } of MEASUREMENT_V2_DURABLE_MODELS) await connection.model(name, schema).createIndexes();
    issuer = new MeasurementConfiguredEvaluationOwner(connection); writer = new MeasurementV2Service(connection, issuer);
    projector = new MeasurementConfigProjectionService(config);
    handoff=await configuredHandoffOwnerFixture(uri!,projector);
  });
  beforeEach(async () => {
    for(const m of Object.values(connection.models)) await m.deleteMany({});
    await handoff.reset();
    process.env.MEASUREMENT_V2_INGEST_ENABLED = 'true'; process.env.MEASUREMENT_V2_RULE_ENGINE_MODE = 'active';
    process.env.MEASUREMENT_V2_COUNT_ONLY_ENABLED = 'true'; process.env.MEASUREMENT_V2_TENANT_ALLOWLIST = 'tenant-a';
    const raw = projectionFixture();
    projection = MeasurementConfigProjectionV2Schema.parse({ ...raw, rules: raw.rules.map(rule => ({ ...rule,
      evaluationPolicy: { version: 1, mode: 'configured_affected_rules', maxAgeMs: 10000, maxSkewMs: 3000 } })) });
    await projector.project('tenant-a', projection); commercial = await plan('enabled', 1);
    fence = { tenantId: 'tenant-a', registryId: projection.registryId, assignmentId: 'assignment-queue', measurementBindingIds: ['queue'],
      publisherId: 'worker-queue', installationRef: 'installation-queue', sessionEpoch: 1, sourceInstanceId: 'source-queue',
      workGeneration: 1, state: 'active', expiresAt: new Date(Date.now() + 1800000).toISOString() };
    workEvent = await install(fence, 0);
    resolve = jest.spyOn(issuer as any, 'resolveWork').mockImplementation(async () => ({ fence, authorityEventId: workEvent,
      projectionSeq: projection.projectionSeq, calibrationVersion: projection.calibrationVersion }));
  });
  afterEach(() => resolve?.mockRestore());
  afterAll(async () => {
    await handoff?.close(); process.env = oldEnv; await issuer?.onModuleDestroy();
    if (connection) { if (connection.name !== dbName || !/^veyviz_configured_issuer_[a-f0-9]{32}$/.test(dbName)) throw new Error('Owned database identity changed');
      await connection.dropDatabase(); await connection.close(); }
  });
  it('derives and persists authority from actual installed local work and evaluates through the real owner seam', async () => {
    const proof = await issuer.issueForAssignment(request());
    expect(proof.authorityRef).toMatch(/^configured:[a-f0-9]{64}$/);
    expect(proof).toMatchObject({ contractVersion: CONFIGURED_EVALUATION_CONTRACT, capabilityVersion: 1, fence });
    const row = await model('MeasurementWorkFence').findOne({ kind: 'binding', measurementBindingId: 'queue' }).lean();
    expect(row).toMatchObject({ configuredEvaluationAuthorityRef: proof.authorityRef, configuredEvaluationProjectionSeq: projection.projectionSeq,
      configuredEvaluationContract: CONFIGURED_EVALUATION_CONTRACT, configuredEvaluationExpiresAt: fence.expiresAt });
    const result = await writer.submitConfigured('tenant-a', fence.publisherId, frame(), fence,
      { contractVersion: proof.contractVersion, authorityRef: proof.authorityRef });
    expect(result.data.result).toBe('accepted'); expect(await model('MeasurementRuleDecision').countDocuments()).toBe(1);
    expect(await model('RuleEpisode').countDocuments({ active: true })).toBe(1);
  });
  it('refuses an invented context reference and rolls back every local fence write', async () => {
    const before = await model('MeasurementWorkFence').find({}).sort({ _id: 1 }).lean();
    const configBefore = await model(MeasurementConfigProjectionEntity.name).findOne({ tenantId: 'tenant-a' }).lean();
    await expect(issuer.resolveCurrent({ ...request(), context: { contractVersion: CONFIGURED_EVALUATION_CONTRACT, authorityRef: 'invented' } })).rejects.toBeInstanceOf(ConfiguredEvaluationUnavailable);
    expect(await model('MeasurementWorkFence').find({}).sort({ _id: 1 }).lean()).toEqual(before);
    expect(await model(MeasurementConfigProjectionEntity.name).findOne({ tenantId: 'tenant-a' }).lean()).toEqual(configBefore);
  });
  it('inspects the exact issued authority without writes and refuses changed work or projection', async () => {
    const proof=await issuer.issueForAssignment(request());
    const before=await model('MeasurementWorkFence').find({}).sort({_id:1}).lean();
    const configBefore=await model(MeasurementConfigProjectionEntity.name).findOne({tenantId:'tenant-a'}).lean();
    expect(await issuer.inspectForAssignment(request(),proof.authorityRef)).toEqual(proof);
    expect(await model('MeasurementWorkFence').find({}).sort({_id:1}).lean()).toEqual(before);
    expect(await model(MeasurementConfigProjectionEntity.name).findOne({tenantId:'tenant-a'}).lean()).toEqual(configBefore);
    await expect(issuer.inspectForAssignment(request(),'configured:'+'0'.repeat(64))).rejects.toBeInstanceOf(ConfiguredEvaluationUnavailable);
    await model('MeasurementWorkFence').updateOne({kind:'binding',measurementBindingId:'queue'},{$set:{workGeneration:99}});
    await expect(issuer.inspectForAssignment(request(),proof.authorityRef)).rejects.toBeInstanceOf(ConfiguredEvaluationUnavailable);
    await model('MeasurementWorkFence').updateOne({kind:'binding',measurementBindingId:'queue'},{$set:{workGeneration:fence.workGeneration}});
    await model(MeasurementConfigProjectionEntity.name).updateOne({tenantId:'tenant-a'},{$set:{activeAvailable:false}});
    await expect(issuer.inspectForAssignment(request(),proof.authorityRef)).rejects.toBeInstanceOf(ConfiguredEvaluationUnavailable);
  });
  it('proves a configured delivery from its original committed authority without reissuing or advancing fences', async () => {
    const value=frame(),delivery={version:1 as const,stream:MEASUREMENT_V2_REDIS_STREAM,group:MEASUREMENT_V2_REDIS_GROUP,cut:'0-0',deliveryId:'2000-0',
      source:{tenantId:'tenant-a',publisherId:'broker-a',producerGeneration:'generation-a',sourceStreamKey:'tenant:tenant-a:publisher:redis_a:analytics:measurements:v2',sourceMessageId:'1000-0'},fieldsHash:'a'.repeat(64)};
    expect((await writer.submitDurable('tenant-a',fence.publisherId,value,fence,delivery)).disposition).toBe('committed');
    const before=await model('MeasurementWorkFence').find({}).sort({_id:1}).lean();
    const configBefore=await model(MeasurementConfigProjectionEntity.name).findOne({tenantId:'tenant-a'}).lean();
    expect(await writer.verifyDelivery('tenant-a',fence.publisherId,value,fence,delivery)).toBe(true);
    expect(await model('MeasurementWorkFence').find({}).sort({_id:1}).lean()).toEqual(before);
    expect(await model(MeasurementConfigProjectionEntity.name).findOne({tenantId:'tenant-a'}).lean()).toEqual(configBefore);
    await model('MeasurementWorkFence').updateOne({kind:'binding',measurementBindingId:'queue'},{$set:{state:'revoked'}});
    expect(await writer.verifyDelivery('tenant-a',fence.publisherId,value,fence,delivery)).toBe(false);
  });
  it('refuses a remote proof for another tenant or publisher before issuing local authority', async () => {
    resolve.mockResolvedValue({ fence: { ...fence, tenantId: 'tenant-b' }, authorityEventId: workEvent, projectionSeq: projection.projectionSeq,
      calibrationVersion: projection.calibrationVersion });
    await expect(issuer.issueForAssignment(request())).rejects.toBeInstanceOf(ConfiguredEvaluationUnavailable);
    expect(await model('MeasurementWorkFence').countDocuments({ configuredEvaluationAuthorityRef: { $exists: true } })).toBe(0);
  });
  it('rejects the prior issued reference after an actual projection withdrawal', async () => {
    const proof = await issuer.issueForAssignment(request());
    const withdrawn = { ...projection, projectionSeq: projection.projectionSeq + 1,
      rules: projection.rules.map(rule => ({ ...rule, enabled: false })) };
    await projector.project('tenant-a', withdrawn);
    await expect(issuer.resolveCurrent({ ...request(), context: { contractVersion: CONFIGURED_EVALUATION_CONTRACT, authorityRef: proof.authorityRef } })).rejects.toBeInstanceOf(ConfiguredEvaluationUnavailable);
    expect(await model('MeasurementRuleDecision').countDocuments()).toBe(0);
  });
  it('rejects stale remote history after the real local writer installs a revoked generation', async () => {
    const proof = await issuer.issueForAssignment(request());
    await install({ ...fence, workGeneration: 2, state: 'revoked' }, 1);
    await expect(issuer.resolveCurrent({ ...request(), context: { contractVersion: CONFIGURED_EVALUATION_CONTRACT, authorityRef: proof.authorityRef } })).rejects.toBeInstanceOf(ConfiguredEvaluationUnavailable);
    expect(await model('MeasurementWorkFence').countDocuments({ configuredEvaluationAuthorityRef: { $exists: true } })).toBe(0);
  });
  it('cannot issue through an actual disabled commercial control or failed current-owner read', async () => {
    await plan('disabled', 2);
    await expect(issuer.issueForAssignment(request())).rejects.toBeInstanceOf(ConfiguredEvaluationUnavailable);
    resolve.mockRejectedValue(new Error('Current owner unavailable'));
    await expect(issuer.issueForAssignment(request())).rejects.toThrow('Current owner unavailable');
    expect(await model('MeasurementWorkFence').countDocuments({ configuredEvaluationAuthorityRef: { $exists: true } })).toBe(0);
  });
  it('does not inspect an old authority after commercial disable', async () => {
    const proof=await issuer.issueForAssignment(request());
    await plan('disabled',2);
    await expect(issuer.inspectForAssignment(request(),proof.authorityRef)).rejects.toBeInstanceOf(ConfiguredEvaluationUnavailable);
  });
});
