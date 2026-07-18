import { ConfigService } from '@nestjs/config';
import { resolveRecordingsMongoConnectionOptions } from './mongo.module';

const config = { get: jest.fn(() => undefined) } as unknown as ConfigService;

describe('resolveRecordingsMongoConnectionOptions', () => {
  it('reads the mounted Recordings authority URI', () => {
    expect(
      resolveRecordingsMongoConnectionOptions(
        config,
        {
          NODE_ENV: 'production',
          RECORDINGS_MONGO_URI_FILE: '/run/recordings-uri',
          RECORDINGS_MONGO_DB: 'veyviz_prod_recordings',
          MONGO_URI: 'mongodb://shared.example/veyviz',
        },
        () => 'mongodb://recordings.example/veyviz_prod_recordings',
      ),
    ).toEqual({
      uri: 'mongodb://recordings.example/veyviz_prod_recordings',
      dbName: 'veyviz_prod_recordings',
    });
  });

  it('rejects generic shared fallback in production', () => {
    expect(() =>
      resolveRecordingsMongoConnectionOptions(config, {
        NODE_ENV: 'production',
        MONGO_URI: 'mongodb://shared.example/veyviz',
      }),
    ).toThrow(/Generic MONGO_URI fallback is forbidden/);
  });

  it('uses a service-owned local database outside production', () => {
    expect(resolveRecordingsMongoConnectionOptions(config, { NODE_ENV: 'test' })).toEqual({
      uri: 'mongodb://mongo:27017/veyviz_prod_recordings',
      dbName: 'veyviz_prod_recordings',
    });
  });
});
