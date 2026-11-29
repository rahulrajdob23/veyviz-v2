import { AnalyticsCoreController } from './analytics-core.controller';
import { transportFixture } from '../../measurement-stream/measurement-stream.fixture';

describe('AnalyticsCoreController dashboard read-model ownership', () => {
  it('passes the authenticated tenant capability from the exact owner to the scalar owner', () => {
    const oldToken = process.env.INTERNAL_SERVICE_TOKEN, oldFile = process.env.INTERNAL_SERVICE_TOKEN_FILE;
    process.env.INTERNAL_SERVICE_TOKEN = 'capability-test-token'; delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    const intake = { supportsTenant: jest.fn().mockReturnValue(true) };
    const writer = { capabilities: jest.fn().mockReturnValue({ data: {} }) };
    const controller = new AnalyticsCoreController({} as never, undefined, writer as never, intake as never);
    try {
      expect(() => controller.readMeasurementCapabilities({ tenantId: 'tenant-a', internalToken: 'wrong' })).toThrow();
      expect(intake.supportsTenant).not.toHaveBeenCalled();
      controller.readMeasurementCapabilities({ tenantId: 'tenant-a', internalToken: 'capability-test-token' });
      expect(intake.supportsTenant).toHaveBeenCalledWith('tenant-a');
      expect(writer.capabilities).toHaveBeenCalledWith('tenant-a', true);
    } finally {
      if (oldToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = oldToken;
      if (oldFile === undefined) delete process.env.INTERNAL_SERVICE_TOKEN_FILE; else process.env.INTERNAL_SERVICE_TOKEN_FILE = oldFile;
    }
  });
  it('routes commissioned capability and projection through the same exact camera assignment', () => {
    const originalEnv = process.env;
    process.env = { ...originalEnv, INTERNAL_SERVICE_TOKEN: 'commissioning-test-token',
      MEASUREMENT_V2_INGEST_ENABLED: 'true', MEASUREMENT_V2_TENANT_ALLOWLIST: 'gated-community' };
    delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    const scope = { tenantId: 'tenant-a', registryId: 'camera-a', internalToken: 'commissioning-test-token' };
    const intake = { commissioningBoundaries: jest.fn((tenantId: string, registryId: string) =>
      tenantId === scope.tenantId && registryId === scope.registryId ? ['line'] : []) };
    const capabilities = jest.fn().mockReturnValue({ data: {} }), project = jest.fn().mockReturnValue({ data: {} });
    const controller = new AnalyticsCoreController({} as never, { project } as never,
      { capabilities } as never, intake as never);
    try {
      controller.readMeasurementCapabilities(scope);
      expect(capabilities).toHaveBeenLastCalledWith('tenant-a', true, { registryId: 'camera-a', boundaryIds: ['line'] });
      controller.readMeasurementCapabilities({ ...scope, registryId: 'other-camera' });
      expect(capabilities).toHaveBeenLastCalledWith('tenant-a', false, undefined);
      const projection = { registryId: 'camera-a', projectionSeq: 1 };
      controller.projectMeasurementConfiguration({ tenantId: scope.tenantId, projection, internalToken: scope.internalToken });
      expect(project).toHaveBeenLastCalledWith('tenant-a', projection, ['line']);
      expect(() => controller.projectMeasurementConfiguration({ tenantId: scope.tenantId,
        projection: { ...projection, registryId: 'other-camera' }, internalToken: scope.internalToken })).toThrow('not commissioned');
      controller.projectMeasurementConfiguration({ tenantId: 'gated-community', projection, internalToken: scope.internalToken });
      expect(project).toHaveBeenLastCalledWith('gated-community', projection);
      expect(project).toHaveBeenCalledTimes(2);
    } finally { process.env = originalEnv; }
  });

  it('routes authenticated internal machine authority to the exact owner and rejects extra authority fields', async () => {
    const oldToken = process.env.INTERNAL_SERVICE_TOKEN, oldFile = process.env.INTERNAL_SERVICE_TOKEN_FILE;
    process.env.INTERNAL_SERVICE_TOKEN = 'machine-intake-test-token'; delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    const intake = { submit: jest.fn(async () => ({ status: 'accepted', sourceEventId: 'event' })) };
    const controller = new AnalyticsCoreController({} as never, undefined, undefined, intake as never);
    const body = { sourceEventId: 'event' };
    try {
      expect(await controller.submitCrossingObservation({ tenantId: 'tenant-a', publisherId: 'client-a',
        body, internalToken: 'machine-intake-test-token' })).toEqual({ status: 'accepted', sourceEventId: 'event' });
      expect(intake.submit).toHaveBeenCalledWith('tenant-a', 'client-a', body);
      expect(() => controller.submitCrossingObservation({ tenantId: 'tenant-a', publisherId: 'client-a', body,
        internalToken: 'wrong' })).toThrow();
      expect(() => controller.submitCrossingObservation({ tenantId: 'tenant-a', publisherId: 'client-a', body,
        internalToken: 'machine-intake-test-token', generation: 'forged' })).toThrow();
      expect(intake.submit).toHaveBeenCalledTimes(1);
    } finally {
      if (oldToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = oldToken;
      if (oldFile === undefined) delete process.env.INTERNAL_SERVICE_TOKEN_FILE; else process.env.INTERNAL_SERVICE_TOKEN_FILE = oldFile;
    }
  });

  it('exposes dashboard read-model commands from analytics-core', () => {
    const analyticsService = {
      dashboardSnapshot: jest.fn().mockReturnValue({ ok: 'snapshot' }),
      dashboardHistory: jest.fn().mockReturnValue({ ok: 'history' }),
      dashboardEvents: jest.fn().mockReturnValue({ ok: 'events' }),
    };
    const controller = new AnalyticsCoreController(analyticsService as never);
    const payload = {
      tenantId: 'tenant-a',
      authContext: { permissionId: 'dashboard.snapshots.read' },
    };

    expect(controller.dashboardSnapshot(payload as never)).toEqual({ ok: 'snapshot' });
    expect(controller.dashboardHistory(payload as never)).toEqual({ ok: 'history' });
    expect(controller.dashboardEvents(payload as never)).toEqual({ ok: 'events' });
    expect(analyticsService.dashboardSnapshot).toHaveBeenCalledWith(payload);
    expect(analyticsService.dashboardHistory).toHaveBeenCalledWith(payload);
    expect(analyticsService.dashboardEvents).toHaveBeenCalledWith(payload);
  });

  it('exposes queue breach analytics reads from the registered analytics-core controller', () => {
    const analyticsService = {
      analyticsQueueBreaches: jest.fn().mockReturnValue({ total: 1, openTotal: 1 }),
    };
    const controller = new AnalyticsCoreController(analyticsService as never);
    const payload = {
      tenantId: 'tenant-a',
      query: {
        ruleIntent: 'queue_zone',
        allowedCameraIds: ['cam-1'],
      },
    };
    const queueBreaches = (
      controller as unknown as {
        analyticsQueueBreaches?: (input: typeof payload) => unknown;
      }
    ).analyticsQueueBreaches;

    expect(typeof queueBreaches).toBe('function');
    expect(queueBreaches?.call(controller, payload)).toEqual({ total: 1, openTotal: 1 });
    expect(analyticsService.analyticsQueueBreaches).toHaveBeenCalledWith(payload);
  });
});


describe('normal measurement frame owner selection', () => {
  it('uses the trusted assigned path and preserves the legacy receipt; body metadata cannot select it', async () => {
    const previous=process.env.INTERNAL_SERVICE_TOKEN, previousFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;
    process.env.INTERNAL_SERVICE_TOKEN='owner-test';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    const {fence}=transportFixture('camera-a');
    const receipt={eventId:'event-a',result:'accepted'};
    const writer={submit:jest.fn().mockResolvedValue({data:receipt}),submitAssigned:jest.fn().mockResolvedValue({data:{
      scope:{tenantId:fence.tenantId,registryId:fence.registryId,assignmentId:fence.assignmentId,
        workGeneration:fence.workGeneration,publisherId:fence.publisherId},receipt,bindings:[]}})};
    const controller=new AnalyticsCoreController({} as never,undefined,writer as never);
    const body={configuredEvaluation:{authorityRef:'caller-forged'}};
    try {
      await expect(controller.submitMeasurementFrame({tenantId:fence.tenantId,publisherId:fence.publisherId,body,
        assignmentAuthority:fence,internalToken:'owner-test'})).resolves.toEqual({data:receipt});
      expect(writer.submitAssigned).toHaveBeenCalledWith(fence.tenantId,fence.publisherId,body,fence);
      await expect(controller.submitMeasurementFrame({tenantId:fence.tenantId,publisherId:fence.publisherId,body,
        internalToken:'owner-test'})).resolves.toEqual({data:receipt});
      expect(writer.submit).toHaveBeenCalledWith(fence.tenantId,fence.publisherId,body);
      writer.submitAssigned.mockRejectedValueOnce(new Error('configured_evaluation_issued_authority_unavailable'));
      await expect(controller.submitMeasurementFrame({tenantId:fence.tenantId,publisherId:fence.publisherId,body,
        assignmentAuthority:fence,internalToken:'owner-test'})).rejects.toThrow('configured_evaluation_issued_authority_unavailable');
      expect(writer.submit).toHaveBeenCalledTimes(1);
    } finally {
      if(previous===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=previous;
      if(previousFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=previousFile;
    }
  });
});

describe('durable measurement command authority', () => {
  it('keeps commercial installs closed when the writer owner is unavailable', () => {
    const prior = process.env.INTERNAL_SERVICE_TOKEN, priorFile = process.env.INTERNAL_SERVICE_TOKEN_FILE;
    process.env.INTERNAL_SERVICE_TOKEN = 'commercial-owner-test'; delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    const controller = new AnalyticsCoreController({} as never);
    const plan = { version: 1, authorityEventId: 'plan-event', payloadHash: 'a'.repeat(64), expectedGeneration: 0,
      fence: { tenantId: 'tenant-a', planGeneration: 1, state: 'enabled', sourceOperationId: 'plan-operation', actorId: 'admin',
        decision: { version: 1, tenantId: 'tenant-a', status: 'eligible', reason: 'plan_includes_ai', planId: 'premium',
          planRevision: 1, entitlementRevision: 1 } } };
    const { fence } = transportFixture('camera-a');
    const work = { version: 2, authorityEventId: 'work-event', payloadHash: 'b'.repeat(64), expectedGeneration: 0, fence,
      commercialAuthority: { version: 1, planGeneration: 1, authorityEventId: plan.authorityEventId, payloadHash: plan.payloadHash } };
    try {
      expect(() => controller.installMeasurementPlanControl({ ...plan, internalToken: 'commercial-owner-test' }))
        .toThrow('Measurement writer is unavailable');
      expect(() => controller.installCommercialMeasurementWork({ ...work, internalToken: 'commercial-owner-test' }))
        .toThrow('Measurement writer is unavailable');
    } finally {
      if (prior === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = prior;
      if (priorFile === undefined) delete process.env.INTERNAL_SERVICE_TOKEN_FILE; else process.env.INTERNAL_SERVICE_TOKEN_FILE = priorFile;
    }
  });

  it('requires the exact current owner fence and internal authentication without a legacy fallback', async () => {
    const prior = process.env.INTERNAL_SERVICE_TOKEN, priorFile = process.env.INTERNAL_SERVICE_TOKEN_FILE;
    process.env.INTERNAL_SERVICE_TOKEN = 'durable-test-token'; delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    const { frame, fence } = transportFixture('camera-a');
    const outcome = { version: 1, disposition: 'retry', code: 'commit_unconfirmed' };
    const owner = { submitDurable: jest.fn().mockResolvedValue(outcome), submit: jest.fn() };
    const controller = new AnalyticsCoreController({} as never, undefined, owner as never);
    const request = { tenantId: fence.tenantId, publisherId: fence.publisherId, body: frame,
      assignmentAuthority: fence, internalToken: 'durable-test-token' };
    try {
      await expect(controller.submitDurableMeasurementFrame(request)).resolves.toEqual(outcome);
      expect(owner.submitDurable).toHaveBeenCalledWith(fence.tenantId, fence.publisherId, frame, fence);
      for (const invalid of [{ ...request, assignmentAuthority: undefined }, { ...request, internalToken: 'wrong' },
        { ...request, claimedAuthority: fence }]) expect(() => controller.submitDurableMeasurementFrame(invalid)).toThrow();
      expect(owner.submitDurable).toHaveBeenCalledTimes(1);
      expect(owner.submit).not.toHaveBeenCalled();
    } finally {
      if (prior === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = prior;
      if (priorFile === undefined) delete process.env.INTERNAL_SERVICE_TOKEN_FILE; else process.env.INTERNAL_SERVICE_TOKEN_FILE = priorFile;
    }
  });
});

describe('assigned measurement response',()=>{
  it('dispatches only an authenticated fenced assignment and preserves the exact outcome',async()=>{
    const prior=process.env.INTERNAL_SERVICE_TOKEN,priorFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;
    process.env.INTERNAL_SERVICE_TOKEN='assigned-fixture';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    const {frame,fence}=transportFixture('camera-a'),scope={tenantId:fence.tenantId,registryId:fence.registryId,assignmentId:fence.assignmentId,workGeneration:fence.workGeneration,publisherId:fence.publisherId},result={data:{scope,receipt:{eventId:frame.eventId,result:'accepted'},bindings:[{measurementBindingId:'queue',status:'current_applied'}]}};
    const owner={submitAssigned:jest.fn().mockResolvedValue(result)},controller=new AnalyticsCoreController({} as never,undefined,owner as never);
    const request={tenantId:fence.tenantId,publisherId:fence.publisherId,body:frame,assignmentAuthority:fence,internalToken:'assigned-fixture'};
    try{await expect(controller.submitAssignedMeasurementFrame(request)).resolves.toEqual(result);expect(owner.submitAssigned).toHaveBeenCalledWith(fence.tenantId,fence.publisherId,frame,fence);
      for(const invalid of [{...request,internalToken:'wrong'},{...request,assignmentAuthority:undefined},{...request,extra:true}])await expect(controller.submitAssignedMeasurementFrame(invalid)).rejects.toBeDefined();expect(owner.submitAssigned).toHaveBeenCalledTimes(1);
      owner.submitAssigned.mockResolvedValueOnce({data:{scope,receipt:{eventId:frame.eventId,result:'unrecognized'},bindings:[]}});await expect(controller.submitAssignedMeasurementFrame(request)).rejects.toBeDefined();
    }finally{if(prior===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=prior;if(priorFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=priorFile;}
  });
});


describe('current output internal owner command',()=>{
 it('requires internal token and strict snapshot before calling the Analytics owner',async()=>{
  const old=process.env.INTERNAL_SERVICE_TOKEN,oldFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;process.env.INTERNAL_SERVICE_TOKEN='current-output-fixture';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
  const result={data:{version:1,tenantId:'tenant',registryId:'camera',calibrationVersion:1,projectionSeq:2,bindings:[]}},owner={readCurrentOutput:jest.fn().mockResolvedValue(result)};
  const controller=new AnalyticsCoreController({} as never,undefined,owner as never),snapshot={data:{tenantId:'tenant',registryId:'camera',measurementBindingIds:[],calibrationVersion:1,projectionSeq:2,complete:true,hasRetainedMembership:false,legacyEligible:true,assignments:[]}};
  const request={version:1,snapshot,projection:{},internalToken:'current-output-fixture'};
  try{await expect(controller.currentOutput(request)).resolves.toEqual(result);expect(()=>controller.currentOutput({...request,internalToken:'wrong'})).toThrow();expect(()=>controller.currentOutput({...request,actorId:'forged'})).toThrow();expect(owner.readCurrentOutput).toHaveBeenCalledTimes(1);}
  finally{if(old===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=old;if(oldFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=oldFile;}
 });
});
