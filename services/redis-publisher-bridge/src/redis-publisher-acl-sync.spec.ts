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
        'reset',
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
        'reset',
        'on',
        '#bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        '~tenant:pukalakkatt-builders:img:stream',
        '+xadd',
        '+ping',
        '+hello',
      ],
    ]);
  });

  it('resets each managed user in the same ACL SETUSER call that rebuilds it', () => {
    const [command] = parseAclFragment(
      'user redis_kgf_ai_writer on #aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa ~tenant:kgf-studio:publisher:redis_kgf_ai_writer:analytics:lnpr +xadd +ping +hello',
    );

    // One command line, reset first: ACL SETUSER is all-or-nothing, so there is no window
    // where the user exists with neither the old rules nor the new ones.
    expect(command.slice(0, 5)).toEqual(['ACL', 'SETUSER', 'redis_kgf_ai_writer', 'reset', 'on']);
    expect(command.filter((argument) => argument === 'reset')).toHaveLength(1);
  });

  it('drops a stale v1 grant when a publisher cuts over to v2, so a shared v1 key cannot be forged', async () => {
    const redis = new FakeAclRedis();
    const sync = new RedisPublisherAclSync(redis);

    // Publisher A cut over to v2; B is still v1 on the shared `tenant:kgf-studio:img:stream`
    // key. If A's old v1 grant survived, A could write that key claiming to be B and the
    // bridge's v1 branch would believe the claim.
    await sync.applyFragment(
      [
        'user redis_a_writer on #aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa ~tenant:kgf-studio:publisher:redis_a_writer:img:stream +xadd +ping +hello',
        'user redis_b_writer on #bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb ~tenant:kgf-studio:img:stream +xadd +ping +hello',
      ].join('\n'),
    );

    const aCall = redis.calls.find((call) => call[2] === 'redis_a_writer') as string[];
    expect(aCall).toContain('reset');
    expect(aCall.indexOf('reset')).toBe(3);
    expect(aCall).not.toContain('~tenant:kgf-studio:img:stream');
  });

  it('refuses an ACL line that grants one user another publisher key prefix', () => {
    expect(() =>
      parseAclFragment(
        'user redis_a on #aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa ~tenant:demo:publisher:redis_b:img:stream +xadd +ping +hello',
      ),
    ).toThrow(/must not be granted publisher-scoped key/);
  });

  it('accepts publisher-scoped v2 key patterns and still refuses foreign-looking prefixes', () => {
    const users = parseAclFragment(
      'user redis_kgf_ai_writer on #aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa ~tenant:kgf-studio:publisher:redis_kgf_ai_writer:analytics:lnpr +xadd +ping +hello',
    );

    expect(users[0]).toContain('~tenant:kgf-studio:publisher:redis_kgf_ai_writer:analytics:lnpr');

    expect(() =>
      parseAclFragment(
        'user redis_kgf_ai_writer on #aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa ~tenant:kgf-studio:publisher:*:analytics:lnpr +xadd +ping +hello',
      ),
    ).toThrow(/unsupported Redis key pattern/);
  });

  it('reconciles a measurement grant only for its exact publisher-owned stream', async () => {
    const redis = new FakeAclRedis();
    const sync = new RedisPublisherAclSync(redis);
    const user = 'redis_counting_writer';
    const passwordHash = '#' + 'a'.repeat(64);
    const stream = '~tenant:demo:publisher:redis_counting_writer:analytics:measurements:v2';
    await sync.reconcileFragment('user ' + user + ' on ' + passwordHash + ' ' + stream + ' +xadd +ping');

    expect(redis.calls).toContainEqual(['ACL', 'SETUSER', user, 'reset', 'on', passwordHash, stream, '+xadd', '+ping']);
    for (const widened of [
      '~analytics:measurements:v2',
      '~tenant:demo:analytics:measurements:v2',
      '~tenant:demo:publisher:*:analytics:measurements:v2',
      '~tenant:demo:publisher:redis_other_writer:analytics:measurements:v2',
      '~tenant:demo:publisher:redis_counting_writer:analytics:measurements:*',
    ]) {
      expect(() => parseAclFragment('user ' + user + ' on ' + passwordHash + ' ' + widened + ' +xadd')).toThrow();
    }
  });

  it('accepts the longest username the lifecycle can mint and refuses one character more', () => {
    const hash = `#${'a'.repeat(64)}`;
    // 102 characters is the lifecycle's ceiling (`MAX_REDIS_USERNAME_LENGTH`). One over, and
    // parsing throws before any user is applied — which is why the minted name is bounded.
    const longest = `redis_${'a'.repeat(89)}_writer`;
    expect(longest).toHaveLength(102);

    expect(
      parseAclFragment(`user ${longest} on ${hash} ~tenant:demo:img:stream +xadd`)[0],
    ).toContain(longest);

    expect(() =>
      parseAclFragment(
        `user redis_${'a'.repeat(90)}_writer on ${hash} ~tenant:demo:img:stream +xadd`,
      ),
    ).toThrow(/invalid Redis ACL username/);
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
        'reset',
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
    expect(redis.calls).toContainEqual(['ACL', 'SETUSER', 'redis_old_writer', 'reset', 'off']);
    expect(redis.calls).toContainEqual([
      'ACL',
      'SETUSER',
      'redis_kgf_ai_writer',
      'reset',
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
      ['ACL', 'SETUSER', 'redis_old_writer', 'reset', 'off'],
      ['ACL', 'SETUSER', 'redis_kgf_ai_writer', 'reset', 'off'],
    ]);
  });
});
