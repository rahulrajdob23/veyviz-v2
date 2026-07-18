import { ConfigService } from '@nestjs/config';
import { resolveReportsMongoConnectionOptions } from './mongo.module';

const config = { get: jest.fn(() => undefined) } as unknown as ConfigService;

describe('resolveReportsMongoConnectionOptions', () => {
  it('reads the mounted Reports authority URI', () => {
    expect(
      resolveReportsMongoConnectionOptions(
        config,
        {
          NODE_ENV: 'production',
          REPORTS_MONGO_URI_FILE: '/run/reports-uri',
          REPORTS_MONGO_DB: 'veyviz_prod_reports',
          MONGO_URI: 'mongodb://shared.example/veyviz',
        },
        () => 'mongodb://reports.example/veyviz_prod_reports',
      ),
    ).toEqual({
      uri: 'mongodb://reports.example/veyviz_prod_reports',
      dbName: 'veyviz_prod_reports',
    });
  });

  it('rejects generic shared fallback in production', () => {
    expect(() =>
      resolveReportsMongoConnectionOptions(config, {
        NODE_ENV: 'production',
        MONGO_URI: 'mongodb://shared.example/veyviz',
      }),
    ).toThrow(/Generic MONGO_URI fallback is forbidden/);
  });

  it('uses a service-owned local database outside production', () => {
    expect(resolveReportsMongoConnectionOptions(config, { NODE_ENV: 'test' })).toEqual({
      uri: 'mongodb://mongo:27017/veyviz_prod_reports',
      dbName: 'veyviz_prod_reports',
    });
  });
});
