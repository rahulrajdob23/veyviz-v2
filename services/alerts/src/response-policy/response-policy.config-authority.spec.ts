import { ResponsePolicyConfigAuthority } from './response-policy.config-authority';
import { ResponsePolicyTopologyScope } from './response-policy.topology-scope';
import { policy } from './response-policy.test-fixtures';

describe('request-bound configuration authority', () => {
  it('binds tenant and actor, and leaves fact acceptance closed', async () => {
    const topology = { allows: jest.fn(async () => true) } as unknown as ResponsePolicyTopologyScope;
    const authority = new ResponsePolicyConfigAuthority({ tenantId: 'tenant', actorRef: 'operator', allowedCameraIds: new Set(['camera-a']) }, topology);
    const tx = {} as never;
    await expect(authority.authorizePolicy(tx, 'operator', policy())).resolves.toBe(true);
    await expect(authority.authorizePolicy(tx, 'other', policy())).resolves.toBe(false);
    await expect(authority.authorizePolicy(tx, 'operator', { ...policy(), tenantId: 'other' })).resolves.toBe(false);
    await expect(authority.verifyMilestone()).resolves.toBeNull();
    await expect(authority.verifyExternal()).resolves.toBeNull();
    await expect(authority.assertCurrent()).resolves.toBe(false);
  });
});
