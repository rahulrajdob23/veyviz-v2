import {createMountedCountOwners,MountedCountRecovery} from './measurement-rule-counts-mounted';
import {MongoCountPendingScopes} from './measurement-rule-counts-pending-scopes';

describe('count runtime composition',()=>{
  afterEach(()=>jest.restoreAllMocks());
  it('never opens a scanner, constructs an owner, or polls when qualification or readiness is absent',async()=>{
    const runtime={countOwnerPorts:jest.fn()},app={measurementRuleCountMaterializer:jest.fn()},connection={model:jest.fn()};
    expect(await createMountedCountOwners(connection as never,app as never,runtime as never,undefined,false)).toBeUndefined();
    expect(await createMountedCountOwners(connection as never,app as never,runtime as never,undefined,true)).toBeUndefined();
    expect(runtime.countOwnerPorts).not.toHaveBeenCalled();expect(connection.model).not.toHaveBeenCalled();
    const poller=new MountedCountRecovery(undefined);poller.onModuleInit();expect(await poller.tick()).toBe(false);poller.onModuleDestroy();
  });
  it('holds the real ingress and poller when index readback fails',async()=>{
    const ports={work:{},recovery:{}},runtime={countOwnerPorts:()=>ports},app={measurementRuleCountMaterializer:jest.fn()},connection={model:()=>({})};
    jest.spyOn(MongoCountPendingScopes.prototype,'assertReady').mockRejectedValue(new Error('index absent'));
    expect(await createMountedCountOwners(connection as never,app as never,runtime as never,{} as never,true)).toBeUndefined();
    expect(app.measurementRuleCountMaterializer).not.toHaveBeenCalled();
  });
  it('wires the exact runtime work, recovery and reader objects to one shared count bundle',async()=>{
    const work={},recovery={},readiness={},runtime={countOwnerPorts:()=>({work,recovery})},materializer={},
      app={measurementRuleCountMaterializer:jest.fn(()=>materializer)},connection={model:()=>({})};
    jest.spyOn(MongoCountPendingScopes.prototype,'assertReady').mockResolvedValue(undefined);
    const owners=await createMountedCountOwners(connection as never,app as never,runtime as never,readiness as never,true);
    expect(owners).toBeDefined();expect(app.measurementRuleCountMaterializer).toHaveBeenCalledWith(readiness);
    expect(Reflect.get(owners!.analytics,'work')).toBe(work);
    const child=Reflect.get(owners!.counts,'policy');expect(Reflect.get(child,'recovery')).toBe(recovery);
    expect(Reflect.get(owners!.counts,'authority')).toBe(owners!.analytics);expect(Reflect.get(owners!.counts,'effects')).toBe(owners!.analytics);
  });
});
