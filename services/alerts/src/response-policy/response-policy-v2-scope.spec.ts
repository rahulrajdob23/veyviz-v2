import type {ResponsePolicyV2} from '@veyviz/contracts/dist/response-policy-v2';
import {ResponsePolicyTopologyScope} from './response-policy.topology-scope';
import {ResponsePolicyConfigAuthority} from './response-policy.config-authority';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {policy as legacy} from './response-policy.test-fixtures';

function fixture(){
  const camera={tenantId:'tenant',registryId:'camera-a',cameraId:'short-a',siteId:'site'};
  const {windowMs:unused,...base}=legacy();void unused;
  const policy:ResponsePolicyV2={...base,schemaVersion:'responsePolicyV2',clear:'manual',
    location:{kind:'camera',id:'camera-a',siteId:'site',revision:`camera-scope:${ruleEpisodeHash(camera)}`},
    selectors:[{id:'custom',kind:'alert_type',sourceId:'custom-a',sourceRevision:'a'.repeat(64),domainClass:'operational',registryIds:['camera-a']}],
    stages:[{id:'stage',severity:'medium',requires:[],condition:{kind:'expression',version:2,root:{kind:'occurrence',selectorId:'custom'}},routeRefs:[]}]};
  const topology=new ResponsePolicyTopologyScope(),catalog={allowsCatalogTypes:jest.fn(async()=>true)};
  topology.currentCameraContext=jest.fn(async()=>camera);topology.bindCatalogTypes(catalog);
  return {policy,topology,catalog,allowed:new Set(['camera-a'])};
}
describe('V2 current catalog and location authority',()=>{
  it('authorizes an existing custom catalog identity through the actual camera location revision',async()=>{
    const f=fixture();expect(await f.topology.allowsV2(f.policy,f.allowed,false,'admin')).toBe(true);
    expect(f.catalog.allowsCatalogTypes).toHaveBeenCalledWith(f.policy,f.allowed,false,'admin',undefined,false);
    expect(await f.topology.allowsV2({...f.policy,location:{...f.policy.location,revision:'stale'}},f.allowed,false,'admin')).toBe(false);
    expect(await f.topology.allowsV2(f.policy,new Set(['other']),false,'admin')).toBe(false);
    f.catalog.allowsCatalogTypes.mockResolvedValue(false);expect(await f.topology.allowsV2(f.policy,f.allowed,false,'admin')).toBe(false);
  });
  it('keeps configuration eligibility separate from producer execution availability',async()=>{
    const f=fixture();expect(await f.topology.allowsV2(f.policy,f.allowed,true,'admin',undefined,false)).toBe(true);
    expect(f.catalog.allowsCatalogTypes).toHaveBeenLastCalledWith(f.policy,f.allowed,false,'admin',undefined,true);
    expect(await f.topology.allowsV2(f.policy,f.allowed,true,'admin')).toBe(true);
    expect(f.catalog.allowsCatalogTypes).toHaveBeenLastCalledWith(f.policy,f.allowed,true,'admin',undefined,true);
    const authority=new ResponsePolicyConfigAuthority({tenantId:'tenant',actorRef:'admin',allowedCameraIds:f.allowed},f.topology);
    expect(await authority.validatePublicationV2({} as never,'admin',{...f.policy,state:'published'})).toBe(false);
    expect(await authority.authorizePolicyV2({} as never,'other',f.policy)).toBe(false);
  });
  it('refuses an unmounted source kind and conflicting catalog owners',async()=>{
    const f=fixture(),{sourceRevision:unused,...selector}=f.policy.selectors[0];void unused;
    expect(await f.topology.allowsV2({...f.policy,selectors:[{...selector,kind:'external_alert'}]},f.allowed,false,'admin')).toBe(false);
    expect(()=>f.topology.bindCatalogTypes({allowsCatalogTypes:async()=>true})).toThrow('response_policy_catalog_owner_already_bound');
  });
});
