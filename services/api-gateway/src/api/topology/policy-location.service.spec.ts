jest.mock('../../common/internal-tcp-client',()=>({createInternalTcpClient:jest.fn()}));
import {of} from 'rxjs';
import {ForbiddenException,ServiceUnavailableException,UnauthorizedException} from '@nestjs/common';
import {createInternalTcpClient} from '../../common/internal-tcp-client';
import {PolicyLocationGatewayService} from './policy-location.service';
import type {RequestUser} from '../../auth/types';

describe('named policy location Gateway authorization',()=>{
  const previous={...process.env},user:RequestUser={sub:'actor-a',tenantId:'tenant-a',principalType:'user',principalIds:['actor-a'],roles:['viewer'],permissions:[],raw:{}};
  const members=['a','b'].map(id=>({registryId:`camera-${id}`,geometryId:`geometry-${id}`,geometryRevisionId:`revision-${id}`,geometryHash:`sha256:${'a'.repeat(64)}`,calibrationVersion:1}));
  const location={version:1 as const,tenantId:'tenant-a',locationId:'east-exit',siteId:'site-a',name:'East Exit',enabled:true,members,revision:1,
    revisionId:'revision-a',payloadHash:'b'.repeat(64),createdBy:'actor-a',createdAt:'2026-11-05T00:00:00.000Z'};
  const definition={locationId:location.locationId,siteId:location.siteId,name:location.name,enabled:location.enabled,members};
  const setup=()=>{const send=jest.fn(()=>of({data:location})),resolveAllowedCameraIds=jest.fn().mockResolvedValue(['camera-a','camera-b']);
    jest.mocked(createInternalTcpClient).mockReturnValue({send,close:jest.fn()} as never);
    return {service:new PolicyLocationGatewayService({resolveAllowedCameraIds} as never),send,resolveAllowedCameraIds};};
  beforeEach(()=>{jest.clearAllMocks();process.env.INTERNAL_SERVICE_TOKEN='fixture-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;});
  afterAll(()=>{process.env=previous;});
  it('binds save/read/current to the verified human tenant and existing camera-scoped permissions',async()=>{
    const {service,send,resolveAllowedCameraIds}=setup();
    expect(await service.save({definition,expectedRevision:0,commandId:'save'},'tenant-a',user,'10.0.0.4')).toEqual({data:location});
    expect(resolveAllowedCameraIds).toHaveBeenCalledWith('tenant-a','user',['actor-a'],'alerts.response_policies.configure','10.0.0.4');
    expect(send).toHaveBeenCalledWith({cmd:'topology.policy-location.save.v1'},expect.objectContaining({tenantId:'tenant-a',actorId:'actor-a',actorType:'user',
      permissionId:'alerts.response_policies.configure',allowedCameraIds:['camera-a','camera-b'],internalToken:'fixture-token'}));
    expect(await service.read({locationId:'east-exit'},'tenant-a',user)).toEqual({data:location});
    expect(send).toHaveBeenLastCalledWith({cmd:'topology.policy-location.read.v1'},expect.objectContaining({tenantId:'tenant-a',locationId:'east-exit',permissionId:'alerts.response_policies.read'}));
    send.mockReturnValueOnce(of({data:{location,quality:'current_at_owner_snapshot'}}) as never);
    await expect(service.current({locationId:'east-exit',revisionId:'revision-a'},'tenant-a',user)).resolves.toEqual({data:{location,quality:'current_at_owner_snapshot'}});
    expect(send).toHaveBeenLastCalledWith({cmd:'topology.policy-location.current.v1'},expect.objectContaining({tenantId:'tenant-a',locationId:'east-exit',revisionId:'revision-a',permissionId:'alerts.response_policies.read'}));
    expect(resolveAllowedCameraIds).toHaveBeenCalledWith('tenant-a','user',['actor-a'],'alerts.response_policies.read',undefined);
  });
  it.each([undefined,{...user,tenantId:'tenant-b'},{...user,principalType:'client' as const}])('denies a missing, foreign or machine principal before an owner RPC',async principal=>{
    const {service,send,resolveAllowedCameraIds}=setup();await expect(service.read({locationId:'east-exit'},'tenant-a',principal)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(send).not.toHaveBeenCalled();expect(resolveAllowedCameraIds).not.toHaveBeenCalled();
  });
  it('rejects an unauthorized member before save and conceals a read whose member authorization changed',async()=>{
    const {service,send,resolveAllowedCameraIds}=setup();resolveAllowedCameraIds.mockResolvedValue(['camera-a']);
    await expect(service.save({definition,expectedRevision:0,commandId:'save'},'tenant-a',user)).rejects.toBeInstanceOf(ForbiddenException);expect(send).not.toHaveBeenCalled();
    resolveAllowedCameraIds.mockResolvedValueOnce(['camera-a','camera-b']).mockResolvedValueOnce(['camera-a']);
    await expect(service.read({locationId:'east-exit'},'tenant-a',user)).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('holds malformed, wrong-tenant and wrong-revision owner responses',async()=>{
    const {service,send}=setup();send.mockReturnValueOnce(of({data:{}}) as never);
    await expect(service.read({locationId:'east-exit'},'tenant-a',user)).rejects.toBeInstanceOf(ServiceUnavailableException);
    send.mockReturnValueOnce(of({data:{...location,tenantId:'tenant-b'}}));
    await expect(service.read({locationId:'east-exit'},'tenant-a',user)).rejects.toBeInstanceOf(ForbiddenException);
    send.mockReturnValueOnce(of({data:{location:{...location,revisionId:'wrong'},quality:'current_at_owner_snapshot'}}) as never);
    await expect(service.current({locationId:'east-exit',revisionId:'revision-a'},'tenant-a',user)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
  it('does not accept caller-supplied authorization context on the public body',async()=>{
    const {service,send}=setup();await expect(service.read({locationId:'east-exit',tenantId:'foreign',allowedCameraIds:['foreign-camera']},'tenant-a',user)).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });
});
