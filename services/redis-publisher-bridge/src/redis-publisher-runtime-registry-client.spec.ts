import { of } from 'rxjs';
import { RedisPublisherRuntimeRegistryClient } from './redis-publisher-runtime-registry-client';

describe('RedisPublisherRuntimeRegistryClient', () => {
  it('loads and validates the runtime registry from topology', async () => {
    const send = jest.fn().mockReturnValue(
      of({
        data: {
          revision: 'c'.repeat(64),
          aclFragment:
            'user redis_kgf_ai_writer on #aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa ~tenant:kgf-studio:analytics:lnpr +xadd +ping +hello\n',
          publishers: [
            {
              publisherId: 'kgf-ai',
              tenantId: 'kgf-studio',
              username: 'redis_kgf_ai_writer',
              status: 'active',
              allowedStreams: ['analytics:lnpr'],
            },
          ],
        },
      }),
    );

    const registry = await new RedisPublisherRuntimeRegistryClient({
      client: { send },
      internalToken: 'internal-token',
    }).loadRegistry();

    expect(send).toHaveBeenCalledWith(
      { cmd: 'redis-publisher-access.runtime-registry' },
      { internalToken: 'internal-token' },
    );
    expect(registry.streams).toEqual(['tenant:kgf-studio:analytics:lnpr']);
    expect(registry.publishers).toHaveLength(1);
    expect(registry.aclFragment).toContain('redis_kgf_ai_writer');
    expect(registry.revision).toBe('c'.repeat(64));
  });

  it('preserves an empty authoritative ACL fragment for final-user reconciliation', async () => {
    const send = jest.fn().mockReturnValue(
      of({
        data: {
          revision: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
          aclFragment: '',
          publishers: [],
        },
      }),
    );

    const registry = await new RedisPublisherRuntimeRegistryClient({
      client: { send },
      internalToken: 'internal-token',
    }).loadRegistry();

    expect(registry).toEqual({
      publishers: [],
      streams: [],
      aclFragment: '',
      revision: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    });
  });

  it('rejects unsafe registry responses before ACL or stream use', async () => {
    const send = jest.fn().mockReturnValue(
      of({
        data: {
          aclFragment: '',
          publishers: [
            {
              publisherId: 'bad',
              tenantId: 'kgf-studio',
              username: 'redis_bad',
              status: 'active',
              allowedStreams: ['analytics:lnpr', 'analytics:raw-danger'],
            },
          ],
        },
      }),
    );

    await expect(
      new RedisPublisherRuntimeRegistryClient({
        client: { send },
        internalToken: 'internal-token',
      }).loadRegistry(),
    ).rejects.toThrow(/unsupported stream/);
  });
});
