import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter } from 'node:events';
import {
  reportMongoIndexBuildFailures,
  resolveAlertsMongoConnection,
} from './mongo.module';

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

describe('reportMongoIndexBuildFailures', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('reports an index build MongoDB refused, naming the index and the reason', () => {
    // Without this listener mongoose discards the refusal entirely, so a changed
    // TTL is declined and the pod still reports healthy with nothing in the logs.
    const logged: string[] = [];
    jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation((message: unknown) => {
        logged.push(String(message));
      });

    const schema = new EventEmitter();
    const connection = {
      plugin: (apply: (schema: EventEmitter) => void) => {
        apply(schema);
        return connection;
      },
    };
    reportMongoIndexBuildFailures(connection as never);

    const model = Object.assign(new EventEmitter(), {
      collection: { name: 'notification_delivery_jobs' },
    });
    schema.emit('init', model);

    model.emit(
      'index-single-done',
      undefined,
      { expiresAt: 1 },
      { name: 'delivery_job_expires_ttl' },
    );
    expect(logged).toEqual([]);

    model.emit(
      'index-single-done',
      new Error(
        'Index already exists with a different name: delivery_job_expires_ttl',
      ),
      { expiresAt: 1 },
      { name: 'delivery_job_expires_ttl' },
    );

    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain('notification_delivery_jobs');
    expect(logged[0]).toContain('delivery_job_expires_ttl');
    expect(logged[0]).toContain('Index already exists with a different name');
  });
});
