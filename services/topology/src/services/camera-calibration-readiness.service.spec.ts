import {CameraCalibrationReadinessSchema} from '@veyviz/shared/dist/domain/camera-calibration';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { Model } from 'mongoose';
import { AiRuleCriteriaEntity } from '../models/ai-rule-criteria.model';
import { CameraCalibrationEntity } from '../models/camera-calibration.model';
import { CameraCalibrationReadinessEntity } from '../models/camera-calibration-readiness.model';
import { CameraEntity } from '../models/camera.model';
import { CameraCalibrationReadinessService, assignmentReceiptMatches } from './camera-calibration-readiness.service';
import type { MeasurementWorkReadinessAuthority } from '@veyviz/contracts/dist/ai-measurement-work-v1';

function query<T>(value: T) {
  return {
    session: jest.fn().mockReturnThis(),
    sort: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(value),
    option: jest.fn().mockReturnThis(),
  };
}

describe('assignment readiness authority', () => {
  const authority = (assignmentId:string,bindingId:string): MeasurementWorkReadinessAuthority => ({fence:{tenantId:'tenant',registryId:'registry',assignmentId,
    measurementBindingIds:[bindingId],publisherId:`worker-${assignmentId}`,installationRef:'install',sessionEpoch:1,sourceInstanceId:'source',
    expiresAt:new Date(Date.now()+60_000).toISOString(),workGeneration:1,state:'active'},authorityEventId:`ack-${assignmentId}`,projectionSeq:3,calibrationVersion:7,streamVariant:'hd_ai'});
  const row = (a:MeasurementWorkReadinessAuthority): CameraCalibrationReadinessEntity => ({tenantId:'tenant',registryId:'registry',siteId:'site',
    agentId:'floor',cameraId:'source',topologyCursor:'3',errors:[],warnings:[],assignmentId:a.fence.assignmentId,
    workGeneration:1,publisherId:a.fence.publisherId,measurementBindingIds:a.fence.measurementBindingIds,assignmentExpiresAt:new Date(a.fence.expiresAt),
    assignmentProjectionSeq:3,writerFenceAckId:a.authorityEventId,calibrationVersion:7,streamVariant:'hd_ai',status:'ready',appliedAt:new Date(Date.now()-1000),
    checkedAt:new Date(),receivedAt:new Date(),processorGeneration:'processor',ruleReadiness:[]});
  it('keeps queue and entrance independent and reports a missing expected worker', async () => {
    const queue=authority('queue','queue-depth'),entrance=authority('entrance','crossing'),receipt=row(queue);
    const readiness={aggregate:jest.fn(()=>query([{row:receipt}]))};
    const service=new CameraCalibrationReadinessService(readiness as never,{findOne:()=>query({id:'registry',tenantId:'tenant'})} as never,{} as never,{} as never,{} as never,readiness as never);
    const result=await service.getForAssignments('tenant','registry',[queue,entrance]);
    expect(result.data.status).toBe('partially_ready');
    expect(result.data.items.map(item=>[item.assignmentId,item.status])).toEqual([['queue','ready'],['entrance','missing']]);
    expect(assignmentReceiptMatches(receipt,entrance)).toBe(false);
    expect(assignmentReceiptMatches({...receipt,assignmentId:undefined},queue)).toBe(false);
    for(const patch of [{workGeneration:2},{publisherId:'wrong'},{writerFenceAckId:'old'},{assignmentProjectionSeq:2},{measurementBindingIds:['other']},{streamVariant:'sd'},{status:'blocked'}])
      expect(assignmentReceiptMatches({...receipt,...patch} as CameraCalibrationReadinessEntity,queue)).toBe(false);
    const snapshot={data:{tenantId:'tenant',registryId:'registry',measurementBindingIds:['crossing','queue-depth'],calibrationVersion:7,projectionSeq:3,complete:true,hasRetainedMembership:true,legacyEligible:false,
      assignments:[{assignmentId:'queue',measurementBindingIds:['queue-depth'],status:'active',pendingWriterAck:false,workGeneration:1,effectiveAuthorityEventId:queue.authorityEventId,
        authority:{fence:queue.fence,authorityEventId:queue.authorityEventId,calibrationVersion:7,projectionSeq:3}},
      {assignmentId:null,measurementBindingIds:['crossing'],status:'missing',pendingWriterAck:false}]}};
    expect((await service.getForAssignmentSnapshot('tenant','registry',snapshot,'hd_ai')).data.status).toBe('partially_ready');
    await expect(service.getForAssignmentSnapshot('tenant','registry',{data:{...snapshot.data,assignments:snapshot.data.assignments.slice(0,1)}},'hd_ai')).rejects.toThrow();
    (service as any).findLatestPublished=jest.fn().mockResolvedValue({calibrationVersion:7,frame:{streamVariant:'hd_ai'}});
    (readiness as any).findOne=jest.fn().mockReturnValue(query(null));
    const partial=await service.getForManagedCamera('tenant','registry',snapshot);
    expect(partial.data.latest?.status).toBe('stale');
    const complete={data:{...snapshot.data,assignments:[snapshot.data.assignments[0],{assignmentId:'entrance',measurementBindingIds:['crossing'],status:'active',pendingWriterAck:false,workGeneration:1,effectiveAuthorityEventId:entrance.authorityEventId,
      authority:{fence:entrance.fence,authorityEventId:entrance.authorityEventId,calibrationVersion:7,projectionSeq:3}}]}};
    readiness.aggregate.mockReturnValue(query([{row:receipt},{row:row(entrance)}]));
    const ready=await service.getForManagedCamera('tenant','registry',complete);
    expect(ready.data.latest?.status).toBe('ready');expect(ready.data.latest).not.toHaveProperty('workerId');
    expect(CameraCalibrationReadinessSchema.safeParse(ready.data.latest).success).toBe(true);
  });
});

