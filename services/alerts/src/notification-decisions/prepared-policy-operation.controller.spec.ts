import {PATTERN_METADATA} from '@nestjs/microservices/constants';
import {AlertsDomainController} from '../domains/alerts/alerts.controller';
import {AlertsDomainService} from '../domains/alerts/alerts.service';

it('registers the internal operation status route and authenticates before the owner read',async()=>{
  const old=process.env.INTERNAL_SERVICE_TOKEN,oldFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;
  try{
    process.env.INTERNAL_SERVICE_TOKEN='fixture-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    const owner={status:jest.fn().mockResolvedValue({data:null})};
    const service=Object.create(AlertsDomainService.prototype) as AlertsDomainService;Object.assign(service,{preparedPolicyOperation:owner});
    const controller=new AlertsDomainController(service),request={tenantId:'tenant',operationId:'operation',inputHash:'a'.repeat(64)};
    expect(Reflect.getMetadata(PATTERN_METADATA,controller.ruleActionableOperationStatus)).toEqual([{cmd:'alerts.rule-actionable.operation.status.v1'}]);
    await expect(controller.ruleActionableOperationStatus({...request,internalToken:'wrong'})).rejects.toThrow();
    await expect(controller.ruleActionableOperationStatus({...request,internalToken:'fixture-token',extra:true})).rejects.toThrow();
    expect(owner.status).not.toHaveBeenCalled();
    await expect(controller.ruleActionableOperationStatus({...request,internalToken:'fixture-token'})).resolves.toEqual({data:null});
    expect(owner.status).toHaveBeenCalledWith(request);
  }finally{
    if(old===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=old;
    if(oldFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=oldFile;
  }
});
