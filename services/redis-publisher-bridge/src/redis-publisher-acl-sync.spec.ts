import {
  RedisPublisherAclSync,
  parseAclFragment,
  type RedisAclClient,
} from './redis-publisher-acl-sync';

class FakeAclRedis implements RedisAclClient {
  public readonly calls: unknown[][] = [];

  async call(...args: unknown[]): Promise<unknown> {
    this.calls.push(args);
    if (args[0] === 'ACL' && args[1] === 'USERS') {
      return ['default', 'redis_old_writer', 'redis_kgf_ai_writer'];
    }
    return 'OK';
  }
}

describe('RedisPublisherAclSync', () => {
  it('parses topology ACL fragments into ACL SETUSER arguments', () => {
    const users = parseAclFragment(
      [
        'user redis_kgf_ai_writer on #aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa ~tenant:kgf-studio:analytics:lnpr +xadd +ping +hello',
        'user redis_puka_ai_writer on #bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb ~tenant:pukalakkatt-builders:img:stream +xadd +ping +hello',
      ].join('\n'),
    );

    expect(users).toEqual([
      [
        'ACL',
        'SETUSER',
        'redis_kgf_ai_writer',
        'on',
        '#aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        '~tenant:kgf-studio:analytics:lnpr',
        '+xadd',
        '+ping',
        '+hello',
      ],
      [
        'ACL',
        'SETUSER',
        'redis_puka_ai_writer',
        'on',
        '#bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        '~tenant:pukalakkatt-builders:img:stream',
        '+xadd',
        '+ping',
        '+hello',
      ],
    ]);
  });

  it('rejects ACL fragments that allow raw shared stream keys or dangerous commands', () => {
    expect(() =>
      parseAclFragment(
        'user redis_bad on #aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa ~analytics:lnpr +xadd +ping +hello',
      ),
    ).toThrow(/raw Redis key pattern/);

    expect(() =>
      parseAclFragment(
        'user redis_bad on #aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa ~tenant:kgf-studio:analytics:lnpr +xadd +get +hello',
      ),
    ).toThrow(/unsupported Redis command/);
  });

  it('applies ACL users through Redis ACL SETUSER', async () => {
    const redis = new FakeAclRedis();
    const sync = new RedisPublisherAclSync(redis);

    await sync.applyFragment(
      'user redis_kgf_ai_writer on #aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa ~tenant:kgf-studio:analytics:lnpr +xadd +ping +hello',
    );

    expect(redis.calls).toEqual([
      [
        'ACL',
        'SETUSER',
        'redis_kgf_ai_writer',
        'on',
        '#aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        '~tenant:kgf-studio:analytics:lnpr',
        '+xadd',
        '+ping',
        '+hello',
      ],
    ]);
  });

  it('disables stale managed Redis publisher users during reconciliation', async () => {
    const redis = new FakeAclRedis();
    const sync = new RedisPublisherAclSync(redis);

    const result = await sync.reconcileFragment(
      'user redis_kgf_ai_writer on #aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa ~tenant:kgf-studio:analytics:lnpr +xadd +ping +hello',
    );

    expect(result).toEqual({ appliedUsers: 1, disabledUsers: 1 });
    expect(redis.calls).toContainEqual(['ACL', 'USERS']);
    expect(redis.calls).toContainEqual([
      'ACL',
      'SETUSER',
      'redis_old_writer',
      'off',
      'resetkeys',
      '-@all',
    ]);
    expect(redis.calls).toContainEqual([
      'ACL',
      'SETUSER',
      'redis_kgf_ai_writer',
      'on',
      '#aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      '~tenant:kgf-studio:analytics:lnpr',
      '+xadd',
      '+ping',
      '+hello',
    ]);
  });

  it('disables every managed user when the authoritative ACL fragment is empty', async () => {
    const redis = new FakeAclRedis();
    const sync = new RedisPublisherAclSync(redis);

    const result = await sync.reconcileFragment('');

    expect(result).toEqual({ appliedUsers: 0, disabledUsers: 2 });
    expect(redis.calls).toEqual([
      ['ACL', 'USERS'],
      ['ACL', 'SETUSER', 'redis_old_writer', 'off', 'resetkeys', '-@all'],
      ['ACL', 'SETUSER', 'redis_kgf_ai_writer', 'off', 'resetkeys', '-@all'],
    ]);
  });
});
