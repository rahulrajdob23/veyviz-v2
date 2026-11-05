import {configuredHandoffOwnerFixture} from './__fixtures__/configured-handoff-owner.fixture';

import { createConnection, type Connection } from 'mongoose';

import { createHash, randomUUID } from 'node:crypto';

import { measurementWorkCanonical, type MeasurementWorkFence } from '@veyviz/contracts/dist/ai-measurement-work-v1';

import { MeasurementConfigProjectionV2Schema, type MeasurementConfigProjectionV2 } from '@veyviz/shared/dist/domain/measurement-v2';

import { MEASUREMENT_V2_DURABLE_MODELS, MeasurementConfigProjectionEntity, MeasurementConfigProjectionSchema, MeasurementConfigHandoffReceiptEntity, MeasurementConfigHandoffReceiptSchema } from '../models/measurement-v2.model';

import { MeasurementV2Service } from './measurement-v2.service';

import { AnalyticsCoreController } from '../domains/analytics-core/analytics-core.controller';

import { MeasurementConfigProjectionService } from './measurement-config-projection.service';

import { CONFIGURED_EVALUATION_CONTRACT, type ConfiguredEvaluationAuthorityPort } from './measurement-v2-configured-authority';

import { projectionFixture } from './__fixtures__/measurement-config.fixture';

import {committedAppliedAreas} from '../dashboard-stream/dashboard-change-relay';



const uri = process.env.ANALYTICS_V2_MONGO_URI;

