import {MeasurementRuleReadbackController,NATIVE_RULE_READ_COMMANDS} from './measurement-rule-readback.controller';
import {MeasurementRuleReadback} from './measurement-v2-rule-readback';
import {MeasurementRuleReadbackModule} from '../modules/measurement-rule-readback.module';
import {AnalyticsCoreModule} from '../modules/analytics-core.module';

describe('internal native readback transport boundary',()=>{
  const scope={tenantId:'tenant',registryId:'camera',ruleId:'rule',episodeId:'episode'};
  const page={...scope,streamGeneration:1,throughDecision:1,snapshotToken:'owner-snapshot',after:0,limit:100};
  const prior=process.env.INTERNAL_SERVICE_TOKEN,priorFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;
  beforeEach(()=>{process.env.INTERNAL_SERVICE_TOKEN='readback-fixture-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;});
  afterEach(()=>{jest.restoreAllMocks();if(prior===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=prior;
    if(priorFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=priorFile;});
  it('mounts the exact owner transport without enabling configured execution',()=>{
    expect(Reflect.getMetadata('imports',AnalyticsCoreModule)).toContain(MeasurementRuleReadbackModule);
    expect(Reflect.getMetadata('controllers',MeasurementRuleReadbackModule)).toContain(MeasurementRuleReadbackController);
    expect(Object.values(NATIVE_RULE_READ_COMMANDS)).toHaveLength(6);
  });
  it.each(['checkpoint','evidence','sources','count','milestones'] as const)('authenticates before calling %s owner',name=>{
    const method={checkpoint:'readCheckpoint',evidence:'readEvidencePage',sources:'readSources',count:'readCountCut',milestones:'readMilestones'}[name] as keyof MeasurementRuleReadback;
    const spy=jest.spyOn(MeasurementRuleReadback.prototype,method as any).mockResolvedValue({data:{quality:{status:'unknown'}}});
    const controller=new MeasurementRuleReadbackController({} as never);
    expect(()=>controller[name]({...page,internalToken:'foreign'})).toThrow('invalid internal token');
    expect(spy).not.toHaveBeenCalled();
  });
  it.each([{...page,limit:101},{...page,after:-1},{...page,episodeId:undefined},{...page,streamGeneration:0},
    {...page,tenantId:''},{...page,actorId:'fabricated'},{...page,throughDecision:Number.MAX_SAFE_INTEGER+1}])('rejects unbounded, incomplete or public envelopes',request=>{
    const spy=jest.spyOn(MeasurementRuleReadback.prototype,'readEvidencePage');
    expect(()=>new MeasurementRuleReadbackController({} as never).evidence({...request,internalToken:'readback-fixture-token'})).toThrow();
    expect(spy).not.toHaveBeenCalled();
  });
  it('strips only the authenticated transport token and preserves the complete pinned query',async()=>{
    const reply={data:{quality:{status:'unknown'},resetRequired:true}},spy=jest.spyOn(MeasurementRuleReadback.prototype,'readEvidencePage').mockResolvedValue(reply as never);
    expect(await new MeasurementRuleReadbackController({} as never).evidence({...page,internalToken:'readback-fixture-token'})).toBe(reply);
    expect(spy).toHaveBeenCalledWith(page);
  });
  it('preserves the actual current generation query and requires generation on an immutable opening bound',async()=>{
    const spy=jest.spyOn(MeasurementRuleReadback.prototype,'readCheckpoint').mockResolvedValue({data:{quality:{status:'unknown'}}} as never);
    const controller=new MeasurementRuleReadbackController({} as never);
    await controller.checkpoint({...scope,streamGeneration:1,internalToken:'readback-fixture-token'});
    await controller.checkpoint({...scope,streamGeneration:1,throughDecision:2,internalToken:'readback-fixture-token'});
    expect(spy).toHaveBeenNthCalledWith(1,{...scope,streamGeneration:1});expect(spy).toHaveBeenNthCalledWith(2,{...scope,streamGeneration:1,throughDecision:2});
    expect(()=>controller.checkpoint({...scope,throughDecision:2,internalToken:'readback-fixture-token'})).toThrow();expect(spy).toHaveBeenCalledTimes(2);
  });
  it('authenticates and bounds original effects before handing the exact query to its owner',async()=>{
    const request={...scope,streamGeneration:1,throughDecision:2,episodeFirstDecision:1,afterDecision:0,limit:20,
      anchorHash:'a'.repeat(64),countCutId:'count-cut'};
    const spy=jest.spyOn(MeasurementRuleReadback.prototype,'readEffectsPage').mockResolvedValue({data:{quality:{status:'unknown'}}} as never);
    const controller=new MeasurementRuleReadbackController({} as never);
    expect(()=>controller.effects({...request,internalToken:'foreign'})).toThrow('invalid internal token');
    expect(()=>controller.effects({...request,limit:21,internalToken:'readback-fixture-token'})).toThrow();
    expect(()=>controller.effects({...request,scopeOverride:'foreign',internalToken:'readback-fixture-token'})).toThrow();
    expect(spy).not.toHaveBeenCalled();
    await controller.effects({...request,internalToken:'readback-fixture-token'});expect(spy).toHaveBeenCalledWith(request);
  });
  it('never relabels an unknown foreign scope as complete',async()=>{
    // Actual owner handles a missing foreign model/read as unknown; transport preserves it unchanged.
    const controller=new MeasurementRuleReadbackController({model:()=>{throw new Error('foreign model');}} as never);
    expect(await controller.checkpoint({...scope,tenantId:'foreign',internalToken:'readback-fixture-token'})).toMatchObject({data:{quality:{status:'unknown'},resetRequired:true}});
  });
});
