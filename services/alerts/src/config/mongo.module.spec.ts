import { ConfigService } from '@nestjs/config';
import { resolveAlertsMongoConnection } from './mongo.module';

function config(values: Record<string, string | undefined> = {}) {
  return {
    get: jest.fn((key: string) => values[key]),
  } as unknown as ConfigService;
}

describe('resolveAlertsMongoConnection', () => {
  const previous = { ...process.env };

  afterEach(() => {
    process.env = { ...previous };
  });

  it('uses only the Alerts authority variables', () => {
    process.env.NODE_ENV = 'production';
    process.env.ALERTS_MONGO_URI =
      'mongodb://alerts.example/veyviz_prod_alerts';
    process.env.ALERTS_MONGO_DB = 'veyviz_prod_alerts';
    process.env.MONGO_URI = 'mongodb://shared.example/veyviz';

    expect(resolveAlertsMongoConnection(config())).toEqual({
      uri: 'mongodb://alerts.example/veyviz_prod_alerts',
      dbName: 'veyviz_prod_alerts',
    });
  });

  it('fails closed in production when only generic Mongo config exists', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.ALERTS_MONGO_URI;
    delete process.env.ALERTS_MONGO_URI_FILE;
    process.env.MONGO_URI = 'mongodb://shared.example/veyviz';

    expect(() => resolveAlertsMongoConnection(config())).toThrow(
      /Generic MONGO_URI fallback is forbidden/,
    );
  });
});
