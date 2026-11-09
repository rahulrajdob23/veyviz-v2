import {of} from 'rxjs';
import {GenericCameraAuthorityController} from './generic-camera-authority.controller';
import {policyHash} from './response-policy.contract';

describe('generic camera authority authenticated owner transport',()=>{
  const originalToken=process.env.INTERNAL_SERVICE_TOKEN,originalFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;
  const scope={tenantId:'tenant',registryId:'camera',siteId:'site'};
  const block={version:1 as const,tenantId:'tenant',commandId:'command',requestHash:'a'.repeat(64),cohortDigest:'b'.repeat(64),members:[{registryId:'camera',generation:1}]};
  const confirmation={...block,outcome:'applied' as const,members:[{...block.members[0],canonicalScope:scope,semanticHash:policyHash({...scope,enabled:true}),enabled:true}]};
  beforeEach(()=>{process.env.INTERNAL_SERVICE_TOKEN='camera-fixture-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;});
  afterAll(()=>{
    if(originalToken===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=originalToken;
    if(originalFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=originalFile;
  });
  function fixture(owner:unknown={block,confirmation}){
    const order:string[]=[],ack={committed:true};
    const session={endSession:jest.fn(async()=>{order.push('end');}),withTransaction:jest.fn(async(work:()=>Promise<unknown>,options:unknown)=>{
      expect(options).toMatchObject({readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
      order.push('transaction');const result=await work();order.push('commit');return result;
    })};
    const connection={startSession:jest.fn(async()=>{order.push('session');return session;})};
    const projection={blockInSession:jest.fn(async()=>{order.push('write');return ack;}),confirmInSession:jest.fn(async()=>{order.push('write');return ack;})};
    const client={send:jest.fn(()=>{order.push('owner');return of(owner);}),close:jest.fn()};
    const controller=new GenericCameraAuthorityController(connection as never,projection as never);Reflect.set(controller,'client',client);
    return {controller,connection,session,projection,client,order,ack};
  }
  it('rereads the actual owner before starting Mongo and acknowledges only after majority commit',async()=>{
    const f=fixture();expect(await f.controller.block({...block,internalToken:'camera-fixture-token'})).toBe(f.ack);
    expect(f.order).toEqual(['owner','session','transaction','write','commit','end']);
    expect(f.client.send).toHaveBeenCalledWith({cmd:'topology.generic-camera-authority.read.v1'},
      {version:1,tenantId:'tenant',commandId:'command',internalToken:'camera-fixture-token'});
  });
  it('rejects unauthenticated and malformed carriers before owner or database access',async()=>{
    const f=fixture();await expect(f.controller.block({...block,internalToken:'wrong'})).rejects.toThrow('invalid internal token');
    await expect(f.controller.block({...block,internalToken:'camera-fixture-token',actor:'invented'})).rejects.toThrow('Invalid camera authority block');
    expect(f.client.send).not.toHaveBeenCalled();expect(f.connection.startSession).not.toHaveBeenCalled();
  });
  it('does not accept an invented confirmation or a nonterminal owner record',async()=>{
    const f=fixture({block,confirmation:null});await expect(f.controller.confirm({...confirmation,internalToken:'camera-fixture-token'})).rejects.toThrow('owner record differs');
    expect(f.connection.startSession).not.toHaveBeenCalled();
    const other=fixture();await expect(other.controller.confirm({...confirmation,outcome:'cancelled',internalToken:'camera-fixture-token'})).rejects.toThrow('owner record differs');
    expect(other.connection.startSession).not.toHaveBeenCalled();
  });
  it('returns no success acknowledgement on commit failure and always ends the session',async()=>{
    const f=fixture();f.session.withTransaction.mockImplementationOnce(async()=>{throw new Error('unknown commit');});
    await expect(f.controller.confirm({...confirmation,internalToken:'camera-fixture-token'})).rejects.toThrow('unknown commit');
    expect(f.session.endSession).toHaveBeenCalledTimes(1);
  });
  it('reads the retained purge tombstone under majority concern and distinguishes missing evidence',async()=>{
    const f=fixture(),query={readConcern:jest.fn(),lean:jest.fn(),exec:jest.fn()};
    query.readConcern.mockReturnValue(query);query.lean.mockReturnValue(query);
    query.exec.mockResolvedValueOnce({generation:3,purgedAt:new Date(1234)}).mockResolvedValueOnce(null);
    const model={findOne:jest.fn(()=>query)};Reflect.set(f.connection,'model',jest.fn(()=>model));
    expect(await f.controller.purgeState({version:1,tenantId:'tenant',internalToken:'camera-fixture-token'}))
      .toEqual({version:1,tenantId:'tenant',generation:3,purgedAt:1234});
    expect(query.readConcern).toHaveBeenCalledWith('majority');expect(model.findOne).toHaveBeenCalledWith({tenantId:'tenant'});
    expect(await f.controller.purgeState({version:1,tenantId:'tenant',internalToken:'camera-fixture-token'}))
      .toEqual({version:1,tenantId:'tenant',generation:0,purgedAt:null});
    expect(f.client.send).not.toHaveBeenCalled();expect(f.connection.startSession).not.toHaveBeenCalled();
  });
});
