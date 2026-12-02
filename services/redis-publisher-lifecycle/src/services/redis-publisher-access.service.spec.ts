import { BadRequestException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import Redis from 'ioredis';
import { RedisPublisherAccessService } from './redis-publisher-access.service';

jest.mock('ioredis', () => jest.fn());

const execResult = <T>(value: T) => ({
  exec: jest.fn().mockResolvedValue(value),
});

const leanExecResult = <T>(value: T) => ({
  lean: jest.fn().mockReturnValue(execResult(value)),
});

const sortLeanExecResult = <T>(value: T) => ({
  sort: jest.fn().mockReturnValue(leanExecResult(value)),
});

describe('RedisPublisherAccessService', () => {
  const audit = {
    record: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    (Redis as unknown as jest.Mock).mockReset();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('expiry renewal', () => {
    const now = new Date('2026-11-21T12:00:00.000Z');
    const expectedExpiresAt = '2026-11-20T12:00:00.000Z';
    const expiresAt = '2026-11-21T13:20:00.000Z';

    function fixture(producerGeneration?: string) {
      jest.useFakeTimers().setSystemTime(now);
      const row = {
        _id: 'existing-row', tenantId: 'kgf-studio', publisherId: 'kgf-ai',
        username: 'redis_kgf_ai_writer', status: 'active', expiresAt: new Date(expectedExpiresAt),
        ...(producerGeneration ? { producerGeneration } : {}),
      };
      const input = {
        expectedExpiresAt,
        expectedGeneration: producerGeneration ??
          'legacy_faff1e77840cd0fe93a12f9ecda8005963c72e68059ca714541ce7c8fefe1e8a',
        expiresAt,
      };
      const model = {
        findOne: jest.fn().mockReturnValue(leanExecResult(row)),
        updateOne: jest.fn().mockReturnValue(execResult({ modifiedCount: 1 })),
      };
      const requireFresh = jest.fn();
      const authorization = { authorize: jest.fn().mockResolvedValue(requireFresh) };
      const service = new RedisPublisherAccessService(model as never, audit as never, undefined, authorization as never);
      const renew = (body = input, bearer = 'human-bearer') => service.renewExpiry(
        row.tenantId, row.publisherId, body, 'tenant-admin', bearer,
        createHash('sha256').update(JSON.stringify(body)).digest('hex'),
      );
      return { row, input, model, authorization, requireFresh, renew };
    }

    it.each([undefined, 'gen_0123456789abcdef0123456789abcdef'])(
      'renews an active expired row with generation %s using a fenced expiry-only write', async (generation) => {
        const { row, input, model, authorization, requireFresh, renew } = fixture(generation);
        await expect(renew()).resolves.toEqual({ data: {
          tenantId: row.tenantId, publisherId: row.publisherId, producerGeneration: input.expectedGeneration,
          previousExpiresAt: expectedExpiresAt, expiresAt,
        } });
        expect(authorization.authorize).toHaveBeenCalledWith(expect.objectContaining({
          operation: 'renew-expiry', tenantId: row.tenantId, publisherId: row.publisherId,
          producerGeneration: input.expectedGeneration, nonce: expect.any(String), bodyHash: expect.stringMatching(/^[a-f0-9]{64}$/),
        }), 'human-bearer', 'tenant-admin');
        expect(audit.record).toHaveBeenCalledWith({
          tenantId: row.tenantId, actorId: 'tenant-admin', action: 'redis-publisher.renew-expiry', decision: 'allow',
          context: { phase: 'authorized', publisherId: row.publisherId, previousExpiresAt: expectedExpiresAt, expiresAt,
            producerGeneration: input.expectedGeneration },
        });
        expect(requireFresh).toHaveBeenCalledTimes(2);
        expect(audit.record.mock.invocationCallOrder[0]).toBeLessThan(model.updateOne.mock.invocationCallOrder[0]);
        expect(model.updateOne).toHaveBeenCalledWith({
          _id: row._id, tenantId: row.tenantId, publisherId: row.publisherId, username: row.username,
          status: 'active', expiresAt: row.expiresAt, producerGeneration: generation ?? { $exists: false },
        }, { $set: { expiresAt: new Date(expiresAt), updatedAt: now, updatedBy: 'tenant-admin' } });
      },
    );

    it('rejects out-of-range expiry, spoofed fields, stale conditions, revoked rows and a lost CAS', async () => {
      const { row, input, model, renew } = fixture('gen_current');
      for (const rejected of [
        { ...input, expiresAt: '2026-11-21T14:00:00.001Z' },
        { ...input, expiresAt: now.toISOString() },
        { ...input, expiresAt: expectedExpiresAt },
        { ...input, expiresAt: null },
        { ...input, actorId: 'forged' },
      ]) {
        await expect(renew(rejected as typeof input)).rejects.toMatchObject({ status: 400 });
      }
      await expect(renew({ ...input, expectedGeneration: 'gen_stale' })).rejects.toMatchObject({ status: 409 });
      await expect(renew({ ...input, expectedExpiresAt: '2026-11-20T12:00:00.001Z' })).rejects.toMatchObject({ status: 409 });
      model.findOne.mockReturnValueOnce(leanExecResult({ ...row, status: 'revoked' }));
      await expect(renew()).rejects.toMatchObject({ status: 409 });
      expect(audit.record).not.toHaveBeenCalled();
      expect(model.updateOne).not.toHaveBeenCalled();

      model.updateOne.mockReturnValueOnce(execResult({ modifiedCount: 0 }));
      await expect(renew()).rejects.toMatchObject({ status: 409 });
    });

    it('refuses to write if the original actor or the audit is unavailable', async () => {
      const { model, authorization, renew } = fixture('gen_current');
      authorization.authorize.mockRejectedValueOnce(new Error('human authorization denied'));
      await expect(renew(undefined, 'bridge-origin')).rejects.toThrow('human authorization denied');
      audit.record.mockRejectedValueOnce(new Error('audit unavailable'));
      await expect(renew()).rejects.toMatchObject({ status: 503, message: 'Redis publisher renewal audit unavailable' });
      expect(model.updateOne).not.toHaveBeenCalled();
    });
  });

  it('creates a publisher with a safe username and one-time password without storing plaintext', async () => {
    let createdRecord: Record<string, unknown> | undefined;
    const model = {
      findOne: jest.fn().mockReturnValue(leanExecResult(null)),
      create: jest.fn().mockImplementation(async (record) => {
        createdRecord = record;
        return {
          ...record,
          createdAt: new Date('2026-04-28T00:00:00Z'),
          updatedAt: new Date('2026-04-28T00:00:00Z'),
        };
      }),
    };
    const service = new RedisPublisherAccessService(model as never, audit as never);

    const result = await service.create(
      'demo',
      {
        publisherId: 'Vendor AI Prod',
        producerGeneration: 'forged-client-choice',
        displayName: 'Vendor AI Production',
        allowedStreams: ['img:stream', 'analytics:footfall'],
      },
      'admin-user',
    );

    expect(result.data.publisher.username).toMatch(
      /^redis_demo_vendor_ai_prod_[a-f0-9]{16}_writer$/,
    );
    expect(result.data.oneTimePassword).toMatch(/^[A-Za-z0-9_-]{32,}$/);
    expect(result.data.publisher.producerGeneration).toMatch(/^gen_[a-f0-9]{32}$/);
    expect(createdRecord?.producerGeneration).toBe(result.data.publisher.producerGeneration);
    expect(result.data.publisher).not.toHaveProperty('passwordSha256Hex');
    expect(createdRecord).toEqual(
      expect.objectContaining({
        tenantId: 'demo',
        publisherId: 'Vendor AI Prod',
        username: result.data.publisher.username,
        passwordSha256Hex: expect.stringMatching(/^[a-f0-9]{64}$/),
        allowedStreams: ['img:stream', 'analytics:footfall'],
        allowedCommands: ['+xadd', '+ping', '+hello'],
      }),
    );
    expect(JSON.stringify(createdRecord)).not.toContain(result.data.oneTimePassword);
  });

  it('never reissues a deleted publisher its old username, even when the slug collides', async () => {
    const created: Array<Record<string, unknown>> = [];
    const model = {
      findOne: jest.fn().mockReturnValue(leanExecResult(null)),
      create: jest.fn().mockImplementation(async (record) => {
        created.push(record);
        return { ...record };
      }),
    };
    const service = new RedisPublisherAccessService(model as never, audit as never);

    // `Vision AI` is deleted, then recreated as `vision-ai`. Both slug identically, so a
    // derived-only username would hand the new publisher the deleted one's ACL user, its v2
    // key prefix and whatever the bridge replays from that key at `0-0`.
    const first = await service.create(
      'demo',
      { publisherId: 'Vision AI', displayName: 'Vision AI', allowedStreams: ['img:stream'] },
      'admin-user',
    );
    const second = await service.create(
      'demo',
      { publisherId: 'vision-ai', displayName: 'Vision AI', allowedStreams: ['img:stream'] },
      'admin-user',
    );

    expect(first.data.publisher.username).toMatch(/^redis_demo_vision_ai_[a-f0-9]{16}_writer$/);
    expect(second.data.publisher.username).toMatch(/^redis_demo_vision_ai_[a-f0-9]{16}_writer$/);
    expect(second.data.publisher.username).not.toBe(first.data.publisher.username);
    expect(created[0].username).not.toBe(created[1].username);
    expect(second.data.publisher.producerGeneration).not.toBe(
      first.data.publisher.producerGeneration,
    );
  });

  it.each([undefined, 'gen_0123456789abcdef0123456789abcdef'])(
    'keeps generation %s stable through refresh, password rotation, revoke and reactivation',
    async (producerGeneration) => {
      let row: Record<string, unknown> | null = {
        tenantId: 'kgf-studio',
        publisherId: 'kgf-ai',
        username: 'redis_kgf_ai_writer',
        displayName: 'Camera supplier',
        status: 'active',
        allowedStreams: ['analytics:lnpr'],
        passwordSha256Hex: 'a'.repeat(64),
        redisDb: 0,
        ...(producerGeneration ? { producerGeneration } : {}),
      };
      const model = {
        findOne: jest.fn(() => leanExecResult(row)),
        find: jest.fn(() => sortLeanExecResult(row ? [row] : [])),
        findOneAndUpdate: jest.fn((_filter, update) => {
          Object.assign(row!, update.$set);
          for (const key of Object.keys(update.$unset ?? {})) delete row![key];
          return leanExecResult(row);
        }),
        deleteOne: jest.fn(() => {
          row = null;
          return execResult({ deletedCount: 1 });
        }),
        create: jest.fn(async (record) => {
          row = { ...record };
          return row;
        }),
      };
      const service = new RedisPublisherAccessService(model as never, audit as never);
      const expected =
        producerGeneration ??
        'legacy_faff1e77840cd0fe93a12f9ecda8005963c72e68059ca714541ce7c8fefe1e8a';
      const get = () => service.get('kgf-studio', 'kgf-ai');
      expect((await get()).data.producerGeneration).toBe(expected);
      expect((await service.buildRuntimeRegistry()).data.publishers[0].producerGeneration).toBe(
        expected,
      );
      expect((await service.buildRuntimeRegistry()).data.publishers[0].producerGeneration).toBe(
        expected,
      );
      expect(
        (await service.getHandoffMetadata('kgf-studio', 'kgf-ai')).data.producerGeneration,
      ).toBe(expected);
      expect(
        (await service.rotatePassword('kgf-studio', 'kgf-ai')).data.publisher.producerGeneration,
      ).toBe(expected);
      expect((await service.revoke('kgf-studio', 'kgf-ai')).data.producerGeneration).toBe(expected);
      expect((await service.reactivate('kgf-studio', 'kgf-ai')).data.producerGeneration).toBe(
        expected,
      );
      expect((await service.buildRuntimeRegistry()).data.publishers[0].producerGeneration).toBe(
        expected,
      );
      const oldUsername = row!.username;
      await service.delete('kgf-studio', 'kgf-ai');
      const recreated = await service.create('kgf-studio', {
        publisherId: 'kgf-ai',
        displayName: 'Camera supplier',
        allowedStreams: ['analytics:lnpr'],
      });
      expect(recreated.data.publisher.producerGeneration).toMatch(/^gen_[a-f0-9]{32}$/);
      expect(recreated.data.publisher.producerGeneration).not.toBe(expected);
      expect(recreated.data.publisher.username).not.toBe(oldUsername);
    },
  );

  it.each([null, '', 'bad generation', 'x'.repeat(129)])(
    'rejects malformed stored generation %s without a legacy fallback',
    async (producerGeneration) => {
      const row = {
        tenantId: 'kgf-studio',
        publisherId: 'kgf-ai',
        username: 'redis_kgf_ai_writer',
        producerGeneration,
        status: 'active',
        allowedStreams: ['analytics:lnpr'],
        passwordSha256Hex: 'a'.repeat(64),
      };
      const service = new RedisPublisherAccessService(
        {
          findOne: jest.fn(() => leanExecResult(row)),
          find: jest.fn(() => sortLeanExecResult([row])),
        } as never,
        audit as never,
      );
      await expect(service.get('kgf-studio', 'kgf-ai')).rejects.toThrow(/producerGeneration/);
      await expect(service.buildRuntimeRegistry()).rejects.toThrow(/producerGeneration/);
      await expect(service.getHandoffMetadata('kgf-studio', 'kgf-ai')).rejects.toThrow(
        /producerGeneration/,
      );
    },
  );

  it('keeps a maximum-length publisher id inside the Redis ACL username the bridge will parse', async () => {
    const model = {
      findOne: jest.fn().mockReturnValue(leanExecResult(null)),
      create: jest.fn().mockImplementation(async (record) => ({ ...record })),
    };
    const service = new RedisPublisherAccessService(model as never, audit as never);

    // The create DTO caps publisherId at 128 characters, so this is the longest name an
    // operator can submit. Unbounded, its slug alone would overrun the bridge's username
    // pattern, every ACL line after it would go unparsed and no stale user would be disabled.
    const result = await service.create(
      'demo',
      {
        publisherId: 'v'.repeat(128),
        displayName: 'Long Publisher',
        allowedStreams: ['img:stream'],
      },
      'admin-user',
    );

    const { username } = result.data.publisher;
    expect(username.length).toBeLessThanOrEqual(102);
    // Copied from `redis-publisher-acl-sync.ts`; that file's own spec pins the same boundary.
    expect(username).toMatch(/^redis_[a-z0-9_]{1,96}$/);
    expect(username).toMatch(/_[a-f0-9]{16}_writer$/);
  });

  it('refuses to build an ACL fragment, registry or handoff from an unknown stored keySchema', async () => {
    const row = {
      tenantId: 'demo',
      publisherId: 'vendor-ai',
      displayName: 'Vendor AI',
      status: 'active',
      username: 'redis_demo_vendor_ai_writer',
      passwordSha256Hex: 'b'.repeat(64),
      allowedStreams: ['img:stream'],
      allowedCommands: ['+xadd', '+ping', '+hello'],
      redisDb: 0,
      // The documented cutover is a direct database edit, so a typo never meets the schema enum.
      keySchema: 'v22',
    };
    const model = {
      find: jest.fn().mockReturnValue(sortLeanExecResult([row])),
      findOne: jest.fn().mockReturnValue(leanExecResult(row)),
    };
    const service = new RedisPublisherAccessService(model as never, audit as never);

    await expect(service.buildAclUsers('demo')).rejects.toThrow(
      /stored Redis publisher keySchema is invalid: v22/,
    );
    await expect(service.buildRuntimeRegistry()).rejects.toThrow(
      /stored Redis publisher keySchema is invalid: v22/,
    );
    await expect(service.getHandoffMetadata('demo', 'vendor-ai')).rejects.toThrow(
      /stored Redis publisher keySchema is invalid: v22/,
    );
  });

  it('refuses a stored BLANK keySchema on all three surfaces - only absent means v1', async () => {
    // '' is a present, malformed value: a direct-database cutover that wrote it must fail
    // closed like 'v22', not silently restore payload-claimed v1 attribution.
    const row = {
      tenantId: 'demo',
      publisherId: 'vendor-ai',
      displayName: 'Vendor AI',
      status: 'active',
      username: 'redis_demo_vendor_ai_writer',
      passwordSha256Hex: 'b'.repeat(64),
      allowedStreams: ['img:stream'],
      allowedCommands: ['+xadd', '+ping', '+hello'],
      redisDb: 0,
      keySchema: '',
    };
    const model = {
      find: jest.fn().mockReturnValue(sortLeanExecResult([row])),
      findOne: jest.fn().mockReturnValue(leanExecResult(row)),
    };
    const service = new RedisPublisherAccessService(model as never, audit as never);

    await expect(service.buildAclUsers('demo')).rejects.toThrow(
      /stored Redis publisher keySchema is invalid/,
    );
    await expect(service.buildRuntimeRegistry()).rejects.toThrow(
      /stored Redis publisher keySchema is invalid/,
    );
    await expect(service.getHandoffMetadata('demo', 'vendor-ai')).rejects.toThrow(
      /stored Redis publisher keySchema is invalid/,
    );
  });

  it('rejects unknown Redis stream names', async () => {
    const service = new RedisPublisherAccessService(
      {
        findOne: jest.fn().mockReturnValue(leanExecResult(null)),
      } as never,
      audit as never,
    );

    await expect(
      service.create(
        'demo',
        {
          publisherId: 'vendor-ai',
          displayName: 'Vendor AI',
          allowedStreams: ['analytics:unknown'],
        },
        'admin-user',
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('rotates passwords by returning a new one-time password and storing only a new Redis ACL hash', async () => {
    const existing = {
      tenantId: 'demo',
      publisherId: 'vendor-ai',
      displayName: 'Vendor AI',
      status: 'active',
      username: 'redis_vendor_ai_writer',
      passwordSha256Hex: 'a'.repeat(64),
      allowedStreams: ['img:stream'],
      allowedCommands: ['+xadd', '+ping', '+hello'],
      redisDb: 0,
    };
    let update: Record<string, unknown> | undefined;
    const model = {
      findOne: jest.fn().mockReturnValueOnce(leanExecResult(existing)),
      findOneAndUpdate: jest.fn().mockImplementation((_filter, patch) => {
        update = patch.$set;
        return leanExecResult({
          ...existing,
          ...patch.$set,
        });
      }),
    };
    const service = new RedisPublisherAccessService(model as never, audit as never);

    const result = await service.rotatePassword('demo', 'vendor-ai', 'admin-user');

    expect(result.data.oneTimePassword).toMatch(/^[A-Za-z0-9_-]{32,}$/);
    expect(update).toEqual(
      expect.objectContaining({
        passwordSha256Hex: expect.stringMatching(/^[a-f0-9]{64}$/),
        lastRotatedBy: 'admin-user',
      }),
    );
    expect(update?.passwordSha256Hex).not.toBe(existing.passwordSha256Hex);
    expect(JSON.stringify(update)).not.toContain(result.data.oneTimePassword);
  });

  it('builds ACL fragment lines for active, non-expired publishers with Redis SHA-256 hash syntax only', async () => {
    const model = {
      find: jest.fn().mockReturnValue(
        sortLeanExecResult([
          {
            tenantId: 'demo',
            publisherId: 'vendor-ai',
            displayName: 'Vendor AI',
            status: 'active',
            username: 'redis_vendor_ai_writer',
            passwordSha256Hex: 'b'.repeat(64),
            allowedStreams: ['img:stream', 'analytics:footfall'],
            allowedCommands: ['+xadd', '+ping', '+hello'],
            redisDb: 0,
            expiresAt: new Date('2036-01-01T00:00:00.000Z'),
          },
          {
            tenantId: 'demo',
            publisherId: 'expired-ai',
            displayName: 'Expired AI',
            status: 'active',
            username: 'redis_expired_ai_writer',
            passwordSha256Hex: 'e'.repeat(64),
            allowedStreams: ['analytics:lnpr'],
            allowedCommands: ['+xadd', '+ping', '+hello'],
            redisDb: 0,
            expiresAt: new Date('2020-01-01T00:00:00.000Z'),
          },
          {
            tenantId: 'demo',
            publisherId: 'boundary-ai',
            displayName: 'Boundary AI',
            status: 'active',
            username: 'redis_boundary_ai_writer',
            passwordSha256Hex: 'd'.repeat(64),
            allowedStreams: ['analytics:lnpr'],
            allowedCommands: ['+xadd', '+ping', '+hello'],
            redisDb: 0,
            expiresAt: new Date('2026-05-03T10:00:00.000Z'),
          },
          {
            tenantId: 'demo',
            publisherId: 'revoked-ai',
            displayName: 'Revoked AI',
            status: 'revoked',
            username: 'redis_revoked_ai_writer',
            passwordSha256Hex: 'c'.repeat(64),
            allowedStreams: ['analytics:lnpr'],
            allowedCommands: ['+xadd', '+ping', '+hello'],
            redisDb: 0,
          },
        ]),
      ),
    };
    const service = new RedisPublisherAccessService(model as never, audit as never);
    jest.useFakeTimers().setSystemTime(new Date('2026-05-03T10:00:00.000Z'));

    const result = await service.buildAclUsers('demo');

    expect(result.data.aclFragment).toContain(
      `user redis_vendor_ai_writer on #${'b'.repeat(64)} ~tenant:demo:img:stream ~tenant:demo:analytics:footfall +xadd +ping +hello`,
    );
    expect(result.data.aclFragment).not.toContain(' ~img:stream ');
    expect(result.data.aclFragment).not.toContain(' ~analytics:footfall ');
    expect(result.data.aclFragment).not.toContain('>plaintext');
    expect(result.data.aclFragment).not.toContain('redis_expired_ai_writer');
    expect(result.data.aclFragment).not.toContain('redis_boundary_ai_writer');
    expect(result.data.aclFragment).not.toContain('redis_revoked_ai_writer');
  });

  it('grants a v2 publisher only its own publisher-scoped key prefix', async () => {
    const model = {
      find: jest.fn().mockReturnValue(
        sortLeanExecResult([
          {
            tenantId: 'demo',
            publisherId: 'vendor-ai',
            displayName: 'Vendor AI',
            status: 'active',
            username: 'redis_demo_vendor_ai_writer',
            passwordSha256Hex: 'b'.repeat(64),
            allowedStreams: ['img:stream'],
            allowedCommands: ['+xadd', '+ping', '+hello'],
            redisDb: 0,
            keySchema: 'v2',
          },
        ]),
      ),
    };
    const service = new RedisPublisherAccessService(model as never, audit as never);

    const result = await service.buildAclUsers('demo');

    expect(result.data.aclFragment).toContain(
      `user redis_demo_vendor_ai_writer on #${'b'.repeat(64)} ~tenant:demo:publisher:redis_demo_vendor_ai_writer:img:stream +xadd +ping +hello`,
    );
    // No bare tenant grant is left behind, or the old forgeable key would still be writable.
    expect(result.data.aclFragment).not.toContain(' ~tenant:demo:img:stream ');
  });

  it('registers new publishers on the v2 key schema', async () => {
    let createdRecord: Record<string, unknown> | undefined;
    const model = {
      findOne: jest.fn().mockReturnValue(leanExecResult(null)),
      create: jest.fn().mockImplementation(async (record) => {
        createdRecord = record;
        return record;
      }),
    };
    const service = new RedisPublisherAccessService(model as never, audit as never);

    await service.create(
      'demo',
      { publisherId: 'vendor-ai', displayName: 'Vendor AI', allowedStreams: ['img:stream'] },
      'admin-user',
    );

    expect(createdRecord).toEqual(expect.objectContaining({ keySchema: 'v2' }));
  });

  it('cuts one publisher over to v2 and reports the schema in its handoff', async () => {
    const existing = {
      tenantId: 'demo',
      publisherId: 'vendor-ai',
      displayName: 'Vendor AI',
      status: 'active',
      username: 'redis_demo_vendor_ai_writer',
      passwordSha256Hex: 'b'.repeat(64),
      allowedStreams: ['img:stream'],
      allowedCommands: ['+xadd', '+ping', '+hello'],
      redisDb: 0,
    };
    let update: Record<string, unknown> | undefined;
    const model = {
      findOne: jest
        .fn()
        .mockReturnValueOnce(leanExecResult(existing))
        .mockReturnValue(leanExecResult({ ...existing, keySchema: 'v2' })),
      findOneAndUpdate: jest.fn().mockImplementation((_filter, patch) => {
        update = patch.$set;
        return leanExecResult({ ...existing, ...patch.$set });
      }),
    };
    const service = new RedisPublisherAccessService(model as never, audit as never);

    await service.setKeySchema('demo', 'vendor-ai', 'v2', 'admin-user');
    expect(update).toEqual(expect.objectContaining({ keySchema: 'v2', updatedBy: 'admin-user' }));

    const handoff = await service.getHandoffMetadata('demo', 'vendor-ai');
    expect(handoff.data.keySchema).toBe('v2');
  });

  it('refuses an unknown key schema instead of storing it', async () => {
    const service = new RedisPublisherAccessService({} as never, audit as never);

    await expect(service.setKeySchema('demo', 'vendor-ai', 'v3', 'admin-user')).rejects.toThrow(
      BadRequestException,
    );
  });

  it('builds a cell runtime registry across tenants for the bridge without revoked or expired publishers', async () => {
    const model = {
      find: jest.fn().mockReturnValue(
        sortLeanExecResult([
          {
            tenantId: 'kgf-studio',
            publisherId: 'kgf-ai',
            displayName: 'KGF AI',
            status: 'active',
            username: 'redis_kgf_ai_writer',
            passwordSha256Hex: 'a'.repeat(64),
            allowedStreams: ['analytics:lnpr'],
            allowedCommands: ['+xadd', '+ping', '+hello'],
            redisDb: 0,
          },
          {
            tenantId: 'pukalakkatt-builders',
            publisherId: 'pb-ai',
            displayName: 'Pukalakkatt AI',
            status: 'active',
            username: 'redis_pb_ai_writer',
            passwordSha256Hex: 'b'.repeat(64),
            allowedStreams: ['img:stream'],
            allowedCommands: ['+xadd', '+ping', '+hello'],
            redisDb: 0,
          },
          {
            tenantId: 'kgf-studio',
            publisherId: 'revoked-ai',
            displayName: 'Revoked AI',
            status: 'revoked',
            username: 'redis_revoked_ai_writer',
            passwordSha256Hex: 'c'.repeat(64),
            allowedStreams: ['img:stream'],
            allowedCommands: ['+xadd', '+ping', '+hello'],
            redisDb: 0,
          },
          {
            tenantId: 'indian-oil-corp',
            publisherId: 'expired-ai',
            displayName: 'Expired AI',
            status: 'active',
            username: 'redis_expired_ai_writer',
            passwordSha256Hex: 'd'.repeat(64),
            allowedStreams: ['analytics:footfall'],
            allowedCommands: ['+xadd', '+ping', '+hello'],
            redisDb: 0,
            expiresAt: new Date('2020-01-01T00:00:00.000Z'),
          },
        ]),
      ),
    };
    const service = new RedisPublisherAccessService(model as never, audit as never);

    const result = await service.buildRuntimeRegistry();

    expect(model.find).toHaveBeenCalledWith({});
    expect(result.data.publishers).toEqual([
      {
        tenantId: 'kgf-studio',
        publisherId: 'kgf-ai',
        username: 'redis_kgf_ai_writer',
        producerGeneration:
          'legacy_faff1e77840cd0fe93a12f9ecda8005963c72e68059ca714541ce7c8fefe1e8a',
        status: 'active',
        allowedStreams: ['analytics:lnpr'],
        keySchema: 'v1',
      },
      {
        tenantId: 'pukalakkatt-builders',
        publisherId: 'pb-ai',
        username: 'redis_pb_ai_writer',
        producerGeneration: expect.stringMatching(/^legacy_[a-f0-9]{64}$/),
        status: 'active',
        allowedStreams: ['img:stream'],
        keySchema: 'v1',
      },
    ]);
    expect(result.data.aclFragment).toContain(
      `user redis_kgf_ai_writer on #${'a'.repeat(64)} ~tenant:kgf-studio:analytics:lnpr +xadd +ping +hello`,
    );
    expect(result.data.aclFragment).toContain(
      `user redis_pb_ai_writer on #${'b'.repeat(64)} ~tenant:pukalakkatt-builders:img:stream +xadd +ping +hello`,
    );
    expect(result.data.aclFragment).not.toContain('~analytics:lnpr');
    expect(result.data.aclFragment).not.toContain('redis_revoked_ai_writer');
    expect(result.data.aclFragment).not.toContain('redis_expired_ai_writer');
    expect(result.data.revision).toMatch(/^[a-f0-9]{64}$/);
  });

  it('reports Redis publisher runtime as registered but inactive until the data plane is enabled', async () => {
    const existing = {
      tenantId: 'demo',
      publisherId: 'vendor-ai',
      displayName: 'Vendor AI',
      status: 'active',
      username: 'redis_vendor_ai_writer',
      passwordSha256Hex: 'a'.repeat(64),
      allowedStreams: ['analytics:lnpr'],
      allowedCommands: ['+xadd', '+ping', '+hello'],
      redisDb: 0,
    };
    const model = {
      findOne: jest.fn().mockReturnValue(leanExecResult(existing)),
    };
    const service = new RedisPublisherAccessService(model as never, audit as never);

    const result = await service.getRuntimeStatus('demo', 'vendor-ai');

    expect(result.data).toEqual(
      expect.objectContaining({
        tenantId: 'demo',
        publisherId: 'vendor-ai',
        username: 'redis_vendor_ai_writer',
        state: 'registered_inactive',
        reasonCode: 'redis_publisher_data_plane_inactive',
        dataPlaneEnabled: false,
        gatewayReachable: false,
        aclStatus: 'not_applicable',
        allowedStreams: ['analytics:lnpr'],
      }),
    );
  });

  it('returns Redis handoff metadata with runtime status before the gateway and ACL runtime are ready', async () => {
    const existing = {
      tenantId: 'demo',
      publisherId: 'vendor-ai',
      displayName: 'Vendor AI',
      status: 'active',
      username: 'redis_vendor_ai_writer',
      passwordSha256Hex: 'a'.repeat(64),
      allowedStreams: ['analytics:lnpr'],
      allowedCommands: ['+xadd', '+ping', '+hello'],
      redisDb: 0,
    };
    const model = {
      findOne: jest.fn().mockReturnValue(leanExecResult(existing)),
    };
    const service = new RedisPublisherAccessService(model as never, audit as never);

    const result = await service.getHandoffMetadata('demo', 'vendor-ai');

    expect(result.data).toEqual(
      expect.objectContaining({
        tenantId: 'demo',
        publisherId: 'vendor-ai',
        username: 'redis_vendor_ai_writer',
        redisHost: 'redis.example.test',
        redisPort: 16379,
        redisDb: 0,
        allowedStreams: ['analytics:lnpr'],
        redisUrlExample:
          'rediss://redis_vendor_ai_writer:<shown-once-password>@redis.example.test:16379/0',
        runtimeStatus: expect.objectContaining({
          state: 'registered_inactive',
          reasonCode: 'redis_publisher_data_plane_inactive',
        }),
      }),
    );
  });

  it('deletes a tenant-scoped Redis publisher record for operator cleanup', async () => {
    const existing = {
      tenantId: 'demo',
      publisherId: 'test-ai',
      displayName: 'Test AI',
      status: 'revoked',
      username: 'redis_test_ai_writer',
      passwordSha256Hex: 'a'.repeat(64),
      allowedStreams: ['img:stream'],
      allowedCommands: ['+xadd', '+ping', '+hello'],
      redisDb: 0,
    };
    const model = {
      findOne: jest.fn().mockReturnValue(leanExecResult(existing)),
      deleteOne: jest.fn().mockReturnValue(execResult({ deletedCount: 1 })),
    };
    const service = new RedisPublisherAccessService(model as never, audit as never);

    const result = await service.delete('demo', 'test-ai', 'admin-user');

    expect(model.deleteOne).toHaveBeenCalledWith({
      tenantId: 'demo',
      publisherId: 'test-ai',
    });
    expect(result.data).toEqual(
      expect.objectContaining({
        tenantId: 'demo',
        publisherId: 'test-ai',
        username: 'redis_test_ai_writer',
      }),
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'demo',
        actorId: 'admin-user',
        action: 'redis-publisher.delete',
        context: { publisherId: 'test-ai' },
      }),
    );
  });

  it('returns ready runtime status only when data plane, gateway, and ACL are active', async () => {
    const original = {
      REDIS_PUBLISHER_DATA_PLANE_ACTIVE: process.env.REDIS_PUBLISHER_DATA_PLANE_ACTIVE,
      REDIS_PUBLISHER_GATEWAY_REACHABLE: process.env.REDIS_PUBLISHER_GATEWAY_REACHABLE,
      REDIS_PUBLISHER_ACL_STATUS: process.env.REDIS_PUBLISHER_ACL_STATUS,
      REDIS_EXTERNAL_HOST: process.env.REDIS_EXTERNAL_HOST,
      REDIS_EXTERNAL_PORT: process.env.REDIS_EXTERNAL_PORT,
    };
    const existing = {
      tenantId: 'demo',
      publisherId: 'vendor-ai',
      displayName: 'Vendor AI',
      status: 'active',
      username: 'redis_vendor_ai_writer',
      passwordSha256Hex: 'a'.repeat(64),
      allowedStreams: ['analytics:lnpr'],
      allowedCommands: ['+xadd', '+ping', '+hello'],
      redisDb: 0,
    };
    const model = {
      findOne: jest.fn().mockReturnValue(leanExecResult(existing)),
    };
    process.env.REDIS_PUBLISHER_DATA_PLANE_ACTIVE = 'true';
    process.env.REDIS_PUBLISHER_GATEWAY_REACHABLE = 'true';
    process.env.REDIS_PUBLISHER_ACL_STATUS = 'applied';
    process.env.REDIS_EXTERNAL_HOST = 'veyviz-tenants-redis-publisher.tail4507f4.ts.net';
    process.env.REDIS_EXTERNAL_PORT = '16379';
    try {
      const service = new RedisPublisherAccessService(model as never, audit as never);

      const status = await service.getRuntimeStatus('demo', 'vendor-ai');
      const handoff = await service.getHandoffMetadata('demo', 'vendor-ai');

      expect(status.data).toEqual(
        expect.objectContaining({
          state: 'ready',
          reasonCode: 'redis_publisher_ready',
          dataPlaneEnabled: true,
          gatewayReachable: true,
          aclStatus: 'applied',
          gatewayHost: 'veyviz-tenants-redis-publisher.tail4507f4.ts.net',
          gatewayPort: 16379,
        }),
      );
      expect(handoff.data.redisHost).toBe('veyviz-tenants-redis-publisher.tail4507f4.ts.net');
    } finally {
      for (const [key, value] of Object.entries(original)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it('blocks Redis publisher canary without customer-visible writes until runtime is ready', async () => {
    const existing = {
      tenantId: 'demo',
      publisherId: 'vendor-ai',
      displayName: 'Vendor AI',
      status: 'active',
      username: 'redis_vendor_ai_writer',
      passwordSha256Hex: 'a'.repeat(64),
      allowedStreams: ['analytics:lnpr'],
      allowedCommands: ['+xadd', '+ping', '+hello'],
      redisDb: 0,
    };
    const model = {
      findOne: jest.fn().mockReturnValue(leanExecResult(existing)),
    };
    const service = new RedisPublisherAccessService(model as never, audit as never);

    const result = await service.runCanary('demo', 'vendor-ai');

    expect(result.data).toEqual(
      expect.objectContaining({
        tenantId: 'demo',
        publisherId: 'vendor-ai',
        status: 'blocked',
        reasonCode: 'redis_publisher_data_plane_inactive',
        customerVisibleWrite: false,
      }),
    );
  });

  it('blocks Redis publisher canary when no temporary Redis URL is supplied after runtime is ready', async () => {
    const original = {
      REDIS_PUBLISHER_DATA_PLANE_ACTIVE: process.env.REDIS_PUBLISHER_DATA_PLANE_ACTIVE,
      REDIS_PUBLISHER_GATEWAY_REACHABLE: process.env.REDIS_PUBLISHER_GATEWAY_REACHABLE,
      REDIS_PUBLISHER_ACL_STATUS: process.env.REDIS_PUBLISHER_ACL_STATUS,
    };
    process.env.REDIS_PUBLISHER_DATA_PLANE_ACTIVE = 'true';
    process.env.REDIS_PUBLISHER_GATEWAY_REACHABLE = 'true';
    process.env.REDIS_PUBLISHER_ACL_STATUS = 'applied';
    try {
      const existing = {
        tenantId: 'demo',
        publisherId: 'vendor-ai',
        displayName: 'Vendor AI',
        status: 'active',
        username: 'redis_vendor_ai_writer',
        passwordSha256Hex: 'a'.repeat(64),
        allowedStreams: ['analytics:lnpr'],
        allowedCommands: ['+xadd', '+ping', '+hello'],
        redisDb: 0,
      };
      const model = {
        findOne: jest.fn().mockReturnValue(leanExecResult(existing)),
      };
      const service = new RedisPublisherAccessService(model as never, audit as never);

      const result = await service.runCanary('demo', 'vendor-ai');

      expect(result.data).toEqual(
        expect.objectContaining({
          status: 'blocked',
          reasonCode: 'redis_publisher_canary_writer_not_configured',
          customerVisibleWrite: false,
        }),
      );
      expect(Redis).not.toHaveBeenCalled();
    } finally {
      for (const [key, value] of Object.entries(original)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it('runs a non-customer-visible Redis PING canary with a matching temporary handoff URL', async () => {
    const original = {
      REDIS_PUBLISHER_DATA_PLANE_ACTIVE: process.env.REDIS_PUBLISHER_DATA_PLANE_ACTIVE,
      REDIS_PUBLISHER_GATEWAY_REACHABLE: process.env.REDIS_PUBLISHER_GATEWAY_REACHABLE,
      REDIS_PUBLISHER_ACL_STATUS: process.env.REDIS_PUBLISHER_ACL_STATUS,
      REDIS_EXTERNAL_HOST: process.env.REDIS_EXTERNAL_HOST,
      REDIS_EXTERNAL_PORT: process.env.REDIS_EXTERNAL_PORT,
      REDIS_EXTERNAL_CA_CERT_FILE: process.env.REDIS_EXTERNAL_CA_CERT_FILE,
      REDIS_PUBLISHER_GATEWAY_SERVICE_HOST: process.env.REDIS_PUBLISHER_GATEWAY_SERVICE_HOST,
      REDIS_PUBLISHER_GATEWAY_SERVICE_PORT_REDIS:
        process.env.REDIS_PUBLISHER_GATEWAY_SERVICE_PORT_REDIS,
    };
    const tempDir = await mkdtemp(join(tmpdir(), 'veyviz-redis-canary-'));
    const caPath = join(tempDir, 'internal-http-ca.crt');
    await writeFile(
      caPath,
      '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----\n',
      'utf8',
    );
    process.env.REDIS_PUBLISHER_DATA_PLANE_ACTIVE = 'true';
    process.env.REDIS_PUBLISHER_GATEWAY_REACHABLE = 'true';
    process.env.REDIS_PUBLISHER_ACL_STATUS = 'applied';
    process.env.REDIS_EXTERNAL_HOST = 'veyviz-tenants-redis-publisher.tail4507f4.ts.net';
    process.env.REDIS_EXTERNAL_PORT = '16379';
    process.env.REDIS_EXTERNAL_CA_CERT_FILE = caPath;
    process.env.REDIS_PUBLISHER_GATEWAY_SERVICE_HOST = '10.53.13.209';
    process.env.REDIS_PUBLISHER_GATEWAY_SERVICE_PORT_REDIS = '6379';
    const redisClient = {
      connect: jest.fn().mockResolvedValue(undefined),
      ping: jest.fn().mockResolvedValue('PONG'),
      disconnect: jest.fn(),
    };
    (Redis as unknown as jest.Mock).mockReturnValue(redisClient);
    try {
      const existing = {
        tenantId: 'demo',
        publisherId: 'vendor-ai',
        displayName: 'Vendor AI',
        status: 'active',
        username: 'redis_vendor_ai_writer',
        passwordSha256Hex: 'a'.repeat(64),
        allowedStreams: ['analytics:lnpr'],
        allowedCommands: ['+xadd', '+ping', '+hello'],
        redisDb: 0,
      };
      const model = {
        findOne: jest.fn().mockReturnValue(leanExecResult(existing)),
      };
      const service = new RedisPublisherAccessService(model as never, audit as never);

      const result = await service.runCanary('demo', 'vendor-ai', {
        redisUrl:
          'rediss://redis_vendor_ai_writer:one-time-password@veyviz-tenants-redis-publisher.tail4507f4.ts.net:16379/0',
      });

      expect(result.data).toEqual(
        expect.objectContaining({
          status: 'passed',
          reasonCode: 'redis_publisher_canary_ping_passed',
          customerVisibleWrite: false,
        }),
      );
      expect(Redis).toHaveBeenCalledWith(
        'rediss://redis_vendor_ai_writer:one-time-password@10.53.13.209:6379/0',
        expect.objectContaining({
          tls: expect.objectContaining({
            ca: expect.stringContaining('BEGIN CERTIFICATE'),
            servername: 'redis-publisher-gateway',
          }),
        }),
      );
      expect(redisClient.connect).toHaveBeenCalled();
      expect(redisClient.ping).toHaveBeenCalled();
      expect(redisClient.disconnect).toHaveBeenCalled();
    } finally {
      for (const [key, value] of Object.entries(original)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('rejects a temporary Redis canary URL for a different publisher before connecting', async () => {
    const original = {
      REDIS_PUBLISHER_DATA_PLANE_ACTIVE: process.env.REDIS_PUBLISHER_DATA_PLANE_ACTIVE,
      REDIS_PUBLISHER_GATEWAY_REACHABLE: process.env.REDIS_PUBLISHER_GATEWAY_REACHABLE,
      REDIS_PUBLISHER_ACL_STATUS: process.env.REDIS_PUBLISHER_ACL_STATUS,
    };
    process.env.REDIS_PUBLISHER_DATA_PLANE_ACTIVE = 'true';
    process.env.REDIS_PUBLISHER_GATEWAY_REACHABLE = 'true';
    process.env.REDIS_PUBLISHER_ACL_STATUS = 'applied';
    try {
      const existing = {
        tenantId: 'demo',
        publisherId: 'vendor-ai',
        displayName: 'Vendor AI',
        status: 'active',
        username: 'redis_vendor_ai_writer',
        passwordSha256Hex: 'a'.repeat(64),
        allowedStreams: ['analytics:lnpr'],
        allowedCommands: ['+xadd', '+ping', '+hello'],
        redisDb: 0,
      };
      const model = {
        findOne: jest.fn().mockReturnValue(leanExecResult(existing)),
      };
      const service = new RedisPublisherAccessService(model as never, audit as never);

      await expect(
        service.runCanary('demo', 'vendor-ai', {
          redisUrl: 'rediss://redis_other_writer:secret@example.test:16379/0',
        }),
      ).rejects.toThrow(BadRequestException);
      expect(Redis).not.toHaveBeenCalled();
    } finally {
      for (const [key, value] of Object.entries(original)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it('returns an empty bridge registry when no active publisher exists', async () => {
    const model = {
      find: jest.fn().mockReturnValue(
        sortLeanExecResult([
          {
            tenantId: 'demo',
            publisherId: 'revoked-ai',
            displayName: 'Revoked AI',
            status: 'revoked',
            username: 'redis_revoked_ai_writer',
            passwordSha256Hex: 'c'.repeat(64),
            allowedStreams: ['img:stream'],
            allowedCommands: ['+xadd', '+ping', '+hello'],
            redisDb: 0,
          },
        ]),
      ),
    };
    const service = new RedisPublisherAccessService(model as never, audit as never);

    const result = await service.buildRuntimeRegistry();

    expect(result.data).toEqual({
      aclFragment: '',
      revision: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      publishers: [],
    });
  });

  it('returns the public Redis CA certificate without private key material', async () => {
    const originalPath = process.env.REDIS_EXTERNAL_CA_CERT_FILE;
    const originalFilename = process.env.REDIS_EXTERNAL_CA_CERT_FILENAME;
    const tempDir = await mkdtemp(join(tmpdir(), 'veyviz-redis-ca-'));
    const caPath = join(tempDir, 'internal-http-ca.crt');
    await writeFile(
      caPath,
      '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----\n',
      'utf8',
    );
    process.env.REDIS_EXTERNAL_CA_CERT_FILE = caPath;
    process.env.REDIS_EXTERNAL_CA_CERT_FILENAME = 'veyviz-redis-ca.crt';
    try {
      const service = new RedisPublisherAccessService({} as never, audit as never);

      const result = await service.getCaCertificate('demo');

      expect(result.data).toEqual(
        expect.objectContaining({
          filename: 'veyviz-redis-ca.crt',
          pem: '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----\n',
          sha256Hex: expect.stringMatching(/^[a-f0-9]{64}$/),
        }),
      );
      expect(result.data.pem).not.toMatch(/PRIVATE KEY/);
    } finally {
      if (originalPath === undefined) delete process.env.REDIS_EXTERNAL_CA_CERT_FILE;
      else process.env.REDIS_EXTERNAL_CA_CERT_FILE = originalPath;
      if (originalFilename === undefined) delete process.env.REDIS_EXTERNAL_CA_CERT_FILENAME;
      else process.env.REDIS_EXTERNAL_CA_CERT_FILENAME = originalFilename;
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('rejects Redis CA certificate files that contain private keys', async () => {
    const originalPath = process.env.REDIS_EXTERNAL_CA_CERT_FILE;
    const tempDir = await mkdtemp(join(tmpdir(), 'veyviz-redis-ca-'));
    const caPath = join(tempDir, 'bad-ca.crt');
    await writeFile(
      caPath,
      [
        '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----\n-----BEGIN ',
        'PRIVATE KEY-----\nsecret\n-----END PRIVATE KEY-----\n',
      ].join(''),
      'utf8',
    );
    process.env.REDIS_EXTERNAL_CA_CERT_FILE = caPath;
    try {
      const service = new RedisPublisherAccessService({} as never, audit as never);

      await expect(service.getCaCertificate('demo')).rejects.toThrow(BadRequestException);
    } finally {
      if (originalPath === undefined) delete process.env.REDIS_EXTERNAL_CA_CERT_FILE;
      else process.env.REDIS_EXTERNAL_CA_CERT_FILE = originalPath;
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('revokes and reactivates publisher access without changing the password hash', async () => {
    const existing = {
      tenantId: 'demo',
      publisherId: 'vendor-ai',
      displayName: 'Vendor AI',
      status: 'active',
      username: 'redis_vendor_ai_writer',
      passwordSha256Hex: 'd'.repeat(64),
      allowedStreams: ['img:stream'],
      allowedCommands: ['+xadd', '+ping', '+hello'],
      redisDb: 0,
    };
    const updates: Array<Record<string, unknown>> = [];
    const model = {
      findOne: jest.fn().mockReturnValue(leanExecResult(existing)),
      findOneAndUpdate: jest.fn().mockImplementation((_filter, patch) => {
        updates.push(patch);
        return leanExecResult({
          ...existing,
          ...patch.$set,
        });
      }),
    };
    const service = new RedisPublisherAccessService(model as never, audit as never);

    const revoked = await service.revoke('demo', 'vendor-ai', 'admin-user');
    const reactivated = await service.reactivate('demo', 'vendor-ai', 'admin-user');

    expect(revoked.data.status).toBe('revoked');
    expect(reactivated.data.status).toBe('active');
    expect(updates[0]).toEqual(
      expect.objectContaining({
        $set: expect.objectContaining({
          status: 'revoked',
          revokedBy: 'admin-user',
        }),
      }),
    );
    expect(updates[1]).toEqual(
      expect.objectContaining({
        $set: expect.objectContaining({ status: 'active' }),
        $unset: { revokedAt: '', revokedBy: '' },
      }),
    );
    expect(JSON.stringify(updates)).not.toContain('shown-once');
  });
});
