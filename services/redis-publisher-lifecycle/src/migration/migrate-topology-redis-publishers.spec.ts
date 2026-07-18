import { resolveRedisPublisherMigrationConfig } from './migrate-topology-redis-publishers';

describe('Redis publisher lifecycle migration authority', () => {
  it('uses an admin-authenticated migration URI with explicit source and target databases', () => {
    const uri = 'mongodb://migration:secret@mongodb:27017/admin?authSource=admin';
    const config = resolveRedisPublisherMigrationConfig(
      {
        REDIS_PUBLISHER_MIGRATION_SOURCE_URI_FILE: '/source',
        REDIS_PUBLISHER_MIGRATION_SOURCE_DB: 'veyviz_prod_topology',
        REDIS_PUBLISHER_LIFECYCLE_MONGO_URI_FILE: '/target',
        REDIS_PUBLISHER_LIFECYCLE_MONGO_DB: 'veyviz_redis_publisher_lifecycle',
      },
      (filePath) => ({ '/source': uri, '/target': uri })[filePath] ?? '',
    );

    expect(config).toEqual({
      sourceUri: uri,
      sourceDb: 'veyviz_prod_topology',
      targetUri: uri,
      targetDb: 'veyviz_redis_publisher_lifecycle',
    });
  });

  it('rejects a migration that points source and target at the same database', () => {
    expect(() =>
      resolveRedisPublisherMigrationConfig({
        REDIS_PUBLISHER_MIGRATION_SOURCE_URI: 'mongodb://migration@mongodb/admin',
        REDIS_PUBLISHER_LIFECYCLE_MONGO_URI: 'mongodb://migration@mongodb/admin',
        REDIS_PUBLISHER_MIGRATION_SOURCE_DB: 'same',
        REDIS_PUBLISHER_LIFECYCLE_MONGO_DB: 'same',
      }),
    ).toThrow('source and target authorities must be distinct');
  });
});
