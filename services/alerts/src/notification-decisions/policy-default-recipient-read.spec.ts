import {PolicyNotificationRoutes} from './policy-notification-routes';
import {policy as policyFixture} from '../response-policy/response-policy.test-fixtures';

describe('current default recipient read',()=>{
  it('joins only opted-in matching contacts with current camera authority and fails closed on unavailable IAM',async()=>{
    const policy=policyFixture();policy.notifications={mode:'alert_type_defaults',responseTypeKey:'type',occasions:['initial']};
    const book={routingRevision:2,routingAuthorityRef:'authority',recipients:[
      {id:'allowed',label:'Security desk',channel:'email',contact:'desk@example.invalid',i4Binding:{principalId:'principal-a',consent:'opted_in'}},
      {id:'denied',label:'Other desk',channel:'email',contact:'other@example.invalid',i4Binding:{principalId:'principal-b',consent:'opted_in'}},
      {id:'opted-out',label:'Private desk',channel:'email',contact:'private@example.invalid',i4Binding:{principalId:'principal-c',consent:'opted_out'}}]};
    const routing={readVersioned:jest.fn(async()=>book)},iam={assessRecipient:jest.fn(async(input:{recipientId:string}):Promise<'eligible'|'denied'|'unavailable'>=>input.recipientId==='allowed'?'eligible':'denied')};
    const policies={transaction:jest.fn(async(_tenant:string,_policy:string,work:(tx:unknown)=>Promise<unknown>)=>work({get:async(kind:string)=>kind==='head'?{revision:policy.revision}:policy}))};
    const routes=Object.create(PolicyNotificationRoutes.prototype) as PolicyNotificationRoutes;
    Reflect.set(routes,'routing',routing);Reflect.set(routes,'iam',iam);Reflect.set(routes,'policies',policies);
    const defaults={email:['desk@example.invalid','other@example.invalid','private@example.invalid'],whatsapp:[]};
    const result=await routes.defaultRecipientLabels(policy.tenantId,policy,policy.stages[0].id,defaults);
    expect(result.recipients).toEqual([{recipientId:'allowed',label:'Security desk',channel:'email'}]);
    expect(JSON.stringify(result)).not.toMatch(/example|principal/);expect(iam.assessRecipient).toHaveBeenCalledTimes(2);
    iam.assessRecipient.mockResolvedValueOnce('unavailable');await expect(routes.defaultRecipientLabels(policy.tenantId,policy,policy.stages[0].id,defaults)).rejects.toThrow('notification_policy_route_unavailable');
  });
});
