jest.mock('../../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(() => ({
    send: jest.fn(),
  })),
}));

import { of } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { CameraCalibrationReadinessService } from './camera-calibration-readiness.service';

describe('CameraCalibrationReadinessService gateway client', () => {
  const originalToken = process.env.INTERNAL_SERVICE_TOKEN;

  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'internal-token';
  });

  afterEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = originalToken;
    jest.clearAllMocks();
  });

  it('forwards readiness ingest to topology service with tenant from the principal', async () => {
    const projection={tenantId:'tenant-a',siteId:'site',registryId:'agent-1-cam-01',cameraId:'cam-01',calibrationVersion:1,projectionSeq:1,
      projectedAt:new Date().toISOString(),geometries:[],bindings:[],rules:[],geometryRevisionIdByMeasurementBindingId:{},geometryRevisionIdByRuleId:{}};
    const send=jest.fn((message:{cmd:string})=>of(message.cmd==='measurement-config-projection.read'?{data:projection}:{data:{status:'ready'}}));
    (createInternalTcpClient as jest.Mock).mockReturnValue({ send });
    const work={authorize:jest.fn().mockResolvedValue(undefined)};
    const service = new CameraCalibrationReadinessService(work as never);

    await expect(
      service.ingest('tenant-a', {
        registryId: 'agent-1-cam-01',
        status: 'ready',
      },{sub:'worker',tenantId:'tenant-a',principalType:'client',authnMethod:'service-client-mtls',roles:[],permissions:['topology.calibration_readiness.write'],raw:{}}),
    ).resolves.toEqual({ data: { status: 'ready' } });

    expect(work.authorize).toHaveBeenCalledWith('tenant-a','agent-1-cam-01',[],expect.objectContaining({sub:'worker'}),undefined);
    expect(send).toHaveBeenCalledWith(
      { cmd: 'camera-calibration-readiness.ingest' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        body: expect.objectContaining({ registryId: 'agent-1-cam-01' }),
        internalToken: 'internal-token',
      }),
    );
  });

  it('refuses empty-scope readiness when the current owner cannot prove legacy authority',async()=>{
    const projection={tenantId:'tenant-a',siteId:'site',registryId:'agent-1-cam-01',cameraId:'cam-01',calibrationVersion:1,projectionSeq:1,
      projectedAt:new Date().toISOString(),geometries:[],bindings:[],rules:[],geometryRevisionIdByMeasurementBindingId:{},geometryRevisionIdByRuleId:{}};
    const send=jest.fn(()=>of({data:projection})); (createInternalTcpClient as jest.Mock).mockReturnValue({send});
    const work={authorize:jest.fn().mockRejectedValue(new Error('owner unavailable'))};
    const service=new CameraCalibrationReadinessService(work as never);
    await expect(service.ingest('tenant-a',{registryId:'agent-1-cam-01',status:'ready'},
      {sub:'worker',tenantId:'tenant-a',principalType:'client',authnMethod:'service-client-mtls',roles:[],permissions:[],raw:{}})).rejects.toThrow();
    expect(send).not.toHaveBeenCalledWith({cmd:'camera-calibration-readiness.ingest'},expect.anything());
  });

  it('forwards assignments-v1 explicitly while rejecting unknown readiness views',async()=>{
    const send=jest.fn(()=>of({data:{status:'stale',items:[]}}));(createInternalTcpClient as jest.Mock).mockReturnValue({send});
    const service=new CameraCalibrationReadinessService();await service.get('tenant-a','registry','assignments-v1');
    expect(send).toHaveBeenCalledWith({cmd:'camera-calibration-readiness.get'},expect.objectContaining({view:'assignments-v1'}));
    expect(()=>service.get('tenant-a','registry','invented')).toThrow();
  });

  it('forwards readiness reads to topology service', async () => {
    const send = jest.fn().mockReturnValue(of({ data: { latest: null } }));
    (createInternalTcpClient as jest.Mock).mockReturnValue({ send });
    const service = new CameraCalibrationReadinessService();

    await service.get('tenant-a', 'agent-1-cam-01');

    expect(send).toHaveBeenCalledWith(
      { cmd: 'camera-calibration-readiness.get' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        registryId: 'agent-1-cam-01',
        internalToken: 'internal-token',
      }),
    );
  });
});
