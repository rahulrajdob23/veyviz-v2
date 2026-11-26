import { ResponsePolicyOwner } from './response-policy.owner';
import { MongoResponsePolicyCatalog } from './response-policy.store';
import { ResponsePolicyTopologyScope } from './response-policy.topology-scope';
import type { ResponsePolicySourceOwner } from './response-policy-source.owner';
import type { ResponsePolicyRuntimeAdmission } from './response-policy-runtime-admission';
import type { PolicyTransaction } from './response-policy.contract';
import { fixture, policy, T0 } from './response-policy.test-fixtures';
import { namedLocationFixture } from './response-policy-named-location.test-fixtures';
import { ruleEpisodeHash } from '../dto/rule-episode.dto';
import type {ResponsePolicyV2} from '@veyviz/contracts/dist/response-policy-v2';

describe('response policy owner boundary', () => {
  const previous = process.env.INTERNAL_SERVICE_TOKEN;
  const previousFile = process.env.INTERNAL_SERVICE_TOKEN_FILE;
  beforeEach(() => { delete process.env.INTERNAL_SERVICE_TOKEN_FILE; process.env.INTERNAL_SERVICE_TOKEN = 'owner-test-token'; });
  afterAll(() => {
    if (previous === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = previous;
    if (previousFile === undefined) delete process.env.INTERNAL_SERVICE_TOKEN_FILE; else process.env.INTERNAL_SERVICE_TOKEN_FILE = previousFile;
  });

  function setup() {
    const f = fixture();
    const catalog = { listCandidates: jest.fn(async () => ['east-policy']) } as unknown as MongoResponsePolicyCatalog;
    const topology = { allows: jest.fn(async () => true) } as unknown as ResponsePolicyTopologyScope;
    const owner = new ResponsePolicyOwner(f.store, catalog, topology);
    const read = { internalToken: 'owner-test-token', tenantId: 'tenant', actorId: 'operator', actorType: 'user',
      permissionId: 'alerts.response_policies.read', allowedCameraIds: ['camera-a'] };
    const write = { ...read, permissionId: 'alerts.response_policies.configure' };
    return { ...f, owner, read, write, catalog, topology };
  }

  it('rejects missing service authentication, non-human actors and incorrect permission before policy access', async () => {
    const f = setup();
    await expect(f.owner.read({ ...f.read, internalToken: 'wrong', policyId: 'east-policy' })).rejects.toThrow();
    await expect(f.owner.read({ ...f.read, actorType: 'device', policyId: 'east-policy' })).rejects.toThrow('response_policy_denied');
    await expect(f.owner.read({ ...f.write, policyId: 'east-policy' })).rejects.toThrow('response_policy_denied');
    expect(f.topology.allows).not.toHaveBeenCalled();
  });

  it('limits catalog reads to the current verified camera scope', async () => {
    const f = setup();
    const catalog = jest.fn().mockResolvedValue({ camera: { registryId: 'camera-a', name: 'Entrance', siteId: 'site' }, drawings: [] });
    f.topology.catalog = catalog;
    await expect(f.owner.catalog({ ...f.read, registryId: 'camera-a' })).resolves.toMatchObject({ runtimeAvailable: false });
    expect(catalog).toHaveBeenCalledWith('tenant', 'camera-a');
    await expect(f.owner.catalog({ ...f.read, allowedCameraIds: [], registryId: 'camera-a' })).rejects.toThrow('response_policy_denied');
    await expect(f.owner.catalog({ ...f.read, internalToken: 'wrong', registryId: 'camera-a' })).rejects.toThrow();
    expect(catalog).toHaveBeenCalledTimes(1);
  });

  it('joins the existing scoped type catalog without granting producer capability', async () => {
    const f=setup(), type={kind:'alert_type',sourceId:'customer-a',sourceRevision:'a'.repeat(64),name:'Customer A',
      domainClass:'operational',siteId:'site',registryIds:['camera-a'],enabled:true,providerAvailable:false,unavailableReason:'generic_event_receiver_unavailable'};
    f.topology.catalog=jest.fn().mockResolvedValue({camera:{registryId:'camera-a',name:'Entrance',siteId:'site'},drawings:[]});
    const sources={choices:jest.fn().mockResolvedValue({data:[]}),catalogTypeChoices:jest.fn().mockResolvedValue({data:[type]})};
    const owner=new ResponsePolicyOwner(f.store,f.catalog,f.topology,undefined,sources as unknown as ResponsePolicySourceOwner);
    await expect(owner.catalog({...f.read,registryId:'camera-a'})).resolves.toMatchObject({data:{catalogAlertTypes:[type],catalogAlertTypesAvailable:true}});
    expect(sources.catalogTypeChoices).toHaveBeenCalledWith(expect.objectContaining({tenantId:'tenant',body:{registryId:'camera-a'}}));
    await expect(owner.catalog({...f.read,registryId:'foreign'})).rejects.toThrow('response_policy_denied');
    expect(sources.catalogTypeChoices).toHaveBeenCalledTimes(1);
  });

  it('pages policy-authorized cameras without a registry grant and binds the cursor to the current actor and scope', async () => {
    const f = setup();
    const choices = jest.fn(async (_tenant: string, ids: string[]) => ids.map(registryId => ({ registryId, name: `Name ${registryId}`, siteId: 'site' })));
    f.topology.cameraChoices = choices;
    const ids = Array.from({ length: 12 }, (_, index) => `camera-${String(index).padStart(2, '0')}`);
    const request = { ...f.read, allowedCameraIds: ids };
    const first = await f.owner.cameras(request);
    expect(first).toMatchObject({ runtimeAvailable: false, data: { items: ids.slice(0, 10).map(registryId => ({ registryId })) } });
    expect(first.data.nextCursor).toEqual(expect.any(String));
    const second = await f.owner.cameras({ ...request, cursor: first.data.nextCursor! });
    expect(second.data).toEqual({ items: ids.slice(10).map(registryId => ({ registryId, name: `Name ${registryId}`, siteId: 'site' })), nextCursor: null });
    expect(choices).toHaveBeenNthCalledWith(1, 'tenant', ids.slice(0, 10));
    expect(choices).toHaveBeenNthCalledWith(2, 'tenant', ids.slice(10));
    await expect(f.owner.cameras({ ...request, actorId: 'other', cursor: first.data.nextCursor! })).rejects.toThrow('response_policy_denied');
    await expect(f.owner.cameras({ ...request, tenantId: 'other', cursor: first.data.nextCursor! })).rejects.toThrow('response_policy_denied');
    await expect(f.owner.cameras({ ...request, allowedCameraIds: ids.slice(1), cursor: first.data.nextCursor! })).rejects.toThrow('response_policy_denied');
    const bad = first.data.nextCursor!.slice(0, -1) + (first.data.nextCursor!.endsWith('A') ? 'B' : 'A');
    await expect(f.owner.cameras({ ...request, cursor: bad })).rejects.toThrow('response_policy_denied');
    await expect(f.owner.cameras({ ...request, limit: 11 })).rejects.toThrow('response_policy_denied');
    await expect(f.owner.cameras({ ...request, internalToken: 'wrong' })).rejects.toThrow();
    expect(choices).toHaveBeenCalledTimes(2);
    await expect(f.owner.cameras({ ...request, allowedCameraIds: [] })).resolves.toEqual({ data: { items: [], nextCursor: null }, runtimeAvailable: false });
    expect(choices).toHaveBeenCalledTimes(2);
  });

  it('binds the camera cursor and revalidated owner choices to the selected site', async () => {
    const f = setup();
    f.topology.cameraIdsForSite = jest.fn().mockResolvedValue(['target-b', 'target-a']);
    f.topology.cameraChoices = jest.fn(async (_tenant: string, ids: string[]) =>
      ids.map(registryId => ({registryId, name: registryId, siteId: 'site-a'})));
    const request = {...f.read, siteId: 'site-a', limit: 1, allowedCameraIds: ['other', 'target-a', 'target-b']};
    const first = await f.owner.cameras(request);
    expect(first.data.items).toEqual([{registryId: 'target-a', name: 'target-a', siteId: 'site-a'}]);
    expect(f.topology.cameraIdsForSite).toHaveBeenCalledWith('tenant', 'site-a', new Set(request.allowedCameraIds));
    expect(first.data.nextCursor).toEqual(expect.any(String));
    const cursor = first.data.nextCursor!;
    await expect(f.owner.cameras({...request, cursor, siteId: 'site-b'})).rejects.toThrow('response_policy_denied');
    await expect(f.owner.cameras({...request, cursor})).resolves.toMatchObject({data:{items:[{registryId:'target-b'}]}});
    jest.mocked(f.topology.cameraChoices).mockResolvedValueOnce([{registryId:'target-a',name:'Moved',siteId:'site-b'}]);
    await expect(f.owner.cameras(request)).rejects.toThrow('response_policy_unavailable');
  });

  it('reauthorizes the stored revision for read, update and preview without changing preview state', async () => {
    const f = setup(), first = { ...policy(), state: 'draft' as const };
    await f.owner.save({ ...f.write, policy: first, expectedRevision: 0, commandId: 'create' });
    expect(await f.owner.read({ ...f.read, policyId: first.policyId })).toMatchObject({ data: { revision: 1 }, runtimeAvailable: false });
    const before = structuredClone([...f.store.rows]);
    const result = await f.owner.preview({ ...f.read, policy: first, facts: [], now: T0 });
    expect(result).toMatchObject({ data: { externalEffects: 0 }, runtimeAvailable: false });
    expect([...f.store.rows]).toEqual(before);
    jest.mocked(f.topology.allows).mockImplementation(async candidate => candidate.revision !== 1);
    await expect(f.owner.read({ ...f.read, policyId: first.policyId })).rejects.toThrow('response_policy_denied');
    await expect(f.owner.save({ ...f.write, policy: { ...first, revision: 2 }, expectedRevision: 1, commandId: 'replace' })).rejects.toThrow('response_policy_denied');
    await expect(f.owner.preview({ ...f.read, policy: { ...first, revision: 2 }, facts: [], now: T0 })).rejects.toThrow('response_policy_denied');
    expect([...f.store.rows]).toEqual(before);
  });

  it('filters through the trusted catalog and refuses cross-tenant policy payloads', async () => {
    const f = setup();
    const { payloadHash: _hash, revisionId: _revision, ...fixtureLocation } = namedLocationFixture().location;
    const body = { ...fixtureLocation, members: fixtureLocation.members.filter(member => member.registryId === 'camera-a') };
    const payloadHash = ruleEpisodeHash(body);
    const location = { ...body, payloadHash, revisionId: `policy-location-revision:${payloadHash}` };
    const first = { ...policy(), state: 'draft' as const,
      location: { ...policy().location, revision: location.revisionId } };
    await f.owner.save({ ...f.write, policy: first, expectedRevision: 0, commandId: 'create' });
    await expect(f.owner.save({ ...f.write, policy: first, expectedRevision: 0, commandId: 'create' }))
      .resolves.toMatchObject({ data: { revision: 1 }, runtimeAvailable: false });
    expect((await f.owner.list(f.read)).data.policies).toHaveLength(1);
    expect(f.catalog.listCandidates).toHaveBeenCalledWith('tenant');
    await expect(f.owner.save({ ...f.write, policy: { ...first, tenantId: 'other' }, expectedRevision: 0, commandId: 'cross' })).rejects.toThrow('response_policy_denied');
    jest.mocked(f.topology.allows).mockResolvedValue(false);
    await expect(f.owner.list(f.read)).resolves.toEqual({ data: { policies: [], nextCursor: '' }, runtimeAvailable: false,supportedPolicySchemas:['responsePolicyV1','responsePolicyV2'] });
    jest.mocked(f.topology.allows).mockResolvedValue(true);
    const published = { ...first, revision: 2, state: 'published' as const };
    const publish = { ...f.write, policy: published, expectedRevision: 1, commandId: 'publish' };
    const before = structuredClone([...f.store.rows]);
    await expect(f.owner.save(publish)).rejects.toThrow('response_policy_unavailable');
    expect([...f.store.rows]).toEqual(before);
    const runtime = { current: jest.fn(async () => true) } as unknown as ResponsePolicyRuntimeAdmission;
    f.topology.namedLocationSnapshot = jest.fn().mockResolvedValue(location);
    const noSessionOwner = new ResponsePolicyOwner(f.store, f.catalog, f.topology, runtime);
    await expect(noSessionOwner.save(publish)).rejects.toThrow('response_policy_unavailable');
    expect(f.topology.namedLocationSnapshot).not.toHaveBeenCalled();
    expect([...f.store.rows]).toEqual(before);
    const inTransaction = jest.fn(() => true);
    const transactionStore = Object.create(f.store) as typeof f.store;
    transactionStore.transaction = async <T>(tenantId: string, policyId: string, work: (tx: PolicyTransaction) => Promise<T>) =>
      f.store.transaction(tenantId, policyId, tx => work({ ...tx,
        session: { inTransaction } as unknown as NonNullable<PolicyTransaction['session']> }));
    const admittedOwner = new ResponsePolicyOwner(transactionStore, f.catalog, f.topology, runtime);
    jest.mocked(f.topology.namedLocationSnapshot).mockResolvedValueOnce(null);
    await expect(admittedOwner.save(publish)).rejects.toThrow('response_policy_unavailable');
    expect([...f.store.rows]).toEqual(before);
    await expect(admittedOwner.save(publish))
      .resolves.toMatchObject({ data: { revision: 2 }, runtimeAvailable: true });
    expect(inTransaction).toHaveBeenCalled();
    expect(f.topology.allows).toHaveBeenCalledWith(published, new Set(['camera-a']), true, 'operator');
    expect(runtime.current).toHaveBeenCalledWith('tenant', published,
      expect.objectContaining({ session: expect.objectContaining({ inTransaction: expect.any(Function) }) }), new Set(['camera-a']));
    expect(f.topology.namedLocationSnapshot).toHaveBeenCalledWith(published, 'operator', new Set(['camera-a']));
    expect(f.store.values('i3.location-membership')[0]).toMatchObject({ policyRevision: 2, location });
    expect(f.store.values('head')[0]).toMatchObject({ revision: 2, publishedRevision: 2, enabled: true });
    expect(f.store.values('actionable')).toEqual([]);
    await expect(f.owner.withdraw({ ...f.write, policyId: first.policyId, expectedRevision: 2 }))
      .resolves.toMatchObject({ data: { revision: 2, enabled: false }, runtimeAvailable: false });
  });

  it('round-trips a V2 draft and zero-effect preview without advertising execution or reinterpreting a legacy policy',async()=>{
    const f=setup();f.topology.allowsV2=jest.fn(async()=>true);
    const {windowMs:unused,...base}=policy();void unused;
    const draft:ResponsePolicyV2={...base,policyId:'custom-policy',schemaVersion:'responsePolicyV2',state:'draft',clear:'manual',
      selectors:[{id:'custom',kind:'alert_type',sourceId:'custom-a',sourceRevision:'a'.repeat(64),domainClass:'operational',registryIds:['camera-a']}],
      stages:[{id:'stage',severity:'medium',requires:[],condition:{kind:'expression',version:2,root:{kind:'occurrence',selectorId:'custom'}},routeRefs:[]}]};
    await expect(f.owner.save({...f.write,policy:draft,expectedRevision:0,commandId:'new-custom'})).resolves.toMatchObject({data:{revision:1},runtimeAvailable:false,supportedPolicySchemas:['responsePolicyV1','responsePolicyV2']});
    await expect(f.owner.read({...f.read,policyId:draft.policyId})).resolves.toMatchObject({data:draft,runtimeAvailable:false});
    const before=structuredClone([...f.store.rows]);
    await expect(f.owner.preview({...f.read,policy:draft,facts:[],now:T0})).resolves.toMatchObject({data:{decisions:[],externalEffects:0,hypothetical:true},runtimeAvailable:false});
    await expect(f.owner.save({...f.write,policy:{...draft,revision:2,state:'published'},expectedRevision:1,commandId:'publish-custom'})).rejects.toThrow('response_policy_unavailable');
    expect([...f.store.rows]).toEqual(before);expect(f.store.values('actionable')).toEqual([]);
    jest.mocked(f.topology.allowsV2).mockResolvedValue(false);
    await expect(f.owner.read({...f.read,policyId:draft.policyId})).rejects.toThrow('response_policy_denied');
  });

  it('rechecks current Topology scope for reads, previews and both sides of a change', async () => {
    const f = setup(), first = { ...policy(), state: 'draft' as const };
    await f.owner.save({ ...f.write, policy: first, expectedRevision: 0, commandId: 'create' });
    jest.mocked(f.topology.allows).mockImplementation(async candidate => candidate.revision !== 1);
    await expect(f.owner.read({ ...f.read, policyId: first.policyId })).rejects.toThrow('response_policy_denied');
    await expect(f.owner.list(f.read)).resolves.toEqual({ data: { policies: [], nextCursor: '' }, runtimeAvailable: false,supportedPolicySchemas:['responsePolicyV1','responsePolicyV2'] });
    await expect(f.owner.save({ ...f.write, policy: { ...first, revision: 2 }, expectedRevision: 1, commandId: 'replace' })).rejects.toThrow('response_policy_denied');
    await expect(f.owner.preview({ ...f.read, policy: { ...first, revision: 2 }, facts: [], now: T0 })).rejects.toThrow('response_policy_denied');
  });
  it('enrolls a supported published camera only during authorized SAVE, never during GET',async()=>{
    const f=setup(),{windowMs:unused,...base}=policy();void unused;
    const published:ResponsePolicyV2={...base,policyId:'generic-published',schemaVersion:'responsePolicyV2',state:'published',clear:'manual',
      location:{kind:'camera',id:'camera-a',siteId:'site',revision:'camera-scope:fixture'},
      selectors:[{id:'custom',kind:'alert_type',sourceId:'custom-a',sourceRevision:'a'.repeat(64),domainClass:'operational',registryIds:['camera-a']}],
      stages:[{id:'stage',severity:'medium',requires:[],condition:{kind:'expression',version:2,root:{kind:'occurrence',selectorId:'custom'}},routeRefs:[]}]};
    f.topology.allowsV2=jest.fn(async()=>true);f.topology.allowsGenericPointV2=jest.fn(async()=>true);
    f.topology.enrollGenericCamera=jest.fn(async()=>({} as never));
    const runtime={current:jest.fn(async()=>false),currentV2:jest.fn(async()=>true)} as unknown as ResponsePolicyRuntimeAdmission;
    const owner=new ResponsePolicyOwner(f.store,f.catalog,f.topology,runtime);
    await owner.cameras({...f.read,allowedCameraIds:[]});expect(f.topology.enrollGenericCamera).not.toHaveBeenCalled();
    await expect(owner.save({...f.write,policy:published,expectedRevision:0,commandId:'generic-save'})).resolves.toMatchObject({data:{revision:1,hash:expect.stringMatching(/^[a-f0-9]{64}$/)}});
    expect(f.topology.enrollGenericCamera).toHaveBeenCalledWith('tenant','camera-a','operator',new Set(['camera-a']));
    await expect(owner.read({...f.read,policyId:'generic-published'})).resolves.toMatchObject({data:published});
    expect(f.store.values('i3.generic-event-admission')).toEqual([]);
    await expect(owner.save({...f.write,actorType:'device',policy:published,expectedRevision:0,commandId:'denied'})).rejects.toThrow();
    expect(f.topology.enrollGenericCamera).toHaveBeenCalledTimes(1);
  });

});
