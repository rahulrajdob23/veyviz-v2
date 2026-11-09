import { ResponsePolicyConfigAuthority } from './response-policy.config-authority';
import { ResponsePolicyTopologyScope } from './response-policy.topology-scope';
import { policy } from './response-policy.test-fixtures';
import {policyHash} from './response-policy.contract';

describe('request-bound configuration authority', () => {
  it('requires the real configurator and staff authority for changed follow-up', async () => {
    const topology = { allows: jest.fn(async () => true) } as unknown as ResponsePolicyTopologyScope;
    const staff = { validateConfigurator: jest.fn(async () => true), validate: jest.fn(async () => true) };
    const authority = new ResponsePolicyConfigAuthority({ tenantId: 'tenant', actorRef: 'operator', allowedCameraIds: new Set(['camera-a']) }, topology, undefined, staff as never);
    expect(await authority.validateFollowUpChange({} as never, 'operator', policy())).toBe(true);
    staff.validateConfigurator.mockResolvedValueOnce(false);
    expect(await authority.validateFollowUpChange({} as never, 'operator', policy())).toBe(false);
    expect(await authority.validateFollowUpChange({} as never, 'other', policy())).toBe(false);
  });
  it('binds tenant and actor, and leaves fact acceptance closed', async () => {
    const topology = { allows: jest.fn(async () => true) } as unknown as ResponsePolicyTopologyScope;
    const authority = new ResponsePolicyConfigAuthority({ tenantId: 'tenant', actorRef: 'operator', allowedCameraIds: new Set(['camera-a']) }, topology);
    const tx = {} as never;
    await expect(authority.authorizePolicy(tx, 'operator', policy())).resolves.toBe(true);
    expect(topology.allows).toHaveBeenCalledWith(policy(),new Set(['camera-a']),false,'operator');
    await expect(authority.authorizePolicy(tx, 'other', policy())).resolves.toBe(false);
    await expect(authority.authorizePolicy(tx, 'operator', { ...policy(), tenantId: 'other' })).resolves.toBe(false);
    await expect(authority.verifyMilestone()).resolves.toBeNull();
    await expect(authority.verifyExternal()).resolves.toBeNull();
    await expect(authority.assertCurrent()).resolves.toBe(false);
  });
  it('pins the complete owner snapshot and final published policy hash in the actual policy session',async()=>{
    const location={locationId:'owned-location',members:[{registryId:'camera-a'},{registryId:'camera-b'}]};
    const topology={allows:jest.fn(async()=>true),namedLocationSnapshot:jest.fn(async()=>location)} as unknown as ResponsePolicyTopologyScope;
    const runtime={current:jest.fn(async()=>true)};
    const authority=new ResponsePolicyConfigAuthority({tenantId:'tenant',actorRef:'operator',allowedCameraIds:new Set(['camera-a','camera-b'])},topology,runtime as never);
    const selected={...policy(),location:{kind:'named_location' as const,id:'owned-location',siteId:'site',revision:'owner-revision'}},append=jest.fn(async()=>undefined);
    const tx={session:{inTransaction:()=>true},append} as never;
    expect(await authority.validatePublication(tx,'operator',selected)).toBe(true);
    expect(topology.allows).toHaveBeenCalledWith(selected,new Set(['camera-a','camera-b']),true,'operator');
    expect(topology.namedLocationSnapshot).toHaveBeenCalledWith(selected,'operator',new Set(['camera-a','camera-b']));
    expect(append).toHaveBeenCalledWith('i3.location-membership',String(selected.revision),{version:1,tenantId:'tenant',policyId:selected.policyId,policyRevision:selected.revision,policyHash:policyHash(selected),location});
    expect(runtime.current).toHaveBeenCalledWith('tenant',selected,tx,new Set(['camera-a','camera-b']));
    runtime.current.mockResolvedValueOnce(false);expect(await authority.validatePublication(tx,'operator',selected)).toBe(false);
    expect(await authority.validatePublication({append} as never,'operator',selected)).toBe(false);
    jest.mocked(topology.namedLocationSnapshot).mockResolvedValueOnce(null);expect(await authority.validatePublication(tx,'operator',selected)).toBe(false);
    expect(append).toHaveBeenCalledTimes(1);
  });
  it('publishes a generic point only when both current scope and mounted runtime admit it',async()=>{
    const {windowMs:unused,...base}=policy();void unused;
    const selected={...base,schemaVersion:'responsePolicyV2' as const,location:{kind:'camera' as const,id:'camera-a',siteId:'site',revision:'camera-scope:revision'},
      selectors:[{id:'a',kind:'alert_type' as const,sourceId:'custom',sourceRevision:'a'.repeat(64),domainClass:'operational' as const,registryIds:['camera-a']}],
      stages:[{id:'medium',severity:'medium' as const,requires:[],routeRefs:[],condition:{kind:'expression' as const,version:2 as const,root:{kind:'occurrence' as const,selectorId:'a'}}}],clear:'manual' as const};
    const topology={allowsGenericPointV2:jest.fn(async()=>true)} as unknown as ResponsePolicyTopologyScope,runtime={currentV2:jest.fn(async()=>true)};
    const authority=new ResponsePolicyConfigAuthority({tenantId:'tenant',actorRef:'operator',allowedCameraIds:new Set(['camera-a'])},topology,runtime as never),tx={} as never;
    expect(await authority.validatePublicationV2(tx,'operator',selected)).toBe(true);
    runtime.currentV2.mockResolvedValueOnce(false);expect(await authority.validatePublicationV2(tx,'operator',selected)).toBe(false);
    jest.mocked(topology.allowsGenericPointV2).mockResolvedValueOnce(false);expect(await authority.validatePublicationV2(tx,'operator',selected)).toBe(false);
    expect(await authority.validatePublicationV2(tx,'foreign',selected)).toBe(false);
  });
});
