import { ResponsePolicyOwner, type PolicyCatalog, type PolicyRequestAuthority } from './response-policy.owner';
import { fixture, policy, T0 } from './response-policy.test-fixtures';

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
    const requestAuthority: PolicyRequestAuthority = { resolveActor: jest.fn(async ({ assertion }) => assertion === 'signed-human' ? 'operator' : null) };
    const catalog: PolicyCatalog = { listAuthorized: jest.fn(async () => ({ policyIds: ['east-policy'], nextCursor: '' })) };
    const owner = new ResponsePolicyOwner(f.service, requestAuthority, catalog);
    const context = { internalToken: 'owner-test-token', tenantId: 'tenant', assertion: 'signed-human' };
    return { ...f, owner, context, requestAuthority, catalog };
  }

  it('rejects missing service authentication or a forged actor assertion before policy access', async () => {
    const f = setup();
    await expect(f.owner.read({ ...f.context, internalToken: 'wrong', policyId: 'east-policy' })).rejects.toThrow();
    await expect(f.owner.read({ ...f.context, assertion: 'forged', policyId: 'east-policy' })).rejects.toThrow('response_policy_denied');
    expect(f.authority.authorizePolicy).not.toHaveBeenCalled();
  });

  it('reauthorizes the stored revision for read, update and preview without changing preview state', async () => {
    const f = setup(), first = policy();
    await f.owner.save({ ...f.context, policy: first, expectedRevision: 0, commandId: 'create' });
    expect((await f.owner.read({ ...f.context, policyId: first.policyId })).revision).toBe(1);
    const before = structuredClone([...f.store.rows]);
    const result = await f.owner.preview({ ...f.context, policy: first, facts: [], now: T0 });
    expect(result.externalEffects).toBe(0);
    expect([...f.store.rows]).toEqual(before);
    jest.mocked(f.authority.authorizePolicy).mockImplementation(async (_tx, _actor, candidate) => candidate.revision !== 1);
    await expect(f.owner.read({ ...f.context, policyId: first.policyId })).rejects.toThrow('response_policy_denied');
    await expect(f.owner.save({ ...f.context, policy: { ...first, revision: 2 }, expectedRevision: 1, commandId: 'replace' })).rejects.toThrow('response_policy_denied');
    await expect(f.owner.preview({ ...f.context, policy: { ...first, revision: 2 }, facts: [], now: T0 })).rejects.toThrow('response_policy_denied');
    expect([...f.store.rows]).toEqual(before);
  });

  it('filters through the trusted catalog and refuses cross-tenant policy payloads', async () => {
    const f = setup();
    await f.owner.save({ ...f.context, policy: policy(), expectedRevision: 0, commandId: 'create' });
    expect((await f.owner.list(f.context)).policies).toHaveLength(1);
    expect(f.catalog.listAuthorized).toHaveBeenCalledWith({ tenantId: 'tenant', actorRef: 'operator', cursor: '', limit: 50 });
    await expect(f.owner.save({ ...f.context, policy: { ...policy(), tenantId: 'other' }, expectedRevision: 0, commandId: 'cross' })).rejects.toThrow('response_policy_denied');
    jest.mocked(f.authority.authorizePolicy).mockResolvedValue(false);
    await expect(f.owner.list(f.context)).rejects.toThrow('response_policy_denied');
  });
});
