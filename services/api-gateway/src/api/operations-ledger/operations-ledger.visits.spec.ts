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
    const send=jest.fn().mockReturnValue(of(mutation)); createClient.mockReturnValue({send} as never);
    const objectAuth={resolveAllowedCameraIds:jest.fn().mockResolvedValue(cameras)};
    return {send,objectAuth,service:new OperationsLedgerService(objectAuth as never)};
  }
  it('registers only the four protected routes and strict public schemas',()=>{
    for(const [handler,path,method,permission] of [
      ['listVisitChoices','visits/choices',RequestMethod.GET,'operations.ledger_visits.read'],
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
  it('loads named choices with only visit-read scope and trusted human authority',async()=>{
    const {service,send,objectAuth}=fixture();process.env.INTERNAL_SERVICE_TOKEN='fixture-token';process.env.OPERATIONS_MANUAL_VISITS_ENABLED='true';
    const result={choices:[{siteId:'site-a',areaId:'area-a',label:'Front desk'}],hasMore:false};
    send.mockReturnValue(of(result));
    await expect(service.listVisitChoices({tenantId:'tenant-a',user,query:{siteId:'site-a',limit:10}})).resolves.toEqual(result);
    expect(objectAuth.resolveAllowedCameraIds).toHaveBeenCalledWith(expect.objectContaining({permissionId:'operations.ledger_visits.read',requireExplicitCameraIds:true}));
    expect(send).toHaveBeenCalledWith({cmd:'operations.ledger.visits.choices.v1'},expect.objectContaining({tenantId:'tenant-a',allowedCameraIds:['cam-a'],internalToken:'fixture-token',body:{siteId:'site-a',limit:10,actorId:'operator',actorRole:'viewer'}}));
  });
  it('keeps an authoritative name even when it equals the area identity',async()=>{
    const {service,send}=fixture();process.env.INTERNAL_SERVICE_TOKEN='fixture-token';process.env.OPERATIONS_MANUAL_VISITS_ENABLED='true';
    const result={choices:[{siteId:'site-a',areaId:'area-a',label:'area-a'}],hasMore:false};send.mockReturnValue(of(result));
    await expect(service.listVisitChoices({tenantId:'tenant-a',user,query:{siteId:'site-a',limit:10}})).resolves.toEqual(result);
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
