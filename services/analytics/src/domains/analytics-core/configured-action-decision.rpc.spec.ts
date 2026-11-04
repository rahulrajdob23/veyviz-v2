import 'reflect-metadata';
import { AnalyticsCoreController } from './analytics-core.controller';

it('requires the internal token and strict exact-action scope before decision readback', async () => {
  const previous=process.env.INTERNAL_SERVICE_TOKEN, previousFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;
  process.env.INTERNAL_SERVICE_TOKEN='decision-read-fixture';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
  const readConfiguredActionDecision=jest.fn(async (scope:unknown)=>({data:scope}));
  const controller=new AnalyticsCoreController({} as never,undefined,{readConfiguredActionDecision} as never);
  const scope={tenantId:'tenant-a',registryId:'camera-a',actionId:'action-a',receiptHash:'a'.repeat(64),decisionId:'decision-a'};
  try {
    expect(()=>controller.readConfiguredActionDecision({...scope,internalToken:'wrong'})).toThrow();
    expect(()=>controller.readConfiguredActionDecision({...scope,internalToken:'decision-read-fixture',extra:'forged'})).toThrow();
    expect(readConfiguredActionDecision).not.toHaveBeenCalled();
    await expect(controller.readConfiguredActionDecision({...scope,internalToken:'decision-read-fixture'})).resolves.toEqual({data:scope});
    expect(readConfiguredActionDecision).toHaveBeenCalledWith(scope);
  } finally {
    if(previous===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=previous;
    if(previousFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=previousFile;
  }
});

it('requires authenticated exact scope for a retained action milestone',async()=>{
  const previous=process.env.INTERNAL_SERVICE_TOKEN,previousFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;
  const readConfiguredActionMilestone=jest.fn(async(scope:unknown)=>({data:scope}));
  const controller=new AnalyticsCoreController({} as never,undefined,{readConfiguredActionMilestone} as never);
  const scope={tenantId:'tenant-a',registryId:'camera-a',actionId:'action-a',receiptHash:'a'.repeat(64),decisionId:'decision-a'};
  try{process.env.INTERNAL_SERVICE_TOKEN='milestone-fixture';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    expect(()=>controller.readConfiguredActionMilestone({...scope,internalToken:'wrong'})).toThrow();
    expect(()=>controller.readConfiguredActionMilestone({...scope,internalToken:'milestone-fixture',extra:'forged'})).toThrow();
    expect(readConfiguredActionMilestone).not.toHaveBeenCalled();
    await expect(controller.readConfiguredActionMilestone({...scope,internalToken:'milestone-fixture'})).resolves.toEqual({data:scope});
    expect(readConfiguredActionMilestone).toHaveBeenCalledWith(scope);
  }finally{if(previous===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=previous;
    if(previousFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=previousFile;}
});
