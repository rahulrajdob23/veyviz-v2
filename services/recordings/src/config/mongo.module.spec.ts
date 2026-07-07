import { ConfigService } from '@nestjs/config';
import { resolveRecordingsMongoConnectionOptions } from './mongo.module';

type Env = NodeJS.ProcessEnv;
type ReadFileMap = Record<string, string>;

const LEGACY_DEFAULT_MONGO_URI = ['mongodb://mongo:27017', 'veyviz'].join('/');

function createConfigService(values: Record<string, string | undefined> = {}) {
  return {
    get: jest.fn((key: string) => values[key]),
  } as unknown as ConfigService;
}

function createReadFile(files: ReadFileMap = {}) {
  return jest.fn((filePath: string) => {
    const value = files[filePath];
    if (value === undefined) {
      throw new Error(`Unexpected file read: ${filePath}`);
    }
    return value;
  });
}

function resolveWithEnv(env: Env, files: ReadFileMap = {}) {
  return resolveRecordingsMongoConnectionOptions(createConfigService(), env, createReadFile(files));
}

function productionOptInEnv(overrides: Env = {}): Env {
  return {
    RECORDINGS_DATABASE_CONFIG_OPT_IN: 'true',
    NODE_ENV: 'production',
    RECORDINGS_DATABASE_ISOLATION_MODE: 'logical-db-per-service',
    RECORDINGS_DATABASE_CLUSTER_REF: 'shared-managed-mongodb',
    RECORDINGS_MONGO_URI_FILE: '/run/recordings-mongo-uri',
    RECORDINGS_MONGO_DB: 'veyviz_recordings',
    RECORDINGS_MONGO_USER: 'veyviz_recordings_app',
    RECORDINGS_MONGO_PASSWORD_FILE: '/run/recordings-mongo-password',
    ...overrides,
  };
}