(uri ? describe : describe.skip)('REAL Mongo D4 kernel (fixture issued authority; no live issuer/clock/coverage proof)', () => {

  let handoff:Awaited<ReturnType<typeof configuredHandoffOwnerFixture>>;

  let connection: Connection, writer: MeasurementV2Service, projector: MeasurementConfigProjectionService;

  let p: MeasurementConfigProjectionV2, now: number, clock: jest.SpyInstance;
  let pendingSchedule: Promise<void> | undefined;

  const dbName=`d4_kernel_${randomUUID().replaceAll('-','')}`;

  const oldEnv = { ...process.env }, issued = new Map<string, { fence: MeasurementWorkFence; projectionSeq: number; calibrationVersion: number }>();

  const model = (name: string) => connection.model<Record<string, any>>(name);

  const port: ConfiguredEvaluationAuthorityPort = { resolveCurrent: async request => {

    const value = issued.get(request.context.authorityRef);

    return value ? { contractVersion: CONFIGURED_EVALUATION_CONTRACT, capabilityVersion: 1, authorityRef: request.context.authorityRef,

      ...value, expiresAt: value.fence.expiresAt } : undefined;

  } };

  const context = (id: string) => ({ contractVersion: CONFIGURED_EVALUATION_CONTRACT, authorityRef: `fixture-${id}` });

  const fence = (id: string) => issued.get(context(id).authorityRef)!.fence;

  const frame = (id: string, eventId: string, sequence: number, value: number, offset = 0) => {

    const binding = p.bindings.find(row => row.measurementBindingId === id)!, at = new Date(now - 3000 + offset).toISOString();

    return { schemaVersion: 2, registryId: p.registryId, eventId, sequence, sourceInstanceId: fence(id).sourceInstanceId,

      occurredAt: at, emittedAt: at, calibrationVersion: p.calibrationVersion, projectionSeq: p.projectionSeq, deliveryMode: 'live', ruleTargets: [],

      observations: [{ geometryId: binding.geometryId, measurementBindingId: id, bindingRevisionId: binding.bindingRevisionId,

        bindingHash: binding.bindingHash, objectClass: binding.objectClass, ...(id === 'queue' ? { measurementKind: 'queue_depth', queueDepth: value } : { measurementKind: 'occupancy', occupancy: value }) }] };

  };

  const submit = (id: string, eventId: string, sequence: number, value: number, offset = 0) =>

    writer.submitConfigured('tenant-a', fence(id).publisherId, frame(id, eventId, sequence, value, offset), fence(id), context(id));

  const install = async (id: string,tenantId='tenant-a') => {

    const assigned: MeasurementWorkFence = { tenantId, registryId: p.registryId, assignmentId: `assignment-${id}`,

      measurementBindingIds: [id], publisherId: `worker-${id}`, installationRef: `installation-${id}`, sessionEpoch: 1,

      sourceInstanceId: `source-${id}`, workGeneration: 1, state: 'active', expiresAt: new Date(now + 1_800_000).toISOString() };

    const payload = { authorityEventId: randomUUID(), expectedGeneration: 0, fence: assigned };

    await writer.installMeasurementWork({ ...payload, payloadHash: createHash('sha256').update(measurementWorkCanonical(payload)).digest('hex') });

    // Test-only owner installation. No v1 DTO/body is allowed to install this real-life capability.

    await model('MeasurementWorkFence').updateOne({ kind: 'binding', tenantId, registryId: p.registryId, measurementBindingId: id },

      { $set: { configuredEvaluationContract: CONFIGURED_EVALUATION_CONTRACT, configuredEvaluationAuthorityRef: context(id).authorityRef } });

    issued.set(context(id).authorityRef, { fence: assigned, calibrationVersion: p.calibrationVersion, projectionSeq: p.projectionSeq });

  };

  beforeAll(async () => {

    connection = await createConnection(uri!, { dbName }).asPromise();

    const config = connection.model(MeasurementConfigProjectionEntity.name, MeasurementConfigProjectionSchema);

    await connection.model(MeasurementConfigHandoffReceiptEntity.name,MeasurementConfigHandoffReceiptSchema).createIndexes();

    for (const { name, schema } of MEASUREMENT_V2_DURABLE_MODELS) { const registered = connection.model(name, schema); await registered.createIndexes(); }

    model('MeasurementRuleCheckpoint'); model('MeasurementRuleDecision');

    writer = new MeasurementV2Service(connection, port); projector = new MeasurementConfigProjectionService(config); await projector.onModuleInit();

    handoff=await configuredHandoffOwnerFixture(uri!,projector);

  });

  beforeEach(async () => {

    now = Date.now(); clock = jest.spyOn(Date, 'now').mockReturnValue(now);

    process.env.MEASUREMENT_V2_INGEST_ENABLED = 'true'; process.env.MEASUREMENT_V2_RULE_ENGINE_MODE = 'active';

    process.env.MEASUREMENT_V2_COUNT_ONLY_ENABLED = 'true'; process.env.MEASUREMENT_V2_TENANT_ALLOWLIST = 'tenant-a,tenant-b';

    for(const m of Object.values(connection.models)) await m.deleteMany({});

    await handoff.reset();

    issued.clear();

    const raw = projectionFixture(), registryId = `camera-${randomUUID()}`;

    p = MeasurementConfigProjectionV2Schema.parse({ ...raw, registryId,

      geometries: raw.geometries.map(row => ({ ...row, registryId })),

      bindings: raw.bindings.map(row => ({ ...row, registryId, currentAnalyticsEnabled: false, historyAnalyticsEnabled: false })),

      rules: [{ ...raw.rules[0], registryId, ruleId: 'combined', ruleRevisionId: 'combined-revision', measurementBindingIds: ['crowd', 'queue'],

        condition: { operator: 'all', predicates: [{ predicate: 'occupancy_count', comparison: 'gte', value: 10 }, { predicate: 'queue_depth', comparison: 'gte', value: 5 }] },

        evaluationPolicy: { version: 1, mode: 'configured_affected_rules', maxAgeMs: 10_000, maxSkewMs: 3000 } }],

      geometryRevisionIdByRuleId: { combined: raw.geometryRevisionIdByRuleId['queue-rule'] } });

    await projector.project('tenant-a', p); await install('queue'); await install('crowd');

  });

  afterEach(async () => {
    // A timed-out case must settle before shared native state or the clock is reused.
    try { if (pendingSchedule) await pendingSchedule.catch(() => undefined); }
    finally { pendingSchedule = undefined; clock.mockRestore(); }
  }, 30000);

  afterAll(async () => { await handoff?.close(); process.env = oldEnv; if(connection){

    if(connection.name!==dbName||!/^d4_kernel_[a-f0-9]{32}$/.test(dbName))throw new Error('Owned fixture database identity changed');

    await connection.dropDatabase();await connection.close();} });



  it('seals both applicable rule outcomes once before any Alerts materialization and survives restart', async () => {
    const original=p.rules[0], geometry=p.geometryRevisionIdByRuleId.combined;
    p=MeasurementConfigProjectionV2Schema.parse({...p,projectionSeq:2,rules:[
      {...original,ruleId:'positive',ruleRevisionId:'positive-revision',ruleHash:`sha256:${'a'.repeat(64)}`,measurementBindingIds:['crowd'],condition:{operator:'all',predicates:[{predicate:'occupancy_count',comparison:'gte',value:10}]}},
      {...original,ruleId:'negative',ruleRevisionId:'negative-revision',ruleHash:`sha256:${'b'.repeat(64)}`,measurementBindingIds:['crowd'],condition:{operator:'all',predicates:[{predicate:'occupancy_count',comparison:'gte',value:100}]}},
    ],geometryRevisionIdByRuleId:{positive:geometry,negative:geometry}});
    await projector.project('tenant-a',p);for(const proof of issued.values())proof.projectionSeq=2;
    expect((await submit('crowd','sealed-frame',1,12)).data.result).toBe('accepted');
    const row=await model('MeasurementConfiguredAction').findOne({tenantId:'tenant-a'}).lean();
    expect(row?.receipt.completions.map((item:any)=>[item.ruleId,item.result])).toEqual([['negative','false'],['positive','true']]);
    expect(row?.receipt.obligations).toHaveLength(2);expect(row?.receipt.effects).toEqual(expect.arrayContaining([expect.objectContaining({ruleId:'positive',operation:'open'})]));
    expect(await model('AnalyticsBusinessOutbox').countDocuments({protocol:'configured_action_v1',status:'pending'})).toBe(1);
    expect((await submit('crowd','sealed-frame',1,12)).data.result).toBe('duplicate');
    const restarted=new MeasurementV2Service(connection,port);
    const read=await restarted.readConfiguredAction({tenantId:'tenant-a',registryId:p.registryId,actionId:row!.actionId,receiptHash:row!.receiptHash});
    expect(read?.data).toEqual(row!.receipt);expect(await model('MeasurementConfiguredAction').countDocuments()).toBe(1);
    const negative=row!.receipt.completions.find((item:any)=>item.ruleId==='negative');
    const decisionProof=await restarted.readConfiguredActionDecision({tenantId:'tenant-a',registryId:p.registryId,actionId:row!.actionId,receiptHash:row!.receiptHash,decisionId:negative.decisionId});
    expect(decisionProof?.data).toMatchObject({decisionKind:'current',decisionId:negative.decisionId,decisionHash:negative.decisionHash,sourceEventId:'sealed-frame',sourceEvidence:'verified_retained',checkpoint:{ruleId:'negative',condition:{result:'false'},episodeState:'none',geometry:{projectionSeq:2}}});
    expect(decisionProof?.data.checkpoint.episodeId).toBeUndefined();
    await expect(restarted.readConfiguredActionDecision({tenantId:'tenant-b',registryId:p.registryId,actionId:row!.actionId,receiptHash:row!.receiptHash,decisionId:negative.decisionId})).rejects.toThrow('configured_action_decision_unavailable');
    await expect(restarted.readConfiguredActionDecision({tenantId:'tenant-a',registryId:p.registryId,actionId:row!.actionId,receiptHash:row!.receiptHash,decisionId:'not-a-member'})).rejects.toThrow('configured_action_decision_unavailable');
    await expect(restarted.readConfiguredActionDecision({tenantId:'tenant-a',registryId:p.registryId,actionId:row!.actionId,receiptHash:'0'.repeat(64),decisionId:negative.decisionId})).rejects.toThrow('configured_action_decision_unavailable');
    const positive=row!.receipt.completions.find((item:any)=>item.ruleId==='positive');
    const lookup={tenantId:'tenant-a',registryId:p.registryId,actionId:row!.actionId,receiptHash:row!.receiptHash,decisionId:positive.decisionId};
    const milestone=await restarted.readConfiguredActionMilestone(lookup);
    expect(milestone?.data).toMatchObject({tenantId:'tenant-a',registryId:p.registryId,ruleId:'positive',checkpoint:{checkpointId:positive.decisionId,payloadHash:positive.decisionHash}});
    await expect(restarted.readConfiguredActionMilestone({...lookup,decisionId:negative.decisionId})).rejects.toThrow('configured_action_milestone_unavailable');
    await expect(restarted.readConfiguredActionMilestone({...lookup,tenantId:'tenant-b'})).rejects.toThrow('configured_action_milestone_unavailable');
    await expect(restarted.readConfiguredActionMilestone({...lookup,decisionId:'foreign-decision'})).rejects.toThrow('configured_action_milestone_unavailable');
    const milestoneRow=await model('AnalyticsBusinessOutbox').findOne({tenantId:'tenant-a',idempotencyKey:milestone!.data.milestoneId}).lean();
    await model('AnalyticsBusinessOutbox').updateOne({_id:milestoneRow!._id},{$set:{payloadHash:'0'.repeat(64)}});
    await expect(restarted.readConfiguredActionMilestone(lookup)).rejects.toThrow('configured_action_milestone_unavailable');
    await model('AnalyticsBusinessOutbox').updateOne({_id:milestoneRow!._id},{$set:{payloadHash:milestoneRow!.payloadHash}});
    expect((await restarted.readConfiguredActionMilestone(lookup))?.data).toEqual(milestone?.data);
    const reference=row!.receipt.effects.find((effect:any)=>effect.ruleId==='positive');
    const effect=await restarted.readConfiguredActionEffect({tenantId:'tenant-a',registryId:p.registryId,actionId:row!.actionId,receiptHash:row!.receiptHash,effectHash:reference.effectHash});
    expect(effect?.data.effect).toMatchObject({effectHash:reference.effectHash,operation:'open',detectionId:expect.any(String),legacyPayloadHash:expect.stringMatching(/^[a-f0-9]{64}$/)});
    const decision=await model('MeasurementRuleDecision').findOne({tenantId:'tenant-a',decisionId:reference.decisionId}).lean();
    expect(effect?.data.effect.legacyPayloadHash).toBe(decision!.originalEffects.effects[0].legacyPayloadHash);
    expect(effect?.data.effect).not.toHaveProperty('legacyPayload');
    await expect(restarted.readConfiguredActionEffect({tenantId:'tenant-a',registryId:p.registryId,actionId:row!.actionId,receiptHash:row!.receiptHash,effectHash:'0'.repeat(64)})).rejects.toThrow('configured_action_effect_unavailable');
    await expect(restarted.readConfiguredActionEffect({tenantId:'tenant-b',registryId:p.registryId,actionId:row!.actionId,receiptHash:row!.receiptHash,effectHash:reference.effectHash})).rejects.toThrow('configured_action_effect_unavailable');
    await expect(restarted.readConfiguredAction({tenantId:'tenant-b',registryId:p.registryId,actionId:row!.actionId,receiptHash:row!.receiptHash})).rejects.toThrow('configured_action_receipt_unavailable');
    await model('MeasurementRuleDecision').deleteOne({tenantId:'tenant-a',decisionId:row!.receipt.completions[0].decisionId});
    await expect(restarted.readConfiguredAction({tenantId:'tenant-a',registryId:p.registryId,actionId:row!.actionId,receiptHash:row!.receiptHash})).rejects.toThrow('configured_action_decision_unavailable');
    await expect(restarted.readConfiguredActionDecision({tenantId:'tenant-a',registryId:p.registryId,actionId:row!.actionId,receiptHash:row!.receiptHash,decisionId:negative.decisionId})).rejects.toThrow('configured_action_decision_unavailable');
    await expect(restarted.readConfiguredActionMilestone(lookup)).rejects.toThrow('configured_action_decision_unavailable');
    await model('MeasurementConfiguredAction').deleteOne({tenantId:'tenant-a',actionId:row!.actionId});
    await expect(submit('crowd','sealed-frame',1,12)).rejects.toThrow('configured_action_receipt_unavailable');
    expect(await writer.submitConfiguredDurable('tenant-a',fence('crowd').publisherId,frame('crowd','sealed-frame',1,12),fence('crowd'),context('crowd'))).toMatchObject({disposition:'retry',code:'owner_commit_unconfirmed'});
  });

  it('refuses configured writes until the explicit action identity index is admitted', async () => {
    const actions=model('MeasurementConfiguredAction');
    await actions.collection.dropIndex('measurement_configured_action_identity_v1');
    try {
      await expect(submit('crowd','index-not-admitted',1,12)).rejects.toThrow('configured_action_index_unavailable');
      expect(await model('MeasurementInbox').countDocuments()).toBe(0);
      expect(await actions.countDocuments()).toBe(0);
    } finally { await actions.createIndexes(); }
  });

  it('retains an unknown configured evaluation instead of reporting zero', async () => {
    expect((await submit('crowd','unknown-frame',1,12)).data.result).toBe('accepted');
    const row=await model('MeasurementConfiguredAction').findOne({tenantId:'tenant-a'}).lean();
    expect(row?.receipt.completions).toEqual([expect.objectContaining({ruleId:'combined',result:'unknown'})]);
    expect(row?.receipt.policyEvaluation).toBe('not_performed');
    const restarted=new MeasurementV2Service(connection,port);
    expect((await restarted.readConfiguredAction({tenantId:'tenant-a',registryId:p.registryId,actionId:row!.actionId,receiptHash:row!.receiptHash}))?.data.completions[0].result).toBe('unknown');
    const proof=await restarted.readConfiguredActionDecision({tenantId:'tenant-a',registryId:p.registryId,actionId:row!.actionId,receiptHash:row!.receiptHash,decisionId:row!.receipt.completions[0].decisionId});
    expect(proof?.data).toMatchObject({sourceEvidence:'verified_retained',checkpoint:{condition:{result:'unknown'}}});
  });

  it('holds an action when an independently assigned original source frame is lost', async () => {
    await submit('crowd','source-crowd',1,12); await submit('queue','source-queue',1,6,1000);
    const action=await model('MeasurementConfiguredAction').findOne({tenantId:'tenant-a','receipt.frameEventId':'source-queue'}).lean();
    expect(action?.receipt.completions).toEqual([expect.objectContaining({ruleId:'combined',result:'true'})]);
    expect((await writer.readConfiguredAction({tenantId:'tenant-a',registryId:p.registryId,actionId:action!.actionId,receiptHash:action!.receiptHash}))?.data.actionId).toBe(action!.actionId);
    await model('MeasurementInbox').deleteOne({tenantId:'tenant-a',eventId:'source-crowd'});
    await expect(writer.readConfiguredAction({tenantId:'tenant-a',registryId:p.registryId,actionId:action!.actionId,receiptHash:action!.receiptHash})).rejects.toThrow('configured_action_original_source_unavailable');
    await expect(writer.readConfiguredActionDecision({tenantId:'tenant-a',registryId:p.registryId,actionId:action!.actionId,receiptHash:action!.receiptHash,decisionId:action!.receipt.completions[0].decisionId})).rejects.toThrow('configured_action_original_source_unavailable');
  });

  it('preserves flag-off and count-only assigned ingestion without asking for configured authority', async () => {

    const resolve=jest.spyOn(port,'resolveCurrent');

    process.env.MEASUREMENT_V2_INGEST_ENABLED='false';

    const disabled=await writer.submitDurable('tenant-a',fence('crowd').publisherId,frame('crowd','disabled',1,12),fence('crowd'));

    expect(disabled.disposition).toBe('retry');

    expect(disabled).not.toMatchObject({code:'configured_authority_unavailable'});

    process.env.MEASUREMENT_V2_INGEST_ENABLED='true';process.env.MEASUREMENT_V2_RULE_ENGINE_MODE='off';

    const countOnly=await writer.submitAssigned('tenant-a',fence('crowd').publisherId,frame('crowd','count-only',2,12),fence('crowd'));

    expect(countOnly.data.receipt.result).toBe('accepted');expect(resolve).not.toHaveBeenCalled();

    expect(await model('MeasurementRuleDecision').countDocuments()).toBe(0);resolve.mockRestore();

  });



  it('preserves the legacy rejected receipt for a malformed assigned frame', async () => {

    const invalid={...frame('crowd','malformed-assigned',1,12),observations:'invalid'};

    const result=await writer.submitAssigned('tenant-a',fence('crowd').publisherId,invalid,fence('crowd'));

    expect(result.data.receipt).toMatchObject({result:'rejected',reason:'schema_invalid'});

    expect(await model('MeasurementRuleDecision').countDocuments()).toBe(0);

  });



  it('requires an issued current owner proof for a configured rule and uses it on the trusted assigned path', async () => {

    const attempted=frame('crowd','configured-no-issuer',1,12);

    await expect(writer.submitAssigned('tenant-a',fence('crowd').publisherId,attempted,fence('crowd'))).rejects.toThrow('configured_evaluation_issued_authority_unavailable');

    const token=process.env.INTERNAL_SERVICE_TOKEN,tokenFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;

    try {

      process.env.INTERNAL_SERVICE_TOKEN='configured-owner-fixture';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;

      const controller=new AnalyticsCoreController({} as never,undefined,writer);

      await expect(controller.submitMeasurementFrame({tenantId:'tenant-a',publisherId:fence('crowd').publisherId,body:attempted,

        assignmentAuthority:fence('crowd'),internalToken:'configured-owner-fixture'})).rejects.toThrow('configured_evaluation_issued_authority_unavailable');

    } finally {

      if(token===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=token;

      if(tokenFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=tokenFile;

    }

    expect(await model('MeasurementInbox').countDocuments()).toBe(0);

    const issuer=jest.fn(async()=>({contractVersion:CONFIGURED_EVALUATION_CONTRACT,capabilityVersion:1 as const,

      authorityRef:context('crowd').authorityRef,...issued.get(context('crowd').authorityRef)!,expiresAt:fence('crowd').expiresAt}));

    const selected=new MeasurementV2Service(connection,{...port,issueForAssignment:issuer});

    const response=await selected.submitAssigned('tenant-a',fence('crowd').publisherId,frame('crowd','configured-issued',2,12),fence('crowd'));

    expect(response.data.receipt.result).toBe('accepted');expect(issuer).toHaveBeenCalledTimes(1);

    expect(await model('MeasurementRuleDecision').countDocuments()).toBe(1);

  });



  it('keeps an assigned legacy rule without evaluation policy on the legacy path', async () => {

    const {evaluationPolicy: _ignored,...legacyRule}=p.rules[0];

    p=MeasurementConfigProjectionV2Schema.parse({...p,projectionSeq:p.projectionSeq+1,rules:[legacyRule]});

    await projector.project('tenant-a',p);

    const resolve=jest.spyOn(port,'resolveCurrent');

    const response=await writer.submitAssigned('tenant-a',fence('crowd').publisherId,frame('crowd','legacy-rule',1,12),fence('crowd'));

    expect(response.data.receipt.result).toBe('accepted');expect(resolve).not.toHaveBeenCalled();

    expect(await model('MeasurementRuleDecision').countDocuments()).toBe(0);resolve.mockRestore();

  });



  it('does not issue configured authority for a frame from another tenant or source instance', async () => {

    const issueForAssignment=jest.fn();

    const selected=new MeasurementV2Service(connection,{...port,issueForAssignment});

    const controller=new AnalyticsCoreController({} as never,undefined,selected);

    const prior=process.env.INTERNAL_SERVICE_TOKEN,priorFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;

    process.env.INTERNAL_SERVICE_TOKEN='owner-test';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;

    const before=await model('MeasurementWorkFence').find({}).sort({_id:1}).lean();

    try{

      for(const body of [{...frame('crowd','foreign-tenant',1,12),tenantId:'tenant-b'},

        {...frame('crowd','foreign-source',2,12),sourceInstanceId:'other-source'}]){

        const result=await controller.submitMeasurementFrame({tenantId:'tenant-a',publisherId:fence('crowd').publisherId,

          body,assignmentAuthority:fence('crowd'),internalToken:'owner-test'});

        expect(result.data.result).toBe('rejected');

      }

      expect(issueForAssignment).not.toHaveBeenCalled();

      expect(await model('MeasurementWorkFence').find({}).sort({_id:1}).lean()).toEqual(before.map(row =>
        row.tenantId === 'tenant-a' && row.kind === 'tenant_control' ? { ...row, usageFence: row.usageFence + 2 } : row));
      const rejected = await model('MeasurementDeadLetter').find({tenantId:'tenant-a'}).lean();
      expect(rejected).toHaveLength(2);
      for (const row of rejected) expect(row.body).toEqual({version:1,redacted:true});

      expect(await model('MeasurementInbox').countDocuments()).toBe(0);

      expect(await model('MeasurementRuleDecision').countDocuments()).toBe(0);

    }finally{

      if(prior===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=prior;

      if(priorFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=priorFile;

    }

  });



  it('commits separated compatible inputs with display/history disabled and preserves old [] semantics and exact replay', async () => {

    const old = frame('crowd', 'legacy-analysis-only', 1, 12);

    expect((await writer.submit('tenant-a', fence('crowd').publisherId, old, fence('crowd'))).data.result).toBe('accepted');

    expect(await model('RuleEpisode').countDocuments()).toBe(0); expect(await model('MeasurementRuleDecision').countDocuments()).toBe(0);

    await submit('crowd', 'occupancy-1', 2, 12);

    expect((await model('MeasurementRuleCheckpoint').findOne({}).lean())?.checkpoint.condition.result).toBe('unknown');

    const second = frame('queue', 'queue-1', 1, 6, 2000);

    expect((await writer.submitConfigured('tenant-a', fence('queue').publisherId, second, fence('queue'), context('queue'))).data.result).toBe('accepted');

    expect((await writer.submitConfigured('tenant-a', fence('queue').publisherId, second, fence('queue'), context('queue'))).data.result).toBe('duplicate');

    expect(await model('RuleEpisode').countDocuments({ active: true })).toBe(1);

    expect(await model('MeasurementRuleDecision').countDocuments()).toBe(2);

    expect(await model('MeasurementHistory').countDocuments()).toBe(0);

    const states = await model('MeasurementCurrentState').find({}).lean();

    expect(states).toHaveLength(2); for (const state of states) { expect(state).not.toHaveProperty('observation'); expect(state.evaluationEvidence).toBeDefined(); }

    const checkpoint = (await model('MeasurementRuleCheckpoint').findOne({}).lean())!.checkpoint;

    expect(checkpoint.condition.result).toBe('true'); expect(checkpoint.sources.map((source: any) => source.eventId).sort()).toEqual(['occupancy-1', 'queue-1']);

    expect(checkpoint.predicates.every((predicate: any) => predicate.run.state === 'sampled_true')).toBe(true);

    expect(checkpoint.externalCoverageGate).toBe('capture_coverage_and_clock_authority_unavailable');

  });



  it('out-of-window, wrong-camera and explicit wrong revision cannot create a guessed join', async () => {

    await submit('crowd', 'occupancy-stale', 1, 12);

    const base = now; now += 18_000; clock.mockReturnValue(now);

    const late = { ...frame('queue', 'queue-late', 1, 6), occurredAt: new Date(base + 12_000).toISOString(), emittedAt: new Date(base + 12_000).toISOString() };

    expect((await writer.submitConfigured('tenant-a', fence('queue').publisherId, late, fence('queue'), context('queue'))).data.result).toBe('accepted');

    expect(await model('RuleEpisode').countDocuments()).toBe(0);

    expect((await model('MeasurementRuleCheckpoint').findOne({}).lean())?.checkpoint.condition.result).toBe('unknown');

    await expect(writer.submitConfigured('tenant-a', fence('queue').publisherId, { ...late, registryId: 'foreign-camera' }, fence('queue'), context('queue'))).rejects.toMatchObject({ status: 503 });

    const wrong = { ...frame('queue', 'wrong-hash', 2, 6), observations: frame('queue', 'unused', 2, 6).observations.map(row => ({ ...row, bindingHash: `sha256:${'b'.repeat(64)}` })) };

    expect((await writer.submitConfigured('tenant-a', fence('queue').publisherId, wrong, fence('queue'), context('queue'))).data.reason).toBe('binding_revision_mismatch');

    expect(await model('RuleEpisode').countDocuments()).toBe(0);

  });



  it('configured ANY preserves unknown-to-false/true branches while aggregate stays true; legacy/unsupported siblings cannot use this cutover', async()=>{

    p=MeasurementConfigProjectionV2Schema.parse({...p,projectionSeq:2,rules:p.rules.map(rule=>({...rule,ruleRevisionId:'any-revision',

      ruleHash:`sha256:${'b'.repeat(64)}`,condition:{...rule.condition,operator:'any'}}))});

    await projector.project('tenant-a',p);for(const proof of issued.values())proof.projectionSeq=2;

    await submit('crowd','any-crowd',1,12);

    const first=(await model('MeasurementRuleCheckpoint').findOne({}).lean())!.checkpoint;

    expect(first.condition.result).toBe('true');expect(first.predicates[1]).toMatchObject({result:'unknown',bindingIds:[],run:{state:'unknown'}});

    expect(first.sources.map((source:any)=>source.measurementBindingId)).toEqual(['crowd']);

    await submit('queue','any-queue-false',1,0,1000);await submit('queue','any-queue-true',2,6,2000);await submit('queue','any-queue-false-again',3,0,3000);

    expect(await model('RuleEpisode').countDocuments()).toBe(1);

    expect(await model('AnalyticsBusinessOutbox').countDocuments({command:'alerts.rule-episode.observe'})).toBe(3);

    const last=(await model('MeasurementRuleCheckpoint').findOne({}).lean())!.checkpoint;

    expect(last.condition.result).toBe('true');expect(last.predicates[1].result).toBe('false');

    expect(last.predicates[0].run.positiveSince).toBe(first.predicates[0].run.positiveSince);

    expect(last.predicates[0].evidence.sampleCount).toBe(1);

    expect(await model('AnalyticsBusinessOutbox').countDocuments({protocol:'rule_milestone_v1'})).toBe(4);

  });



  it('concurrent complementary commits open once and owner checkpoint/count/source pages remain pinned and scoped', async () => {

    const results = await Promise.all([submit('crowd', 'occupancy-race', 1, 12), submit('queue', 'queue-race', 1, 6, 2000)]);

    expect(results.every(result => result.data.result === 'accepted')).toBe(true); expect(await model('RuleEpisode').countDocuments()).toBe(1);

    const episode = await model('RuleEpisode').findOne({}).lean();

    await submit('queue', 'queue-next', 2, 6, 3000);

    const scope = { tenantId: 'tenant-a', registryId: p.registryId, ruleId: 'combined', episodeId: episode!.episodeId };

    const snapshot = (await writer.readCommittedRuleCheckpoint(scope)).data as any;

    expect(snapshot.quality.status).toBe('complete'); expect(snapshot.quality.continuity).toBe('sampled_only');

    const page = (await writer.readRuleCountCut({ ...scope, snapshotToken: snapshot.snapshotToken,

      countCutId: snapshot.checkpoint.counts.countCutId, limit: 1 })).data as any;

    expect(page.qualifyingDecisionThrough).toBe(2); expect(page.quality.status).toBe('incomplete'); expect(page.items).toHaveLength(1);

    const rest = (await writer.readRuleCountCut({ ...scope, snapshotToken: snapshot.snapshotToken, countCutId: snapshot.checkpoint.counts.countCutId,

      limit: 100, after: page.next })).data as any;

    expect(rest.quality.status).toBe('complete'); expect(rest.items).toHaveLength(1);

    const outside=(await writer.readRuleCountCut({...scope,snapshotToken:snapshot.snapshotToken,countCutId:snapshot.checkpoint.counts.countCutId,

      limit:100,after:snapshot.throughDecision+1})).data as any;

    expect(outside.quality).toMatchObject({status:'unknown',reason:'snapshot_cursor_outside_cut'});

    const sources = (await writer.readRuleSources({ ...scope, checkpointId: rest.items[0].sourceRangeRef })).data as any;

    expect(sources.sources).toHaveLength(2); expect(sources.sources.every((source: any) => source.reference.eventId)).toBe(true);

    const through = snapshot.throughDecision;

    const firstDecision=await model('MeasurementRuleDecision').findOne({...scope}).sort({decisionSequence:1}).lean();

    const effectRequest={...scope,streamGeneration:snapshot.checkpoint.streamGeneration,throughDecision:through,

      episodeFirstDecision:firstDecision!.decisionSequence,afterDecision:firstDecision!.decisionSequence-1,

      snapshotToken:snapshot.snapshotToken,anchorHash:snapshot.checkpoint.payloadHash,countCutId:snapshot.checkpoint.counts.countCutId,limit:20};

    const effects=(await writer.readRuleEffects(effectRequest)).data as any;

    expect(effects.quality.status).toBe('complete');expect(effects.items).toHaveLength(2);

    expect(effects.items.map((item:any)=>item.originalEffects.effects[0].operation)).toEqual(['open','observe']);

    for(const item of effects.items){

      const effect=item.originalEffects.effects[0],intent=await model('AnalyticsBusinessOutbox').findOne({

        episodeId:scope.episodeId,command:`alerts.rule-episode.${effect.operation}`,'payload.sourceEventId':item.sourceEventId}).lean();

      expect(effect.transportPayloadHash).toBe(intent!.payloadHash);expect(effect.legacyPayload).toEqual(intent!.payload);

    }

    const saved=await model('MeasurementRuleDecision').findOne({decisionId:effects.items[1].decisionId}).lean();

    await model('MeasurementRuleDecision').updateOne({_id:saved!._id},{$unset:{originalEffects:1}});

    expect(((await writer.readRuleEffects(effectRequest)).data as any).quality.status).toBe('unknown');

    await model('MeasurementRuleDecision').updateOne({_id:saved!._id},{$set:{originalEffects:saved!.originalEffects}});

    expect(((await writer.readRuleEffects({...effectRequest,tenantId:'tenant-b'})).data as any).quality.status).toBe('unknown');

    await submit('queue', 'after-snapshot', 3, 7, 4000);

    const old = (await writer.readRuleEvidence({ ...scope, snapshotToken: snapshot.snapshotToken, limit: 100 })).data as any;

    expect(old.throughDecision).toBe(through); expect(old.items.every((row: any) => row.checkpoint.decisionThrough <= through)).toBe(true);

    expect(((await writer.readRuleEvidence({ ...scope, tenantId: 'tenant-b', snapshotToken: snapshot.snapshotToken, limit: 100 })).data as any).quality.status).toBe('unknown');

    await model('MeasurementRuleDecision').deleteOne({ tenantId: 'tenant-a', registryId: p.registryId, decisionSequence: 1 });

    expect(((await writer.readCommittedRuleCheckpoint(scope)).data as any).quality.status).toBe('unknown');

  });



  it('DB failure rolls back decision/episode/outbox together; unknown postcommit ACK replays one effect', async () => {

    await submit('crowd', 'occupancy-before-crash', 1, 12);

    const decisions = model('MeasurementRuleDecision'), fault = jest.spyOn(decisions, 'create').mockRejectedValueOnce(new Error('injected DB failure') as never);

    await expect(submit('queue', 'queue-crash', 1, 6, 2000)).rejects.toThrow('injected DB failure'); fault.mockRestore();

    expect(await model('RuleEpisode').countDocuments()).toBe(0); expect(await model('AnalyticsBusinessOutbox').countDocuments({protocol:'configured_action_v1'})).toBe(1);
    expect(await model('MeasurementConfiguredAction').countDocuments()).toBe(1); expect(await model('AnalyticsBusinessOutbox').countDocuments({command:'alerts.rule-episode.open'})).toBe(0);

    const original = (writer as any).writeFrame.bind(writer);

    const lost = jest.spyOn(writer as any, 'writeFrame').mockImplementationOnce(async (...args: any[]) => { await original(...args); throw new Error('response lost after commit'); });

    const input = frame('queue', 'queue-crash', 1, 6, 2000);

    expect((await writer.submitConfiguredDurable('tenant-a', fence('queue').publisherId, input, fence('queue'), context('queue'))).disposition).toBe('committed');

    lost.mockRestore();

    expect((await writer.submitConfiguredDurable('tenant-a', fence('queue').publisherId, input, fence('queue'), context('queue'))).disposition).toBe('duplicate-committed');

    expect(await model('RuleEpisode').countDocuments()).toBe(1); expect(await model('MeasurementRuleDecision').countDocuments()).toBe(2);

    expect(await model('AnalyticsBusinessOutbox').countDocuments({ command: 'alerts.rule-episode.open' })).toBe(1);

  });



  it('withdrawal rejects stale authority at the owner fence; active withdrawal and expiry append unknown/close facts without fake positives', async () => {

    await submit('crowd', 'occupancy-before-withdrawal', 1, 12); await submit('queue', 'queue-before-withdrawal', 1, 6, 2000);

    const before = (await model('MeasurementRuleCheckpoint').findOne({}).lean())!.checkpoint;

    clock.mockReturnValue(now + 20_000); await writer.sweepEpisodes(now + 20_000);

    const expired = (await model('MeasurementRuleCheckpoint').findOne({}).lean())!.checkpoint;

    expect(expired.condition.result).toBe('unknown'); expect(expired.counts.qualifyingDecisionThrough).toBe(before.counts.qualifyingDecisionThrough);

    expect(expired.predicates.every((predicate: any) => predicate.run.state === 'unknown' && predicate.run.positiveSince === undefined)).toBe(true);

    expect(await model('RuleEpisode').countDocuments({ active: true })).toBe(1); // grace expiry never fabricates clear.

    const withdrawn = { ...p, projectionSeq: 2, projectedAt: new Date(now + 20_000).toISOString(), rules: [], geometryRevisionIdByRuleId: {} };

    await projector.project('tenant-a', withdrawn);

    expect(await model('RuleEpisode').countDocuments({ active: true })).toBe(0);

    const after = await model('MeasurementRuleCheckpoint').findOne({}).lean();

    expect(after?.active).toBe(false); expect(after?.checkpoint.episodeState).toBe('closed');

    expect(after?.checkpoint.counts.qualifyingDecisionThrough).toBe(before.counts.qualifyingDecisionThrough);

    const input = { ...frame('queue', 'withdrawn-old-frame', 2, 6), occurredAt: new Date(now + 17_000).toISOString(), emittedAt: new Date(now + 17_000).toISOString() };

    expect((await writer.submitConfigured('tenant-a', fence('queue').publisherId, input, fence('queue'), context('queue'))).data.reason).toBe('configuration_stale');

    expect(await model('RuleEpisode').countDocuments()).toBe(1);

  });



  it('keeps first recorded zero inside the sample interval with current display disabled and keeps legacy analysis-only unchanged',async()=>{

    p=MeasurementConfigProjectionV2Schema.parse({...p,projectionSeq:2,bindings:p.bindings.map(binding=>({...binding,historyAnalyticsEnabled:true}))});

    await projector.project('tenant-a',p);

    const positive=frame('queue','history-positive',1,12),zero=frame('queue','history-first-zero',2,0,1000);

    await writer.submit('tenant-a',fence('queue').publisherId,positive,fence('queue'));

    await writer.submit('tenant-a',fence('queue').publisherId,zero,fence('queue'));

    const rows=await model('MeasurementHistory').find({measurementBindingId:'queue'}).sort({occurredAt:1}).lean();

    expect(rows.map(row=>[row.observation.queueDepth,row.occurredAt])).toEqual([[12,Date.parse(positive.occurredAt)],[0,Date.parse(zero.occurredAt)]]);

    expect(await model('RuleEpisode').countDocuments()).toBe(0);expect(await model('MeasurementRuleDecision').countDocuments()).toBe(0);

  });



  it('out-of-order history compares the preceding captured neighbour rather than borrowing a closer future zero',async()=>{

    p=MeasurementConfigProjectionV2Schema.parse({...p,projectionSeq:2,bindings:p.bindings.map(binding=>({...binding,historyAnalyticsEnabled:true}))});

    await projector.project('tenant-a',p);

    for(const [eventId,sequence,value,offset] of [['first-positive',1,12,0],['future-zero',2,0,4000],['constant-earlier',3,12,2000],['actual-earlier-zero',4,0,3000]] as const)

      await writer.submit('tenant-a',fence('queue').publisherId,frame('queue',eventId,sequence,value,offset),fence('queue'));

    const rows=await model('MeasurementHistory').find({measurementBindingId:'queue'}).sort({occurredAt:1}).lean();

    expect(rows.map(row=>row.eventId)).toEqual(['first-positive','actual-earlier-zero','future-zero']);

    expect(rows.map(row=>row.observation.queueDepth)).toEqual([12,0,0]);

    expect(await model('MeasurementInbox').countDocuments()).toBe(4);

  });



  it('takeover withdraws predicate support atomically; old proof and an uninstalled replacement purpose create no effects',async()=>{

    await submit('crowd','crowd-before-takeover',1,12);await submit('queue','queue-before-takeover',1,6,2000);

    const before=(await model('MeasurementRuleCheckpoint').findOne({}).lean())!.checkpoint,previous=fence('queue');

    const replacement:MeasurementWorkFence={...previous,workGeneration:2,publisherId:'worker-replacement',sourceInstanceId:'source-replacement'};

    const payload={authorityEventId:randomUUID(),expectedGeneration:1,fence:replacement};

    const request={...payload,payloadHash:createHash('sha256').update(measurementWorkCanonical(payload)).digest('hex')};

    await writer.installMeasurementWork(request);

    const broken=(await model('MeasurementRuleCheckpoint').findOne({}).lean())!.checkpoint;

    expect(broken.predicates[1]).toMatchObject({result:'unknown',run:{state:'unknown',reason:'assignment_changed'}});

    expect(broken.predicates[0]).toEqual(before.predicates[0]);expect(broken.counts.qualifyingDecisionThrough).toBe(1);

    expect(broken.decisionThrough).toBe(before.decisionThrough+1);

    await writer.installMeasurementWork(request);

    expect(await model('MeasurementRuleDecision').countDocuments()).toBe(broken.decisionThrough);

    expect((await submit('queue','withdrawn-writer',2,6,3000)).data.reason).toBe('capability_disabled');

    issued.set(context('queue').authorityRef,{fence:replacement,calibrationVersion:p.calibrationVersion,projectionSeq:p.projectionSeq});

    expect((await submit('queue','uninstalled-replacement-purpose',1,6,3000)).data.reason).toBe('capability_disabled');

    expect(await model('MeasurementRuleDecision').countDocuments()).toBe(broken.decisionThrough);

    // Only the test issuer fixture can install purpose; the D1 v1 install above never does.

    await model('MeasurementWorkFence').updateOne({kind:'binding',registryId:p.registryId,measurementBindingId:'queue'},

      {$set:{configuredEvaluationContract:CONFIGURED_EVALUATION_CONTRACT,configuredEvaluationAuthorityRef:context('queue').authorityRef}});

    expect((await submit('queue','replacement-sampled-reading',2,6,3000)).data.result).toBe('accepted');

    const restored=(await model('MeasurementRuleCheckpoint').findOne({}).lean())!.checkpoint;

    expect(restored.predicates[1].run).toMatchObject({state:'sampled_true',positiveSince:frame('queue','unused',2,6,3000).occurredAt});

    expect(restored.predicates[1].run.generation).toBeGreaterThan(before.predicates[1].run.generation);

    expect(await model('RuleEpisode').countDocuments()).toBe(1);

  });



  it('schedule end appends the legacy close and scoped sibling close at the actual boundary in one transaction',async()=>{

    const captured=now-3000,start=Math.floor((captured%86_400_000)/60_000),end=(start+1)%1440;

    p=MeasurementConfigProjectionV2Schema.parse({...p,projectionSeq:2,rules:p.rules.map(rule=>({...rule,schedule:{mode:'windows',timezone:'UTC',

      windows:[{days:['mon','tue','wed','thu','fri','sat','sun'],startMinuteOfDay:start,endMinuteOfDay:end}]}}))});

    await projector.project('tenant-a',p);for(const proof of issued.values())proof.projectionSeq=2;

    await submit('crowd','scheduled-crowd',1,12);await submit('queue','scheduled-queue',1,6);

    expect(await model('RuleEpisode').countDocuments({active:true})).toBe(1);

    const boundary=Math.floor(captured/60_000)*60_000+60_000;

    await writer.sweepEpisodes(boundary+1);

    const legacy=await model('AnalyticsBusinessOutbox').findOne({command:'alerts.rule-episode.close'}).lean();

    const sibling=await model('AnalyticsBusinessOutbox').findOne({protocol:'rule_milestone_v1','payload.kind':'closed'}).lean();

    expect(legacy?.payload).toMatchObject({closedAt:new Date(boundary).toISOString(),reason:'schedule_ended'});

    expect(sibling?.payload).toMatchObject({boundary:'schedule_end',close:{closedAt:new Date(boundary).toISOString(),reason:'schedule_ended'},

      checkpoint:{episodeState:'closed',condition:{result:'unknown'},counts:{qualifyingDecisionThrough:1}}});

    expect(await model('RuleEpisode').countDocuments({active:true})).toBe(0);

    const closeDecision=await model('MeasurementRuleDecision').findOne({'checkpoint.episodeState':'closed'}).lean();

    expect(closeDecision?.originalEffects.effects[0]).toMatchObject({operation:'close',legacyPayload:legacy!.payload});

  });



  it('one frame closes the prior scheduled episode before opening its successor without relabeling either original effect',()=>{
    const startedAt=performance.now();
    const progress=(stage:'start'|'projection'|'crowd'|'queue'|'prior'|'successor'|'decisions'|'action'|'boundary'|'effect'|'checkpoint'|'page'|'settled')=>
      console.info(JSON.stringify({case:'scheduled-successor',stage,elapsedMs:performance.now()-startedAt}));
    const work=(async()=>{progress('start');

    const captured=now-3000,start=Math.floor((captured%86_400_000)/60_000),days=['mon','tue','wed','thu','fri','sat','sun'];

    p=MeasurementConfigProjectionV2Schema.parse({...p,projectionSeq:2,rules:p.rules.map(rule=>({...rule,condition:{...rule.condition,operator:'any'},

      schedule:{mode:'windows',timezone:'UTC',windows:[{days,startMinuteOfDay:start,endMinuteOfDay:(start+1)%1440},

        {days,startMinuteOfDay:(start+2)%1440,endMinuteOfDay:(start+3)%1440}]}}))});

    await projector.project('tenant-a',p);for(const proof of issued.values())proof.projectionSeq=2;progress('projection');

    await submit('crowd','old-window-crowd',1,12);progress('crowd');await submit('queue','old-window-queue',1,6);progress('queue');

    const old=await model('RuleEpisode').findOne({active:true}).lean();progress('prior');

    const closedAt=Math.floor(captured/60_000)*60_000+60_000;

    now=closedAt+60_000+3000;clock.mockReturnValue(now);

    expect((await submit('crowd','next-window-crowd',2,12)).data.result).toBe('accepted');progress('successor');

    const current=await model('RuleEpisode').findOne({active:true}).lean();expect(current!.episodeId).not.toBe(old!.episodeId);

    const closed=await model('MeasurementRuleDecision').findOne({episodeId:old!.episodeId,'checkpoint.episodeState':'closed'}).lean();

    const opened=await model('MeasurementRuleDecision').findOne({episodeId:current!.episodeId}).lean();progress('decisions');

    expect(closed!.decisionSequence+1).toBe(opened!.decisionSequence);

    expect(closed!.checkpoint.occurredAt).toBe(new Date(closedAt).toISOString());

    expect(closed!.originalEffects.effects).toHaveLength(1);expect(opened!.originalEffects.effects).toHaveLength(1);
    const action=await model('MeasurementConfiguredAction').findOne({tenantId:'tenant-a','receipt.frameEventId':'next-window-crowd'}).lean();progress('action');
    expect(action?.receipt.obligations).toHaveLength(1);
    expect(action?.receipt.boundaryCompletions).toEqual([expect.objectContaining({decisionId:closed!.decisionId,decisionHash:closed!.payloadHash,effectsHash:closed!.originalEffects.bundleHash})]);
    const boundaryProof=await writer.readConfiguredActionDecision({tenantId:'tenant-a',registryId:p.registryId,actionId:action!.actionId,receiptHash:action!.receiptHash,decisionId:closed!.decisionId});
    progress('boundary');expect(boundaryProof?.data).toMatchObject({decisionKind:'boundary',decisionId:closed!.decisionId,checkpoint:{episodeId:old!.episodeId,episodeState:'closed'}});
    expect(action?.receipt.completions).toEqual([expect.objectContaining({decisionId:opened!.decisionId})]);
    expect(action?.receipt.effects).toEqual(expect.arrayContaining([expect.objectContaining({decisionId:closed!.decisionId,operation:'close'}),expect.objectContaining({decisionId:opened!.decisionId,operation:'open'})]));
    const closeRef=action!.receipt.effects.find((effect:any)=>effect.decisionId===closed!.decisionId);
    expect((await writer.readConfiguredActionEffect({tenantId:'tenant-a',registryId:p.registryId,actionId:action!.actionId,receiptHash:action!.receiptHash,effectHash:closeRef.effectHash}))?.data.effect.operation).toBe('close');progress('effect');

    expect(closed!.originalEffects.effects[0]).toMatchObject({operation:'close',episodeId:old!.episodeId,

      legacyPayload:{episodeId:old!.episodeId,closedAt:new Date(closedAt).toISOString()}});

    expect(opened!.originalEffects.effects[0]).toMatchObject({operation:'open',episodeId:current!.episodeId,

      legacyPayload:{episodeId:current!.episodeId,sourceEventId:'next-window-crowd'}});

    const first=(await writer.readCommittedRuleCheckpoint({tenantId:'tenant-a',registryId:p.registryId,ruleId:'combined',episodeId:current!.episodeId})).data as any;progress('checkpoint');

    const page=(await writer.readRuleEffects({tenantId:'tenant-a',registryId:p.registryId,ruleId:'combined',episodeId:current!.episodeId,

      streamGeneration:first.checkpoint.streamGeneration,episodeFirstDecision:opened!.decisionSequence,afterDecision:opened!.decisionSequence-1,

      throughDecision:first.throughDecision,anchorHash:first.checkpoint.payloadHash,countCutId:first.checkpoint.counts.countCutId,limit:20})).data as any;

    progress('page');expect(page.quality.status).toBe('complete');expect(page.items.map((item:any)=>item.decisionSequence)).toEqual([opened!.decisionSequence]);

    progress('settled');
    })();pendingSchedule=work;return work;
  },5000);


  it.each(['inactive','without-configured-policy','mapped-geometry'])('configuration %s captures the real close before invalidating its checkpoint',async variant=>{

    await submit('crowd','config-crowd',1,12);await submit('queue','config-queue',1,6,2000);

    let next:any={...p,projectionSeq:2,projectedAt:new Date(now).toISOString()};

    if(variant==='inactive'){

      // Topology's owner projection omits inactive rule revisions.

      next.rules=[];

      next.geometryRevisionIdByRuleId={};

    }

    if(variant==='without-configured-policy')next.rules=p.rules.map(({evaluationPolicy:_policy,...rule})=>rule);

    if(variant==='mapped-geometry'){

      next.geometries=p.geometries.map(geometry=>({...geometry,geometryRevisionId:'changed-geometry-revision'}));

      next.geometryRevisionIdByRuleId={combined:'changed-geometry-revision'};

      next.geometryRevisionIdByMeasurementBindingId=Object.fromEntries(p.bindings.map(binding=>[binding.measurementBindingId,'changed-geometry-revision']));

    }

    expect((await projector.project('tenant-a',next)).data.status).toBe('accepted');

    expect(await model('RuleEpisode').countDocuments({active:true})).toBe(0);

    const intent=await model('AnalyticsBusinessOutbox').findOne({command:'alerts.rule-episode.close'}).lean();

    const decision=await model('MeasurementRuleDecision').findOne({'checkpoint.episodeState':'closed'}).lean();

    expect(intent!.payload.reason).toBe('configuration_changed');

    expect(decision!.originalEffects.effects[0]).toMatchObject({operation:'close',legacyPayload:intent!.payload});

    expect((await model('MeasurementRuleCheckpoint').findOne({}).lean())!.active).toBe(false);

  });



  it('a proof resolved before configuration withdrawal cannot commit after its owner transaction',async()=>{

    await submit('crowd','crowd-before-config-race',1,12);await submit('queue','queue-before-config-race',1,6,2000);

    let release!:()=>void,entered!:()=>void;const held=new Promise<void>(resolve=>{release=resolve;}),observed=new Promise<void>(resolve=>{entered=resolve;});

    const original=port.resolveCurrent.bind(port);

    const resolver=jest.spyOn(port,'resolveCurrent').mockImplementationOnce(async request=>{const proof=await original(request);entered();await held;return proof;});

    const pending=submit('queue','read-before-withdrawal',2,6,3000);

    try{

      await observed;

      await projector.project('tenant-a',{...p,projectionSeq:2,projectedAt:new Date(now).toISOString(),rules:[],geometryRevisionIdByRuleId:{}});

      const count=await model('MeasurementRuleDecision').countDocuments();release();

      expect((await pending).data.reason).toBe('configuration_stale');

      expect(await model('MeasurementRuleDecision').countDocuments()).toBe(count);

      expect(await model('RuleEpisode').countDocuments({active:true})).toBe(0);

      expect((await model('MeasurementRuleCheckpoint').findOne({}).lean())?.checkpoint.episodeState).toBe('closed');

    }finally{release();await pending.catch(()=>undefined);resolver.mockRestore();}

  });



  it('mixed stale/fresh packed bindings commit the fresh zero and only its current-only notice',async()=>{

    const registryId=`mixed-${randomUUID()}`;

    p=MeasurementConfigProjectionV2Schema.parse({...p,registryId,bindings:p.bindings.map(binding=>({...binding,registryId,currentAnalyticsEnabled:true})),

      geometries:p.geometries.map(geometry=>({...geometry,registryId})),rules:p.rules.map(rule=>({...rule,registryId}))});

    await projector.project('tenant-a',p);

    const bundle:MeasurementWorkFence={...fence('queue'),registryId,assignmentId:'mixed-bundle',measurementBindingIds:['crowd','queue'],publisherId:'mixed-worker',sourceInstanceId:'mixed-source'};

    const payload={authorityEventId:randomUUID(),expectedGeneration:0,fence:bundle};

    await writer.installMeasurementWork({...payload,payloadHash:createHash('sha256').update(measurementWorkCanonical(payload)).digest('hex')});

    const queue={...frame('queue','mixed-seed',5,6),sourceInstanceId:bundle.sourceInstanceId};

    await writer.submit('tenant-a',bundle.publisherId,queue,bundle);

    const packed={...frame('queue','mixed-fresh-zero',4,6,1000),sourceInstanceId:bundle.sourceInstanceId,

      observations:[...frame('queue','unused-q',4,6,1000).observations,...frame('crowd','unused-c',4,0,1000).observations]};

    expect((await writer.submit('tenant-a',bundle.publisherId,packed,bundle)).data.reason).toBe('stale_replay');

    const inbox=await model('MeasurementInbox').findOne({eventId:packed.eventId}).lean();

    expect(inbox?.appliedBindingChanges.map((change:any)=>[change.measurementBindingId,change.result,change.currentAdvanced]))

      .toEqual([['queue','stale',false],['crowd','advanced',true]]);

    const notices=committedAppliedAreas(inbox as never);

    expect(notices).toEqual([expect.objectContaining({cameraId:registryId,perimeterId:`measurement-v2:${registryId}:crowd`,sourceEventId:packed.eventId})]);

    const states=await model('MeasurementCurrentState').find({registryId}).lean();

    expect(states.find(row=>row.measurementBindingId==='queue')?.observation.queueDepth).toBe(6);

    expect(states.find(row=>row.measurementBindingId==='crowd')?.observation.occupancy).toBe(0);

  });



  it('purges real configured decisions/checkpoints without touching the other tenant owner facts and is idempotent',async()=>{

    await submit('crowd','purge-a-crowd',1,12);await submit('queue','purge-a-queue',1,6,2000);

    const registryId=`tenant-b-camera-${randomUUID()}`;

    p=MeasurementConfigProjectionV2Schema.parse({...p,tenantId:'tenant-b',registryId,

      geometries:p.geometries.map(row=>({...row,tenantId:'tenant-b',registryId})),bindings:p.bindings.map(row=>({...row,tenantId:'tenant-b',registryId})),

      rules:p.rules.map(row=>({...row,tenantId:'tenant-b',registryId}))});

    await projector.project('tenant-b',p);await install('queue','tenant-b');await install('crowd','tenant-b');

    for(const id of ['crowd','queue'])expect((await writer.submitConfigured('tenant-b',fence(id).publisherId,

      frame(id,`purge-b-${id}`,1,id==='crowd'?12:6),fence(id),context(id))).data.result).toBe('accepted');

    const before=await model('MeasurementRuleDecision').find({tenantId:'tenant-b'}).sort({decisionSequence:1}).lean();

    expect(before).toHaveLength(2);expect(await model('MeasurementRuleCheckpoint').countDocuments({tenantId:'tenant-b'})).toBe(1);

    const removed=await writer.purgeTenant('tenant-a');expect(removed.measurementRuleCheckpoints).toBe(1);expect(removed.measurementRuleDecisions).toBe(2);

    expect(await model('MeasurementRuleDecision').countDocuments({tenantId:'tenant-a'})).toBe(0);

    expect(await model('MeasurementRuleCheckpoint').countDocuments({tenantId:'tenant-a'})).toBe(0);

    expect(await model('MeasurementRuleDecision').find({tenantId:'tenant-b'}).sort({decisionSequence:1}).lean()).toEqual(before);

    expect(await model('MeasurementRuleCheckpoint').countDocuments({tenantId:'tenant-b'})).toBe(1);

    expect(Object.values(await writer.purgeTenant('tenant-a')).every(count=>count===0)).toBe(true);

    await writer.purgeTenant('tenant-b');await projector.purgeTenant('tenant-b');

  });



  (process.env.D4_FULL_OWNER_COUNT_FIXTURE==='true'?it:it.skip)('twenty rules retain all 600 one-second capture points and one close each with bounded material intents (controlled event time, not a live ten-minute capacity award)',async()=>{

    const prototype=p.rules[0],rules=Array.from({length:20},(_,index)=>({...prototype,ruleId:`twenty-${index}`,ruleRevisionId:`twenty-revision-${index}`,

      measurementBindingIds:['queue'],condition:{operator:'all' as const,predicates:[{predicate:'queue_depth' as const,comparison:'gte' as const,value:5}]}}));

    p=MeasurementConfigProjectionV2Schema.parse({...p,projectionSeq:2,rules,

      bindings:p.bindings.map(binding=>({...binding,currentAnalyticsEnabled:binding.measurementBindingId==='queue',historyAnalyticsEnabled:binding.measurementBindingId==='queue'})),

      geometryRevisionIdByRuleId:Object.fromEntries(rules.map(rule=>[rule.ruleId,p.geometryRevisionIdByMeasurementBindingId.queue]))});

    await projector.project('tenant-a',p);for(const proof of issued.values())proof.projectionSeq=2;

    const start=now;

    for(let tick=0;tick<600;tick++){

      clock.mockReturnValue(start+tick*1000);

      const capture=new Date(start+tick*1000).toISOString(),input={...frame('queue',`twenty-${tick}`,tick+1,6),occurredAt:capture,emittedAt:capture};

      expect((await writer.submitConfigured('tenant-a',fence('queue').publisherId,input,fence('queue'),context('queue'))).data.result).toBe('accepted');

    }

    clock.mockReturnValue(start+600_000);

    const capture=new Date(start+600_000).toISOString(),clear={...frame('queue','twenty-close',601,0),occurredAt:capture,emittedAt:capture};

    await writer.submitConfigured('tenant-a',fence('queue').publisherId,clear,fence('queue'),context('queue'));

    expect(await model('RuleEpisode').countDocuments()).toBe(20);expect(await model('RuleEpisode').countDocuments({active:true})).toBe(0);

    expect(await model('MeasurementRuleDecision').countDocuments({qualifying:true})).toBe(12_000);

    expect(await model('MeasurementRuleDecision').countDocuments()).toBe(12_020);

    expect(await model('AnalyticsBusinessOutbox').countDocuments({command:'alerts.rule-episode.open'})).toBe(20);

    expect(await model('AnalyticsBusinessOutbox').countDocuments({command:'alerts.rule-episode.observe'})).toBe(11_980);

    expect(await model('AnalyticsBusinessOutbox').countDocuments({command:'alerts.rule-episode.close'})).toBe(20);

    expect(await model('AnalyticsBusinessOutbox').countDocuments({protocol:'rule_milestone_v1'})).toBe(40);

    const heads=await model('MeasurementRuleCheckpoint').find({}).lean();

    expect(heads.every(head=>head.checkpoint.counts.qualifyingDecisionThrough===600&&head.checkpoint.episodeState==='closed')).toBe(true);

    // 600 points span 599 seconds; no implementation may relabel them as certified 600-second continuity.

    expect(heads.every(head=>head.checkpoint.externalCoverageGate==='capture_coverage_and_clock_authority_unavailable')).toBe(true);

  },300_000);

});

