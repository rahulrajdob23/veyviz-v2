import {ruleEpisodeHash} from '@veyviz/contracts/dist/rule-episode-v1';
import {GenericCameraAuthorityController} from './generic-camera-authority.controller';

describe('generic camera enrollment authority',()=>{
  const previous=process.env.INTERNAL_SERVICE_TOKEN;
  const input={version:1,tenantId:'tenant-a',registryId:'camera-a',actorType:'user',actorId:'user-a',permissionId:'alerts.response_policies.configure',allowedCameraIds:['camera-a'],internalToken:'fixture-token'};
  const {internalToken:_token,...request}=input;void _token;
  const block={version:1,tenantId:'tenant-a',commandId:'command-a',requestHash:ruleEpisodeHash(request),cohortDigest:'b'.repeat(64),members:[{registryId:'camera-a',generation:1}]};
  beforeEach(()=>{process.env.INTERNAL_SERVICE_TOKEN='fixture-token';});
  afterAll(()=>{if(previous===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=previous;});
  it('rechecks current IAM and requires the exact confirmed owner acknowledgement',async()=>{
    const camera={id:'camera-a',siteId:'site-a',agentId:'agent-a',cameraId:'cam-a',permitted:true};
    const sites={assertActiveCamera:jest.fn().mockResolvedValue(camera)},iam={hasPolicyConfigurePermission:jest.fn().mockResolvedValue(true)},remote={};
    const owner={canonical:jest.fn().mockResolvedValue({registryId:'camera-a',canonicalScope:{tenantId:'tenant-a',registryId:'camera-a',siteId:'site-a',agentId:'agent-a',cameraId:'cam-a'},enabled:true}),
      reserve:jest.fn(async(_input:unknown,cohort:(session:never)=>Promise<unknown>)=>{await cohort({} as never);return block;}),block:jest.fn(),apply:jest.fn(async(_b:unknown,authorize:()=>Promise<boolean>,cohort:(session:never)=>Promise<unknown>,mutation:(session:never)=>Promise<unknown>)=>{if(!await authorize())throw new Error('denied');await cohort({} as never);await mutation({} as never);}),
      deliver:jest.fn().mockResolvedValue({...block,members:[{registryId:'camera-a',requestedGeneration:1,generation:1,state:'confirmed',result:'accepted'}]}),cancel:jest.fn()};
    const controller=new GenericCameraAuthorityController(owner as never,sites as never,iam as never,remote as never);
    await expect(controller.enroll(input)).resolves.toMatchObject({commandId:'command-a'});expect(iam.hasPolicyConfigurePermission).toHaveBeenCalledTimes(2);
    expect(owner.apply).toHaveBeenCalledTimes(1);expect(owner.deliver).toHaveBeenCalledTimes(1);
    await expect(controller.enroll({...input,actorType:'client'})).rejects.toThrow();expect(owner.reserve).toHaveBeenCalledTimes(1);
    await expect(controller.enroll({...input,internalToken:'wrong'})).rejects.toThrow();
    await expect(controller.enroll({...input,unexpected:true})).rejects.toThrow();
    await expect(controller.enroll(null)).rejects.toThrow();expect(owner.reserve).toHaveBeenCalledTimes(1);
    await expect(controller.read({version:1,tenantId:'tenant-a',commandId:'command-a',internalToken:'wrong'})).rejects.toThrow();
    iam.hasPolicyConfigurePermission.mockResolvedValue(false);await expect(controller.enroll(input)).rejects.toThrow();expect(owner.reserve).toHaveBeenCalledTimes(1);
  });
});