describe('resolveRecordingsMongoConnectionOptions', () => {
  it('uses legacy fallback when opt-in is absent', () => {
    expect(resolveWithEnv({})).toEqual({
      uri: LEGACY_DEFAULT_MONGO_URI,
      dbName: 'veyviz',
    });
  });

  it('uses legacy global file and DB env when opt-in is absent', () => {
    expect(
      resolveWithEnv(
        {
          MONGO_URI_FILE: '/run/legacy-mongo-uri',
          MONGO_URI: 'mongodb://legacy-inline.example.invalid/ignored',
          MONGO_DB: 'legacy_recordings',
        },
        {
          '/run/legacy-mongo-uri': 'mongodb://legacy-file.example.invalid/veyviz',
        },
      ),
    ).toEqual({
      uri: 'mongodb://legacy-file.example.invalid/veyviz',
      dbName: 'legacy_recordings',
    });
  });

  it('supports RECORDINGS_MONGO_URI_FILE in opt-in mode', () => {
    expect(
      resolveWithEnv(productionOptInEnv(), {
        '/run/recordings-mongo-uri': 'mongodb://recordings-file.example.invalid/veyviz_recordings',
        '/run/recordings-mongo-password': 'recordings-password',
      }),
    ).toEqual({
      uri: 'mongodb://veyviz_recordings_app:recordings-password@recordings-file.example.invalid/veyviz_recordings',
      dbName: 'veyviz_recordings',
    });
  });

  it('supports inline RECORDINGS_MONGO_URI alternative in opt-in mode', () => {
    expect(
      resolveWithEnv(
        productionOptInEnv({
          RECORDINGS_MONGO_URI_FILE: undefined,
          RECORDINGS_MONGO_URI: 'mongodb+srv://recordings.example.invalid/placeholder',
        }),
        {
          '/run/recordings-mongo-password': 'recordings-password',
        },
      ),
    ).toEqual({
      uri: 'mongodb+srv://veyviz_recordings_app:recordings-password@recordings.example.invalid/placeholder',
      dbName: 'veyviz_recordings',
    });
  });

  it('encodes mounted least-privilege credentials in opt-in mode', () => {
    expect(
      resolveWithEnv(productionOptInEnv(), {
        '/run/recordings-mongo-uri': 'mongodb://recordings-file.example.invalid/veyviz_recordings',
        '/run/recordings-mongo-password': 'recordings password:/#',
      }),
    ).toEqual({
      uri: 'mongodb://veyviz_recordings_app:recordings%20password%3A%2F%23@recordings-file.example.invalid/veyviz_recordings',
      dbName: 'veyviz_recordings',
    });
  });

  it('rejects missing opt-in connection URI configuration', () => {
    expect(() =>
      resolveWithEnv(
        productionOptInEnv({
          RECORDINGS_MONGO_URI_FILE: undefined,
          RECORDINGS_MONGO_URI: undefined,
        }),
      ),
    ).toThrow(/RECORDINGS database configuration is invalid:.*RECORDINGS_MONGO_URI_FILE/s);
  });

  it('rejects empty mounted least-privilege password in opt-in mode', () => {
    expect(() =>
      resolveWithEnv(productionOptInEnv(), {
        '/run/recordings-mongo-uri': 'mongodb://recordings-file.example.invalid/veyviz_recordings',
        '/run/recordings-mongo-password': '   ',
      }),
    ).toThrow(/RECORDINGS database password secret is empty or unavailable/);
  });

  it('rejects development shared-dev-database without allow flag', () => {
    expect(() =>
      resolveWithEnv({
        RECORDINGS_DATABASE_CONFIG_OPT_IN: 'true',
        NODE_ENV: 'development',
        RECORDINGS_DATABASE_ISOLATION_MODE: 'shared-dev-database',
      }),
    ).toThrow(/ALLOW_SHARED_DEV_DATABASE/);
  });

  it('falls back to legacy config for allowed development shared-dev-database', () => {
    expect(
      resolveWithEnv({
        RECORDINGS_DATABASE_CONFIG_OPT_IN: 'true',
        NODE_ENV: 'development',
        RECORDINGS_DATABASE_ISOLATION_MODE: 'shared-dev-database',
        ALLOW_SHARED_DEV_DATABASE: 'true',
        MONGO_DB: 'legacy_recordings',
        MONGO_URI: 'mongodb://legacy.example.invalid/veyviz',
      }),
    ).toEqual({
      uri: 'mongodb://legacy.example.invalid/veyviz',
      dbName: 'legacy_recordings',
    });
  });

  it('rejects production shared-dev-database even when allow flag is set', () => {
    expect(() =>
      resolveWithEnv({
        RECORDINGS_DATABASE_CONFIG_OPT_IN: 'true',
        NODE_ENV: 'production',
        RECORDINGS_DATABASE_ISOLATION_MODE: 'shared-dev-database',
        ALLOW_SHARED_DEV_DATABASE: 'true',
      }),
    ).toThrow(/shared-dev-database is not allowed in production/);
  });

  it('applies global shared-dev-database and rejects it in production', () => {
    expect(() =>
      resolveWithEnv({
        RECORDINGS_DATABASE_CONFIG_OPT_IN: 'true',
        NODE_ENV: 'production',
        VEYVIZ_DATABASE_ISOLATION_MODE: 'shared-dev-database',
      }),
    ).toThrow(/shared-dev-database is not allowed in production/);
  });

  it('lets service-specific isolation override global isolation', () => {
    expect(
      resolveWithEnv(
        productionOptInEnv({
          VEYVIZ_DATABASE_ISOLATION_MODE: 'shared-dev-database',
          RECORDINGS_MONGO_URI_FILE: undefined,
          RECORDINGS_MONGO_URI: 'mongodb+srv://recordings.example.invalid/placeholder',
        }),
        {
          '/run/recordings-mongo-password': 'recordings-password',
        },
      ),
    ).toEqual({
      uri: 'mongodb+srv://veyviz_recordings_app:recordings-password@recordings.example.invalid/placeholder',
      dbName: 'veyviz_recordings',
    });
  });
});
