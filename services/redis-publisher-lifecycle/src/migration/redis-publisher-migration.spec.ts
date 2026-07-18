import {
  migrateRedisPublisherAccess,
  type RedisPublisherMigrationDocument,
} from './redis-publisher-migration';

class MemoryCollection {
  constructor(readonly rows: RedisPublisherMigrationDocument[]) {}
  find() {
    return { toArray: async () => this.rows.map((row) => structuredClone(row)) };
  }
  async findOne(filter: Record<string, unknown>) {
    return this.rows.find((row) => row._id === filter._id) ?? null;
  }
  async insertOne(document: RedisPublisherMigrationDocument) {
    this.rows.push(structuredClone(document));
  }
}

describe('Redis publisher lifecycle migration', () => {
  it('copies tenant-scoped rows and proves idempotent digest readback', async () => {
    const source = new MemoryCollection([
      {
        _id: 'a',
        tenantId: 'kgf',
        publisherId: 'one',
        username: 'redis_kgf_one_writer',
        status: 'active',
      },
      {
        _id: 'b',
        tenantId: 'pukalakkatt',
        publisherId: 'two',
        username: 'redis_pukalakkatt_two_writer',
        status: 'revoked',
      },
    ]);
    const target = new MemoryCollection([]);
    const first = await migrateRedisPublisherAccess(source, target);
    expect(first).toMatchObject({ sourceCount: 2, insertedCount: 2, tenantCount: 2 });
    expect(first.sourceDigest).toBe(first.targetReadbackDigest);
    const second = await migrateRedisPublisherAccess(source, target);
    expect(second).toMatchObject({ insertedCount: 0, existingCount: 2 });
  });

  it('rejects tenantless source rows before writing', async () => {
    const source = new MemoryCollection([{ _id: 'a', publisherId: 'one', username: 'redis_one' }]);
    const target = new MemoryCollection([]);
    await expect(migrateRedisPublisherAccess(source, target)).rejects.toThrow('tenantless');
    expect(target.rows).toHaveLength(0);
  });

  it('fails closed when an existing target row diverges', async () => {
    const source = new MemoryCollection([
      { _id: 'a', tenantId: 'kgf', publisherId: 'one', username: 'redis_one' },
    ]);
    const target = new MemoryCollection([
      { _id: 'a', tenantId: 'other-tenant', publisherId: 'one', username: 'redis_one' },
    ]);
    await expect(migrateRedisPublisherAccess(source, target)).rejects.toThrow('diverges');
  });

  it('rejects duplicate Redis ACL usernames across tenants', async () => {
    const source = new MemoryCollection([
      { _id: 'a', tenantId: 'kgf', publisherId: 'same', username: 'redis_same_writer' },
      {
        _id: 'b',
        tenantId: 'pukalakkatt',
        publisherId: 'same',
        username: 'redis_same_writer',
      },
    ]);
    await expect(migrateRedisPublisherAccess(source, new MemoryCollection([]))).rejects.toThrow(
      'duplicate global Redis ACL username',
    );
  });
});
