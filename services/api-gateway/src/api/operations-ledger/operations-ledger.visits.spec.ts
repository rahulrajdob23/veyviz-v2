import 'reflect-metadata';
import { ForbiddenException, RequestMethod, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { of, throwError } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator';
import { OperationsLedgerController } from './operations-ledger.controller';
import { OperationsLedgerService } from './operations-ledger.service';
import { ManualGuestChoicesQuerySchema, ManualGuestCreateBodySchema, ManualGuestListQuerySchema, ManualGuestTransitionBodySchema } from './operations-ledger.schemas';

jest.mock('../../common/internal-tcp-client', () => ({ createInternalTcpClient: jest.fn() }));
const createClient=jest.mocked(createInternalTcpClient);
const user={sub:'operator',tenantId:'tenant-a',roles:['viewer'],permissions:[],raw:{}};
const body={siteId:'site-a',areaId:'area-a',commandId:'command-a',expectedVersion:0 as const,
  visitRef:'v_0123456789abcdef0123456789abcdef',hostRef:'h_0123456789abcdef0123456789abcdef',
  expectedFrom:'2026-11-04T10:00:00.000Z',expectedUntil:'2026-11-04T11:00:00.000Z'};
const mutation={id:'visit:one',state:'expected',version:1};

describe('manual guest Gateway facade',()=>{
  const flag=process.env.OPERATIONS_MANUAL_VISITS_ENABLED,token=process.env.INTERNAL_SERVICE_TOKEN;
  afterEach(()=>{ if(flag===undefined)delete process.env.OPERATIONS_MANUAL_VISITS_ENABLED;else process.env.OPERATIONS_MANUAL_VISITS_ENABLED=flag;
    if(token===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=token; jest.clearAllMocks(); });
  function fixture(cameras:string[]=['cam-a']){
    const send=jest.fn().mockReturnValue(of(mutation)),topologySend=jest.fn().mockReturnValue(of({data:[{id:'cam-a',tenantId:'tenant-a',siteId:'site-a',name:'Entrance'}]}));
    createClient.mockImplementation((options)=>({send:options.hostEnvKeys.includes('TOPOLOGY_SERVICE_HOST')?topologySend:send}) as never);
    const objectAuth={resolveAllowedCameraIds:jest.fn().mockResolvedValue(cameras)};
    return {send,topologySend,objectAuth,service:new OperationsLedgerService(objectAuth as never)};
  }
  it('closes both owned clients when the Gateway facade stops',()=>{
    const f=fixture(),ledger={close:jest.fn()},topology={close:jest.fn()};
    Object.assign(f.service,{analyticsClient:ledger,visitTopologyClient:topology});f.service.onModuleDestroy();
    expect(ledger.close).toHaveBeenCalledTimes(1);expect(topology.close).toHaveBeenCalledTimes(1);
  });
  it('registers protected routes and strict public schemas',()=>{
    for(const [handler,path,method,permission] of [
      ['listVisitChoices','visits/choices',RequestMethod.GET,'operations.ledger_visits.read'],
      ['visitFollowUpChoices','visits/follow-up-choices',RequestMethod.GET,'operations.ledger_visits.write'],
      ['visitFollowUpBinding','visits/:id/follow-up-binding',RequestMethod.GET,'operations.ledger_visits.write'],
      ['listVisits','visits',RequestMethod.GET,'operations.ledger_visits.read'],
      ['createVisit','visits',RequestMethod.POST,'operations.ledger_visits.write'],
      ['transitionVisit','visits/actions',RequestMethod.POST,'operations.ledger_visits.write'],
    ] as const){const fn=OperationsLedgerController.prototype[handler];expect(Reflect.getMetadata(PATH_METADATA,fn)).toBe(path);expect(Reflect.getMetadata(METHOD_METADATA,fn)).toBe(method);expect(Reflect.getMetadata(PERMISSIONS_KEY,fn)).toEqual([permission]);}
    expect(ManualGuestChoicesQuerySchema.parse({siteId:'site-a',limit:'10'}).limit).toBe(10);
    expect(ManualGuestChoicesQuerySchema.safeParse({siteId:'site-a',limit:'10',actorId:'forged'}).success).toBe(false);
    expect(ManualGuestListQuerySchema.parse({siteId:'site-a',areaId:'area-a',limit:'10'}).limit).toBe(10);
    expect(ManualGuestListQuerySchema.safeParse({siteId:'site-a',areaId:'area-a',limit:'10',actorId:'forged'}).success).toBe(false);
    expect(ManualGuestCreateBodySchema.safeParse({...body,actorId:'forged'}).success).toBe(false);
    expect(ManualGuestTransitionBodySchema.safeParse({siteId:'site-a',areaId:'area-a',visitId:'a/?#',commandId:'c',expectedVersion:1,action:'arrive',actorRole:'forged'}).success).toBe(false);
  });
  it('returns only scoped owner-approved visit policy choices and enforces policy scope on create',async()=>{
    const oldTls=process.env.ALERTS_SERVICE_TLS_ENABLED;
    try{
      process.env.INTERNAL_SERVICE_TOKEN='fixture-token';process.env.OPERATIONS_MANUAL_VISITS_ENABLED='true';process.env.ALERTS_SERVICE_TLS_ENABLED='true';
      const binding={sourceId:'source',sourceRevision:1,sourceApprovalHash:'b'.repeat(64),policyId:'policy',policyRevision:1,policyHash:'a'.repeat(64),label:'Visitor response',location:{kind:'camera' as const,id:'cam-a',siteId:'site-a',revision:'r'},typeKey:'visit-missed',registryId:'cam-a',registryIds:['cam-a','cam-b'],siteId:'site-a'};
      const send=jest.fn().mockReturnValue(of(mutation)),alertsSend=jest.fn().mockReturnValue(of({available:true,items:[{binding,label:'Visitor response'}],limited:false}));
      createClient.mockImplementation(options=>({send:options.hostEnvKeys.includes('ALERTS_SERVICE_HOST')?alertsSend:send}) as never);
      const objectAuth={resolveAllowedCameraIds:jest.fn().mockResolvedValue(['cam-a','cam-b'])},service=new OperationsLedgerService(objectAuth as never);
      expect(await service.visitFollowUpChoices({tenantId:'tenant-a',user,siteId:'site-a',registryId:'cam-a'})).toMatchObject({items:[{binding,label:'Visitor response'}]});
      const bound={...body,cameraRegistryId:'cam-a',arrivalFollowUp:{deadlineAt:'2099-11-04T10:30:00.000Z',binding}};
      expect(await service.createVisit({tenantId:'tenant-a',user,body:bound})).toEqual(mutation);
      objectAuth.resolveAllowedCameraIds.mockImplementation(async(input)=>input.permissionId==='alerts.response_policies.read'?['cam-a']:['cam-a','cam-b']);
      await expect(service.createVisit({tenantId:'tenant-a',user,body:bound})).rejects.toBeInstanceOf(ForbiddenException);
      expect(send.mock.calls.filter(([cmd])=>cmd.cmd==='operations.ledger.visits.create.v1')).toHaveLength(1);
    }finally{if(oldTls===undefined)delete process.env.ALERTS_SERVICE_TLS_ENABLED;else process.env.ALERTS_SERVICE_TLS_ENABLED=oldTls;}
  });

  it('reopens only the saved label with current visit and full policy camera scope',async()=>{
    const {service,send,objectAuth}=fixture(['cam-a','cam-b']);process.env.INTERNAL_SERVICE_TOKEN='fixture-token';process.env.OPERATIONS_MANUAL_VISITS_ENABLED='true';
    const binding={sourceId:'private-source',sourceRevision:1,sourceApprovalHash:'b'.repeat(64),policyId:'private-policy',policyRevision:1,policyHash:'a'.repeat(64),label:'Saved visitor response',location:{kind:'camera',id:'cam-a',siteId:'site-a',revision:'r'},typeKey:'visit-missed',registryId:'cam-a',registryIds:['cam-a','cam-b'],siteId:'site-a'};
    send.mockReturnValue(of({data:binding}));const input={tenantId:'tenant-a',user,siteId:'site-a',areaId:'area-a',visitId:'visit:one'};
    expect(await service.visitFollowUpBinding(input)).toEqual({label:'Saved visitor response'});
    objectAuth.resolveAllowedCameraIds.mockImplementation(async(input)=>input.permissionId==='alerts.response_policies.read'?['cam-a']:['cam-a','cam-b']);
    await expect(service.visitFollowUpBinding(input)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('forwards a visit cursor with freshly resolved read scope',async()=>{
    const {service,send,objectAuth}=fixture();process.env.INTERNAL_SERVICE_TOKEN='fixture-token';process.env.OPERATIONS_MANUAL_VISITS_ENABLED='true';
    send.mockReturnValue(of([]));
    await expect(service.listVisits({tenantId:'tenant-a',user,query:{siteId:'site-a',areaId:'area-a',limit:100,afterId:'visit:one'}})).resolves.toEqual([]);
    expect(objectAuth.resolveAllowedCameraIds).toHaveBeenCalledWith(expect.objectContaining({permissionId:'operations.ledger_visits.read',requireExplicitCameraIds:true}));
    expect(send).toHaveBeenCalledWith({cmd:'operations.ledger.visits.list.v1'},expect.objectContaining({tenantId:'tenant-a',allowedCameraIds:['cam-a'],body:expect.objectContaining({siteId:'site-a',areaId:'area-a',limit:100,afterId:'visit:one'})}));
    expect(ManualGuestListQuerySchema.safeParse({siteId:'site-a',areaId:'area-a',limit:'100',afterId:'visit:one',actorId:'forged'}).success).toBe(false);
  });

  it('loads named choices with only visit-read scope and trusted human authority',async()=>{
    const {service,send,objectAuth}=fixture();process.env.INTERNAL_SERVICE_TOKEN='fixture-token';process.env.OPERATIONS_MANUAL_VISITS_ENABLED='true';
    const result={choices:[{siteId:'site-a',areaId:'area-a',label:'Front desk',cameraIds:['cam-a']}],hasMore:false,cameraBindingAvailable:true};
    send.mockReturnValue(of(result));
    await expect(service.listVisitChoices({tenantId:'tenant-a',user,query:{siteId:'site-a',limit:10,includeCameras:'1'}})).resolves.toEqual({choices:[{siteId:'site-a',areaId:'area-a',label:'Front desk',cameras:[{registryId:'cam-a',label:'Entrance',writable:true}]}],hasMore:false,cameraChoicesAvailable:true,cameraBindingAvailable:true});
    expect(objectAuth.resolveAllowedCameraIds).toHaveBeenCalledWith(expect.objectContaining({permissionId:'operations.ledger_visits.read',requireExplicitCameraIds:true}));
    expect(send).toHaveBeenCalledWith({cmd:'operations.ledger.visits.choices.v1'},expect.objectContaining({tenantId:'tenant-a',allowedCameraIds:['cam-a'],internalToken:'fixture-token',body:{siteId:'site-a',limit:10,actorId:'operator',actorRole:'viewer'}}));
  });
  it('keeps an authoritative name even when it equals the area identity',async()=>{
    const {service,send}=fixture();process.env.INTERNAL_SERVICE_TOKEN='fixture-token';process.env.OPERATIONS_MANUAL_VISITS_ENABLED='true';
    const result={choices:[{siteId:'site-a',areaId:'area-a',label:'area-a',cameraIds:['cam-a']}],hasMore:false,cameraBindingAvailable:true};send.mockReturnValue(of(result));
    await expect(service.listVisitChoices({tenantId:'tenant-a',user,query:{siteId:'site-a',limit:10}})).resolves.toMatchObject({choices:[{label:'area-a'}]});
  });
  it.each([
    ['foreign site',{choices:[{siteId:'site-b',areaId:'area-a',label:'Desk'}],hasMore:false}],
    ['empty name',{choices:[{siteId:'site-a',areaId:'area-a',label:' '}],hasMore:false}],
    ['extra field',{choices:[{siteId:'site-a',areaId:'area-a',label:'Desk',private:'x'}],hasMore:false}],
    ['duplicate identity',{choices:[{siteId:'site-a',areaId:'a',label:'Desk'},{siteId:'site-a',areaId:'a',label:'Desk'}],hasMore:false}],
  ])('refuses invalid choice reply: %s',async (_case,result)=>{
    const {service,send}=fixture();process.env.INTERNAL_SERVICE_TOKEN='fixture-token';process.env.OPERATIONS_MANUAL_VISITS_ENABLED='true';send.mockReturnValue(of(result));
    await expect(service.listVisitChoices({tenantId:'tenant-a',user,query:{siteId:'site-a',limit:10}})).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
  it('preserves the strict old public area-only response even with a new owner',async()=>{
    const {service,send,topologySend}=fixture();process.env.INTERNAL_SERVICE_TOKEN='fixture-token';process.env.OPERATIONS_MANUAL_VISITS_ENABLED='true';
    send.mockReturnValue(of({choices:[{siteId:'site-a',areaId:'area-a',label:'Desk',cameraIds:['cam-a']}],hasMore:false,cameraBindingAvailable:false}));
    await expect(service.listVisitChoices({tenantId:'tenant-a',user,query:{siteId:'site-a',limit:10}})).resolves.toEqual({choices:[{siteId:'site-a',areaId:'area-a',label:'Desk'}],hasMore:false});
    expect(topologySend).not.toHaveBeenCalled();
  });
  it('keeps the installed old owner area-only reply usable with camera binding unavailable',async()=>{
    const {service,send,topologySend}=fixture();process.env.INTERNAL_SERVICE_TOKEN='fixture-token';process.env.OPERATIONS_MANUAL_VISITS_ENABLED='true';
    send.mockReturnValue(of({choices:[{siteId:'site-a',areaId:'area-a',label:'Desk'}],hasMore:false}));
    await expect(service.listVisitChoices({tenantId:'tenant-a',user,query:{siteId:'site-a',limit:10,includeCameras:'1'}})).resolves.toEqual({choices:[{siteId:'site-a',areaId:'area-a',label:'Desk',cameras:[]}],hasMore:false,cameraChoicesAvailable:false,cameraBindingAvailable:false});
    expect(topologySend).not.toHaveBeenCalled();
  });
  it('rejects an owner reply containing a camera outside the freshly resolved human scope',async()=>{
    const {service,send,topologySend}=fixture();process.env.INTERNAL_SERVICE_TOKEN='fixture-token';process.env.OPERATIONS_MANUAL_VISITS_ENABLED='true';
    send.mockReturnValue(of({choices:[{siteId:'site-a',areaId:'area-a',label:'Desk',cameraIds:['foreign']}],hasMore:false}));
    await expect(service.listVisitChoices({tenantId:'tenant-a',user,query:{siteId:'site-a',limit:10,includeCameras:'1'}})).rejects.toBeInstanceOf(ServiceUnavailableException);expect(topologySend).not.toHaveBeenCalled();
  });
  it('keeps legacy area access but withholds camera choices when Topology returns a foreign site',async()=>{
    const {service,send,topologySend}=fixture();process.env.INTERNAL_SERVICE_TOKEN='fixture-token';process.env.OPERATIONS_MANUAL_VISITS_ENABLED='true';
    send.mockReturnValue(of({choices:[{siteId:'site-a',areaId:'area-a',label:'Desk',cameraIds:['cam-a']}],hasMore:false,cameraBindingAvailable:true}));
    topologySend.mockReturnValue(of({data:[{id:'cam-a',tenantId:'tenant-a',siteId:'foreign',name:'Private'}]}));
    await expect(service.listVisitChoices({tenantId:'tenant-a',user,query:{siteId:'site-a',limit:10,includeCameras:'1'}})).resolves.toEqual({choices:[{siteId:'site-a',areaId:'area-a',label:'Desk',cameras:[]}],hasMore:false,cameraChoicesAvailable:false,cameraBindingAvailable:false});
  });
  it('does not disclose choices after camera revocation or owner area denial',async()=>{
    const {service,send,objectAuth}=fixture();process.env.INTERNAL_SERVICE_TOKEN='fixture-token';process.env.OPERATIONS_MANUAL_VISITS_ENABLED='true';
    objectAuth.resolveAllowedCameraIds.mockResolvedValueOnce([]);
    await expect(service.listVisitChoices({tenantId:'tenant-a',user,query:{siteId:'site-a',limit:10}})).rejects.toBeInstanceOf(ForbiddenException);
    expect(send).not.toHaveBeenCalled();
    send.mockReturnValueOnce(throwError(()=>({statusCode:403,message:'Operations scope does not allow this area.'})));
    await expect(service.listVisitChoices({tenantId:'tenant-a',user,query:{siteId:'site-b',limit:10}})).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('defaults off, rejects missing or machine principals and empty camera scope before owner RPC',async()=>{
    const {service,send,objectAuth}=fixture();process.env.INTERNAL_SERVICE_TOKEN='fixture-token';delete process.env.OPERATIONS_MANUAL_VISITS_ENABLED;
    await expect(service.createVisit({tenantId:'tenant-a',user,body})).rejects.toBeInstanceOf(ServiceUnavailableException);
    process.env.OPERATIONS_MANUAL_VISITS_ENABLED='true';
    await expect(service.createVisit({tenantId:'tenant-a',body})).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(service.createVisit({tenantId:'tenant-a',user:{...user,principalType:'device'},body})).rejects.toBeInstanceOf(ForbiddenException);
    objectAuth.resolveAllowedCameraIds.mockResolvedValueOnce([]);
    await expect(service.createVisit({tenantId:'tenant-a',user,body})).rejects.toBeInstanceOf(ForbiddenException);
    expect(send).not.toHaveBeenCalled();
  });
  it('stamps the human and freshly resolved explicit camera scope, never body-supplied actor fields',async()=>{
    const {service,send,objectAuth}=fixture();process.env.INTERNAL_SERVICE_TOKEN='fixture-token';process.env.OPERATIONS_MANUAL_VISITS_ENABLED='true';
    await expect(service.createVisit({tenantId:'tenant-a',user,body})).resolves.toEqual(mutation);
    expect(objectAuth.resolveAllowedCameraIds).toHaveBeenCalledWith(expect.objectContaining({permissionId:'operations.ledger_visits.write',requireExplicitCameraIds:true}));
    expect(send).toHaveBeenCalledWith({cmd:'operations.ledger.visits.create.v1'},expect.objectContaining({tenantId:'tenant-a',allowedCameraIds:['cam-a'],internalToken:'fixture-token',body:{...body,actorId:'operator',actorRole:'viewer'}}));
    await expect(service.createVisit({tenantId:'tenant-a',user,body:{...body,actorId:'forged'} as never})).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(1);
  });
  it.each([
    ['wrong id',{id:'other',state:'arrived',version:2}],
    ['stale version',{id:'visit:one',state:'arrived',version:1}],
    ['wrong state',{id:'visit:one',state:'denied',version:2}],
  ])('rejects a transition reply with %s',async (_reason,reply)=>{
    const {service,send}=fixture();process.env.INTERNAL_SERVICE_TOKEN='fixture-token';process.env.OPERATIONS_MANUAL_VISITS_ENABLED='true';
    send.mockReturnValue(of(reply));
    await expect(service.transitionVisit({tenantId:'tenant-a',user,body:{siteId:'site-a',areaId:'area-a',visitId:'visit:one',commandId:'c',expectedVersion:1,action:'arrive'}})).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
  it('rejects a create reply that is not expected version one',async()=>{
    const {service,send}=fixture();process.env.INTERNAL_SERVICE_TOKEN='fixture-token';process.env.OPERATIONS_MANUAL_VISITS_ENABLED='true';
    send.mockReturnValue(of({...mutation,state:'arrived'}));
    await expect(service.createVisit({tenantId:'tenant-a',user,body})).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
  it.each(['wrong-site','wrong-camera'])('passes fresh scope and honors the owner area denial for %s',async scenario=>{
    const {service,send,objectAuth}=fixture(scenario==='wrong-camera'?['cam-b']:['cam-a']);
    process.env.INTERNAL_SERVICE_TOKEN='fixture-token';process.env.OPERATIONS_MANUAL_VISITS_ENABLED='true';
    send.mockImplementation((_command,payload)=>{
      const authorized=payload.body.siteId==='site-a' && payload.allowedCameraIds.includes('cam-a');
      return authorized?of([]):throwError(()=>({statusCode:403,message:'Operations scope does not allow this area.'}));
    });
    await expect(service.listVisits({tenantId:'tenant-a',user,query:{siteId:scenario==='wrong-site'?'site-b':'site-a',areaId:'area-a',limit:10}})).rejects.toBeInstanceOf(ForbiddenException);
    expect(objectAuth.resolveAllowedCameraIds).toHaveBeenCalledWith(expect.objectContaining({permissionId:'operations.ledger_visits.read',requireExplicitCameraIds:true}));
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('rechecks read/write scope, preserves JSON references and propagates owner denial and unavailability',async()=>{
    const {service,send,objectAuth}=fixture();process.env.INTERNAL_SERVICE_TOKEN='fixture-token';process.env.OPERATIONS_MANUAL_VISITS_ENABLED='true';
    const visit={...mutation,tenantId:'tenant-a',siteId:'site-a',areaId:'area-a',visitRef:body.visitRef,hostRef:body.hostRef,expectedFrom:body.expectedFrom,expectedUntil:body.expectedUntil,updatedAt:body.expectedFrom};
    send.mockReturnValueOnce(of([visit]));await expect(service.listVisits({tenantId:'tenant-a',user,query:{siteId:'site-a',areaId:'area-a',limit:10}})).resolves.toEqual([visit]);
    expect(objectAuth.resolveAllowedCameraIds).toHaveBeenLastCalledWith(expect.objectContaining({permissionId:'operations.ledger_visits.read',requireExplicitCameraIds:true}));
    send.mockReturnValueOnce(of({...mutation,id:'a/?#',state:'arrived',version:2}));
    const action={siteId:'site-a',areaId:'area-a',visitId:'a/?#',commandId:'c',expectedVersion:1,action:'arrive' as const};
    await service.transitionVisit({tenantId:'tenant-a',user,body:action});
    expect(send.mock.calls[1][1].body.visitId).toBe('a/?#');
    send.mockReturnValueOnce(throwError(()=>({statusCode:403,message:'Operations scope does not allow this area.'})));
    await expect(service.createVisit({tenantId:'tenant-a',user,body})).rejects.toBeInstanceOf(ForbiddenException);
    send.mockReturnValueOnce(throwError(()=>new Error('connection failed')));
    await expect(service.createVisit({tenantId:'tenant-a',user,body})).rejects.toBeInstanceOf(ServiceUnavailableException);
    send.mockReturnValueOnce(of([{...visit,siteId:'foreign-site'}]));
    await expect(service.listVisits({tenantId:'tenant-a',user,query:{siteId:'site-a',areaId:'area-a',limit:10}})).rejects.toBeInstanceOf(ServiceUnavailableException);
    objectAuth.resolveAllowedCameraIds.mockResolvedValueOnce([]);
    await expect(service.listVisits({tenantId:'tenant-a',user,query:{siteId:'site-a',areaId:'area-a',limit:10}})).rejects.toBeInstanceOf(ForbiddenException);
    expect(send).toHaveBeenCalledTimes(5);
  });
});
