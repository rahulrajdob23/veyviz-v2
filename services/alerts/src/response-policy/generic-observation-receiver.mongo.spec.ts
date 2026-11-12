import {randomUUID} from 'node:crypto';
import {createConnection,type Connection} from 'mongoose';
import {GenericObservationReceiver} from './generic-observation-receiver';
import {RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema} from './response-policy.store';
import {AlertTriageGenerationEntity,AlertTriageGenerationSchema} from '../models/alert-triage.model';
const uri=process.env.ALERTS_INTEGRATION_MONGO_URI;
(uri?describe:describe.skip)('observation ARM recovery — real Mongo and controlled owner ports',()=>{
 const dbName=`i3_observation_receiver_${randomUUID().replaceAll('-','')}`;let connection:Connection;
 beforeAll(async()=>{connection=await createConnection(uri!,{dbName}).asPromise();await connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema).init();await connection.model(AlertTriageGenerationEntity.name,AlertTriageGenerationSchema).init();});
 afterAll(async()=>{if(connection){try{if(connection.name!==dbName||!/^i3_observation_receiver_[a-f0-9]{32}$/.test(dbName))throw new Error('fixture_cleanup_scope');await connection.dropDatabase();}finally{await connection.close();}}});
 it('resumes the reserved request after interruption before issuer enrollment',async()=>{
  const identity={tenantId:'tenant-before-enroll',principalId:'client'},input={requestId:'request',registryId:'camera',sourceId:'custom'};
  const contract={version:1 as const,...identity,registryId:'camera',siteId:'site',sourceId:'custom',sourceRevision:'a'.repeat(64),capabilityId:'capability',capabilityRevision:'revision',correlationDomain:'camera' as const,epoch:'epoch',origin:'simulated' as const,configurationHash:'d'.repeat(64),profileHash:'b'.repeat(64),iamGeneration:1,deviceGeneration:1,maxLatenessMs:0,validUntil:Date.now()+60000,qualificationHash:'c'.repeat(64)};
  let interrupted=true;const requestIds:string[]=[];const enrollment={arm:jest.fn(async(value:{requestId:string})=>{requestIds.push(value.requestId);if(interrupted){interrupted=false;throw new Error('fixture interrupted enrollment');}return {iam:{generation:1},device:{generation:1}};})},grant={readCurrentInSession:async()=>({iamGeneration:1,deviceGeneration:1})},camera={currentScopeInSession:async()=>({siteId:'site'})};
  const capability={bindClock:jest.fn(),issueInSession:jest.fn(async()=>contract)},completeness={startEpochInSession:jest.fn(async()=>({status:'started'})),activateEpochInSession:jest.fn(async()=>({status:'active'}))},clock={issueAfterCommittedArming:jest.fn(async()=>undefined)};
  const make=()=>new GenericObservationReceiver(connection,enrollment as never,grant as never,camera as never,capability as never,completeness as never,clock as never);
  await expect(make().arm(identity,input,{fixture:true})).rejects.toThrow('fixture interrupted enrollment');await expect(make().arm(identity,input,{fixture:true})).resolves.toEqual(contract);
  expect(requestIds).toEqual(['request','request']);expect(capability.issueInSession).toHaveBeenCalledTimes(1);
 });
 it('reuses the request after issuer confirmation but before capability commit',async()=>{
  const identity={tenantId:'tenant-before-capability',principalId:'client'},input={requestId:'request',registryId:'camera',sourceId:'custom'};
  const contract={version:1 as const,...identity,registryId:'camera',siteId:'site',sourceId:'custom',sourceRevision:'a'.repeat(64),capabilityId:'capability',capabilityRevision:'revision',correlationDomain:'camera' as const,epoch:'epoch',origin:'simulated' as const,configurationHash:'d'.repeat(64),profileHash:'b'.repeat(64),iamGeneration:1,deviceGeneration:1,maxLatenessMs:0,validUntil:Date.now()+60000,qualificationHash:'c'.repeat(64)};
  const ids:string[]=[],enrollment={arm:jest.fn(async(value:{requestId:string})=>{ids.push(value.requestId);return {iam:{generation:1},device:{generation:1}};})},grant={readCurrentInSession:async()=>({iamGeneration:1,deviceGeneration:1})},camera={currentScopeInSession:async()=>({siteId:'site'})};
  let interrupted=true;const capability={bindClock:jest.fn(),issueInSession:jest.fn(async()=>{if(interrupted){interrupted=false;throw new Error('fixture interrupted capability');}return contract;})},completeness={startEpochInSession:jest.fn(async()=>({status:'started'})),activateEpochInSession:jest.fn(async()=>({status:'active'}))},clock={issueAfterCommittedArming:jest.fn(async()=>undefined)};
  const make=()=>new GenericObservationReceiver(connection,enrollment as never,grant as never,camera as never,capability as never,completeness as never,clock as never);
  await expect(make().arm(identity,input,{fixture:true})).rejects.toThrow('fixture interrupted capability');await expect(make().arm(identity,input,{fixture:true})).resolves.toEqual(contract);
  expect(ids).toEqual(['request','request']);expect(capability.issueInSession).toHaveBeenCalledTimes(2);
 });
 it('reuses the retained capability after interruption before the clock receipt',async()=>{
  const identity={tenantId:'tenant',principalId:'client'},input={requestId:'request',registryId:'camera',sourceId:'custom'};
  const contract={version:1 as const,...identity,registryId:'camera',siteId:'site',sourceId:'custom',sourceRevision:'a'.repeat(64),capabilityId:'capability',capabilityRevision:'revision',correlationDomain:'camera' as const,epoch:'epoch',origin:'simulated' as const,configurationHash:'d'.repeat(64),profileHash:'b'.repeat(64),iamGeneration:1,deviceGeneration:1,maxLatenessMs:0,validUntil:Date.now()+60000,qualificationHash:'c'.repeat(64)};
  const enrollment={arm:jest.fn(async()=>({iam:{generation:1},device:{generation:1}}))},grant={readCurrentInSession:async()=>({iamGeneration:1,deviceGeneration:1})},camera={currentScopeInSession:async()=>({siteId:'site'})};
  const capability={bindClock:jest.fn(),issueInSession:jest.fn(async()=>contract)},completeness={startEpochInSession:jest.fn(async()=>({status:'started'})),activateEpochInSession:jest.fn(async()=>({status:'active'}))};
  let first=true;const clock={issueAfterCommittedArming:jest.fn(async()=>{if(first){first=false;throw new Error('fixture interruption');}})};
  const make=()=>new GenericObservationReceiver(connection,enrollment as never,grant as never,camera as never,capability as never,completeness as never,clock as never);
  await expect(make().arm(identity,input,{fixture:true})).rejects.toThrow('fixture interruption');await expect(make().arm(identity,input,{fixture:true})).resolves.toEqual(contract);
  expect(capability.issueInSession).toHaveBeenCalledTimes(1);expect(enrollment.arm).toHaveBeenCalledTimes(1);expect(completeness.startEpochInSession).toHaveBeenCalledTimes(2);
  await expect(make().arm(identity,{...input,sourceId:'other'},{fixture:true})).rejects.toThrow('generic_observation_arm_conflict');
 });
});
