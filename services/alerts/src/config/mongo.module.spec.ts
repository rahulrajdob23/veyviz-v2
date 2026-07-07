import { ConfigService } from '@nestjs/config';
import { resolveAlertsMongoDatabase } from './mongo.module';

describe('resolveAlertsMongoDatabase', () => {
  const previousMongoDb = process.env.MONGO_DB;
  const previousMongoDatabase = process.env.MONGO_DATABASE;

  afterEach(() => {
    if (previousMongoDb === undefined) {
      delete process.env.MONGO_DB;
    } else {
      process.env.MONGO_DB = previousMongoDb;
    }
    if (previousMongoDatabase === undefined) {
      delete process.env.MONGO_DATABASE;
    } else {
      process.env.MONGO_DATABASE = previousMongoDatabase;
    }
  });

  it('uses the GKE MONGO_DATABASE value when MONGO_DB is not set', () => {
    delete process.env.MONGO_DB;
    process.env.MONGO_DATABASE = 'veyviz_prod_alerts';

    const configService = {
      get: jest.fn((key: string) =>
        key === 'MONGO_DATABASE' ? 'veyviz_prod_alerts' : undefined,
      ),
    } as unknown as ConfigService;

    expect(resolveAlertsMongoDatabase(configService)).toBe(
      'veyviz_prod_alerts',
    );
  });

  it('keeps MONGO_DB precedence for existing deployments', () => {
    process.env.MONGO_DB = 'legacy_alerts';
    process.env.MONGO_DATABASE = 'veyviz_prod_alerts';

    const configService = {
      get: jest.fn(() => undefined),
    } as unknown as ConfigService;

    expect(resolveAlertsMongoDatabase(configService)).toBe('legacy_alerts');
  });
});