describe('CameraCalibrationReadinessService', () => {
  const camera = {
    id: 'agent-1-cam-01',
    tenantId: 'tenant-a',
    agentId: 'agent-1',
    cameraId: 'cam-01',
    siteId: 'site-1',
    zoneId: 'zone-1',
    name: 'Entrance Camera',
    rtspUrl: 'rtsp://must-not-leak',
  };

  const publishedCalibration = {
    id: 'agent-1-cam-01:calibration:v7',
    tenantId: 'tenant-a',
    registryId: 'agent-1-cam-01',
    cameraId: 'cam-01',
    agentId: 'agent-1',
    siteId: 'site-1',
    status: 'published',
    calibrationVersion: 7,
  };

  const readyPayload = {
    siteId: 'site-1',
    agentId: 'agent-1',
    cameraId: 'cam-01',
    registryId: 'agent-1-cam-01',
    status: 'ready',
    calibrationVersion: 7,
    topologyCursor: '123',
    streamVariant: 'hd_ai',
    checkedAt: '2026-04-27T10:40:00.000Z',
    errors: [],
    warnings: [],
    workerId: 'vendor-ai-worker-1',
    sourceSystem: 'vendor-ai',
    modelVersion: 'people-v1',
  };

  const readyRule = {
    ruleId: 'rule_queue_1',
    geometryId: 'cal_poly_queue_1',
    intent: 'queue_zone',
    status: 'ready',
    criteriaRevisionId: 'crit-queue-1',
    criteriaHash: `sha256:${'a'.repeat(64)}`,
    supportedMetricKinds: ['queue_depth'],
    errors: [],
    warnings: [],
  };
  const activeCriteria = {
    tenantId: 'tenant-a',
    siteId: camera.siteId,
    registryId: camera.id,
    cameraId: camera.cameraId,
    calibrationVersion: 7,
    active: true,
    ruleId: readyRule.ruleId,
    geometryId: readyRule.geometryId,
    intent: readyRule.intent,
    criteriaRevisionId: readyRule.criteriaRevisionId,
    criteriaHash: readyRule.criteriaHash,
  };

  function makeService(input?: {
    cameraRow?: unknown;
    publishedRow?: unknown;
    savedRow?: unknown;
    listRows?: unknown[];
    publication?: unknown;
    criteriaRows?: unknown[];
  }) {
    const cameraRow = Object.prototype.hasOwnProperty.call(input ?? {}, 'cameraRow')
      ? input?.cameraRow
      : camera;
    const publishedRow = Object.prototype.hasOwnProperty.call(input ?? {}, 'publishedRow')
      ? input?.publishedRow
      : publishedCalibration;
    const savedRow =
      input?.savedRow ??
      ({
        ...readyPayload,
        tenantId: 'tenant-a',
        registryId: 'agent-1-cam-01',
        receivedAt: new Date('2026-04-27T10:41:00.000Z'),
      } as Record<string, unknown>);
    const cameraModel = {
      findOne: jest.fn().mockReturnValue(query(cameraRow)),
    };
    const calibrationModel = {
      findOne: jest.fn().mockReturnValue(query(publishedRow)),
    };
    const readinessModel = {
      findOneAndUpdate: jest.fn().mockReturnValue(query(savedRow)),
      find: jest.fn().mockReturnValue(query(input?.listRows ?? [savedRow])),
    };
    const criteriaModel = {
      find: jest.fn().mockReturnValue(query(input?.criteriaRows ?? [])),
    };
    const service = new CameraCalibrationReadinessService(
      readinessModel as unknown as Model<CameraCalibrationReadinessEntity>,
      cameraModel as unknown as Model<CameraEntity>,
      calibrationModel as unknown as Model<CameraCalibrationEntity>,
      { findOne: jest.fn().mockReturnValue(query(input?.publication ?? { seq: 123 })) } as never,
      criteriaModel as unknown as Model<AiRuleCriteriaEntity>,
      readinessModel as never,
    );
    return { service, readinessModel, cameraModel, calibrationModel, criteriaModel };
  }

  it('uses separately trusted assignment identity and rejects body-forged assignment metadata',async()=>{
    const {service,readinessModel}=makeService();
    const authority={fence:{tenantId:'tenant-a',registryId:camera.id,assignmentId:'queue',measurementBindingIds:['queue-binding'],publisherId:readyPayload.workerId,
      installationRef:'install',sessionEpoch:1,sourceInstanceId:'source',expiresAt:new Date(Date.now()+60_000).toISOString(),workGeneration:2,state:'active'},
      authorityEventId:'ack-queue',projectionSeq:100,calibrationVersion:7,streamVariant:'hd_ai'};
    await service.ingest('tenant-a',readyPayload,authority);
    expect(readinessModel.findOneAndUpdate.mock.calls[0][0]).toMatchObject({assignmentId:'queue',workGeneration:2});
    expect(readinessModel.findOneAndUpdate.mock.calls[0][1].$set).toMatchObject({writerFenceAckId:'ack-queue',publisherId:readyPayload.workerId});
    await expect(service.ingest('tenant-a',{...readyPayload,assignmentId:'forged'},authority)).rejects.toThrow();
    await expect(service.ingest('tenant-a',readyPayload,{...authority,fence:{...authority.fence,tenantId:'other'}})).rejects.toThrow();
  });

  it('accepts a ready payload for a known camera with matching published calibrationVersion', async () => {
    const { service, readinessModel } = makeService();

    const result = await service.ingest('tenant-a', readyPayload);

    expect(result.data.status).toBe('ready');
    expect(readinessModel.findOneAndUpdate).toHaveBeenCalledWith(
      {
        tenantId: 'tenant-a',
        registryId: 'agent-1-cam-01',
        calibrationVersion: 7,
        streamVariant: 'hd_ai',
        assignmentId: null,
        workGeneration: null,
        $or: [
          { checkedAt: { $lt: new Date(readyPayload.checkedAt) } },
          { checkedAt: { $exists: false } },
          {
            checkedAt: new Date(readyPayload.checkedAt),
            reportHash: expect.stringMatching(/^[a-f0-9]{64}$/),
          },
        ],
      },
      expect.objectContaining({
        $set: expect.objectContaining({
          tenantId: 'tenant-a',
          siteId: 'site-1',
          agentId: 'agent-1',
          cameraId: 'cam-01',
          registryId: 'agent-1-cam-01',
          status: 'ready',
          calibrationVersion: 7,
          receivedAt: expect.any(Date),
        }),
      }),
      expect.objectContaining({ upsert: true, new: true, setDefaultsOnInsert: true }),
    );
    expect(JSON.stringify(result)).not.toContain('rtsp://');
  });

  it('accepts an application receipt only after its published cursor', async () => {
    const { service, readinessModel } = makeService();
    const receipt = {
      ...readyPayload,
      appliedAt: readyPayload.checkedAt,
      processorGeneration: 'generation-1',
    };
    await service.ingest('tenant-a', receipt);
    expect(readinessModel.findOneAndUpdate).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        $set: expect.objectContaining({
          appliedAt: new Date(readyPayload.checkedAt),
          processorGeneration: 'generation-1',
        }),
      }),
      expect.anything(),
    );
    await expect(service.ingest('tenant-a', { ...receipt, topologyCursor: '122' })).rejects.toThrow(
      'published calibration cursor',
    );
    await expect(service.ingest('tenant-a', { ...receipt, status: 'blocked' })).rejects.toThrow(
      'published calibration cursor',
    );
  });

  it('rejects readiness ingest for an unknown registryId', async () => {
    const { service, readinessModel } = makeService({ cameraRow: null });

    await expect(service.ingest('tenant-a', readyPayload)).rejects.toThrow(NotFoundException);
    expect(readinessModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('rejects a ready payload with the wrong calibrationVersion', async () => {
    const { service, readinessModel } = makeService();

    await expect(
      service.ingest('tenant-a', {
        ...readyPayload,
        calibrationVersion: 6,
      }),
    ).rejects.toThrow(BadRequestException);
    expect(readinessModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('accepts blocked readiness with null calibrationVersion when cursor and errors are present', async () => {
    const blockedPayload = {
      ...readyPayload,
      status: 'blocked',
      calibrationVersion: null,
      errors: [
        {
          code: 'missing_published_entrance_line',
          field: 'calibration.entranceLines',
          message: 'No enabled published entrance line exists for this camera.',
        },
      ],
    };
    const { service, readinessModel } = makeService({
      savedRow: {
        ...blockedPayload,
        tenantId: 'tenant-a',
        registryId: 'agent-1-cam-01',
        receivedAt: new Date('2026-04-27T10:41:00.000Z'),
      },
    });

    const result = await service.ingest('tenant-a', blockedPayload);

    expect(result.data.status).toBe('blocked');
    expect(result.data.calibrationVersion).toBeNull();
    expect(readinessModel.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        calibrationVersion: null,
      }),
      expect.any(Object),
      expect.any(Object),
    );
  });

  it('persists per-rule readiness with criteria and geometry hash echoes', async () => {
    const ruleReadiness = [
      {
        ruleId: 'rule_queue_1',
        geometryId: 'cal_poly_queue_1',
        intent: 'queue_zone',
        status: 'ready',
        criteriaRevisionId: 'crit-queue-1',
        criteriaHash: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        aiGeometryHash: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        supportedMetricKinds: ['queue_depth'],
        checkedAt: '2026-04-27T10:40:00.000Z',
        errors: [],
        warnings: [],
      },
    ];
    const { service, readinessModel } = makeService({
      criteriaRows: [activeCriteria],
      savedRow: {
        ...readyPayload,
        tenantId: 'tenant-a',
        registryId: 'agent-1-cam-01',
        ruleReadiness,
        receivedAt: new Date('2026-04-27T10:41:00.000Z'),
      },
    });

    const result = await service.ingest('tenant-a', {
      ...readyPayload,
      ruleReadiness,
    });

    expect(result.data.ruleReadiness).toEqual(ruleReadiness);
    expect(readinessModel.findOneAndUpdate).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({
        $set: expect.objectContaining({
          ruleReadiness,
        }),
      }),
      expect.any(Object),
    );
  });

  it.each<[string, Record<string, unknown>]>([
    ['revision', { criteriaRevisionId: 'crit-forged', criteriaHash: undefined }],
    ['hash', { criteriaRevisionId: undefined, criteriaHash: `sha256:${'c'.repeat(64)}` }],
    ['geometry', { geometryId: 'cal_poly_other' }],
    ['intent', { intent: 'count_zone' }],
    ['rule', { ruleId: 'rule_other' }],
  ])('rejects unsubstantiated ready %s before any readiness write', async (_field, change) => {
    const { service, readinessModel } = makeService({ criteriaRows: [activeCriteria] });
    await expect(
      service.ingest('tenant-a', { ...readyPayload, ruleReadiness: [{ ...readyRule, ...change }] }),
    ).rejects.toThrow('Ready rule criteria identity must match the active owner criteria');
    expect(readinessModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('rejects ready legacy metadata without an active owner row, including an applied receipt', async () => {
    const { service, readinessModel } = makeService();
    await expect(
      service.ingest('tenant-a', {
        ...readyPayload,
        appliedAt: readyPayload.checkedAt,
        processorGeneration: 'generation-1',
        ruleReadiness: [readyRule],
      }),
    ).rejects.toThrow(BadRequestException);
    expect(readinessModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('validates supplied fields against one bounded camera-scoped active owner query', async () => {
    const second = { ...readyRule, ruleId: 'rule_queue_2', criteriaHash: undefined };
    const { service, criteriaModel, readinessModel } = makeService({
      criteriaRows: [activeCriteria, { ...activeCriteria, ruleId: second.ruleId }],
    });
    await service.ingest('tenant-a', { ...readyPayload, ruleReadiness: [readyRule, second] });
    expect(criteriaModel.find).toHaveBeenCalledTimes(1);
    expect(criteriaModel.find).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      siteId: 'site-1',
      registryId: 'agent-1-cam-01',
      cameraId: 'cam-01',
      calibrationVersion: 7,
      active: true,
      $or: [readyRule, second].map(({ ruleId, geometryId, intent }) => ({ ruleId, geometryId, intent })),
    });
    expect(criteriaModel.find.mock.results[0].value.limit).toHaveBeenCalledWith(500);
    expect(readinessModel.findOneAndUpdate).toHaveBeenCalledTimes(1);
  });

  it('validates ready children of a blocked report and retains non-ready diagnostics', async () => {
    const diagnostic = { ...readyRule, ruleId: 'rule_blocked', status: 'blocked', criteriaRevisionId: 'old' };
    const { service, readinessModel } = makeService({ criteriaRows: [activeCriteria] });
    const payload = { ...readyPayload, status: 'blocked', ruleReadiness: [readyRule, diagnostic] };
    await service.ingest('tenant-a', payload);
    expect(readinessModel.findOneAndUpdate).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ $set: expect.objectContaining({ ruleReadiness: payload.ruleReadiness }) }),
      expect.anything(),
    );
    readinessModel.findOneAndUpdate.mockClear();
    await expect(service.ingest('tenant-a', {
      ...payload,
      ruleReadiness: [{ ...readyRule, criteriaRevisionId: 'forged' }, diagnostic],
    })).rejects.toThrow(BadRequestException);
    expect(readinessModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('retains basic ready and non-ready echoes without a legacy criteria lookup', async () => {
    const { criteriaRevisionId: _revision, criteriaHash: _hash, ...basic } = readyRule;
    const { service, criteriaModel, readinessModel } = makeService();
    await service.ingest('tenant-a', {
      ...readyPayload,
      ruleReadiness: [basic, { ...readyRule, ruleId: 'rule_error', status: 'error' }],
    });
    expect(criteriaModel.find).not.toHaveBeenCalled();
    expect(readinessModel.findOneAndUpdate).toHaveBeenCalledTimes(1);
  });

  it('fails closed without writing when criteria authority cannot be read', async () => {
    const { service, criteriaModel, readinessModel } = makeService();
    const unavailable = query([]);
    unavailable.exec.mockRejectedValue(new Error('criteria unavailable'));
    criteriaModel.find.mockReturnValue(unavailable);
    await expect(service.ingest('tenant-a', {
      ...readyPayload, ruleReadiness: [readyRule],
    })).rejects.toThrow('criteria unavailable');
    expect(readinessModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('rejects URL-like readiness values before storing AI service reports', async () => {
    const { service, readinessModel } = makeService();

    await expect(
      service.ingest('tenant-a', {
        ...readyPayload,
        ruleReadiness: [
          {
            ruleId: 'rule_queue_1',
            geometryId: 'cal_poly_queue_1',
            intent: 'queue_zone',
            status: 'error',
            supportedMetricKinds: ['queue_depth'],
            errors: [
              {
                code: 'processor_error',
                message: 'debug frame at https://example.invalid/frame.jpg',
              },
            ],
          },
        ],
      }),
    ).rejects.toThrow(BadRequestException);
    expect(readinessModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('preserves the strict legacy DTO while marking managed split-work receipts unknown',async()=>{
    const {service}=makeService();
    const result=await service.getForCamera('tenant-a','agent-1-cam-01',true);
    expect(result.data.latest?.status).toBe('stale');
    expect(result.data.latest?.warnings.some(warning=>warning.code==='legacy_receipt_unknown')).toBe(true);
    expect(CameraCalibrationReadinessSchema.safeParse(result.data.latest).success).toBe(true);
    expect(result.data.latest).not.toHaveProperty('assignmentId');
  });

  it('returns latest readiness records for a camera without source URL leakage', async () => {
    const { service, readinessModel } = makeService();

    const result = await service.getForCamera('tenant-a', 'agent-1-cam-01');

    expect(result.data.latest?.status).toBe('ready');
    expect(result.data.latestForPublished?.calibrationVersion).toBe(7);
    expect(readinessModel.find).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      registryId: 'agent-1-cam-01',
      assignmentId:null,
    });
    expect(JSON.stringify(result)).not.toContain('rtsp://');
  });
});
