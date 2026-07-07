import { ConfigService } from '@nestjs/config';
import { resolveReportsMongoConnectionOptions } from './mongo.module';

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
  return resolveReportsMongoConnectionOptions(createConfigService(), env, createReadFile(files));
}

function productionOptInEnv(overrides: Env = {}): Env {
  return {
    REPORTS_DATABASE_CONFIG_OPT_IN: 'true',
    NODE_ENV: 'production',
    REPORTS_DATABASE_ISOLATION_MODE: 'logical-db-per-service',
    REPORTS_DATABASE_CLUSTER_REF: 'shared-managed-mongodb',
    REPORTS_MONGO_URI_FILE: '/run/reports-mongo-uri',
    REPORTS_MONGO_DB: 'veyviz_reports',
    REPORTS_MONGO_USER: 'veyviz_reports_app',
    REPORTS_MONGO_PASSWORD_FILE: '/run/reports-mongo-password',
    ...overrides,
  };
}

describe('resolveReportsMongoConnectionOptions', () => {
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
          MONGO_DB: 'legacy_reports',
        },
        {
          '/run/legacy-mongo-uri': 'mongodb://legacy-file.example.invalid/veyviz',
        },
      ),
    ).toEqual({
      uri: 'mongodb://legacy-file.example.invalid/veyviz',
      dbName: 'legacy_reports',
    });
  });

  it('supports REPORTS_MONGO_URI_FILE in opt-in mode', () => {
    expect(
      resolveWithEnv(productionOptInEnv(), {
        '/run/reports-mongo-uri': 'mongodb://reports-file.example.invalid/veyviz_reports',
      }),
    ).toEqual({
      uri: 'mongodb://reports-file.example.invalid/veyviz_reports',
      dbName: 'veyviz_reports',
    });
  });

  it('supports inline REPORTS_MONGO_URI alternative in opt-in mode', () => {
    expect(
      resolveWithEnv(
        productionOptInEnv({
          REPORTS_MONGO_URI_FILE: undefined,
          REPORTS_MONGO_URI: 'mongodb+srv://reports.example.invalid/placeholder',
        }),
      ),
    ).toEqual({
      uri: 'mongodb+srv://reports.example.invalid/placeholder',
      dbName: 'veyviz_reports',
    });
  });

  it('rejects missing opt-in connection URI configuration', () => {
    expect(() =>
      resolveWithEnv(
        productionOptInEnv({
          REPORTS_MONGO_URI_FILE: undefined,
          REPORTS_MONGO_URI: undefined,
        }),
      ),
    ).toThrow(/REPORTS database configuration is invalid:.*REPORTS_MONGO_URI_FILE/s);
  });

  it('rejects development shared-dev-database without allow flag', () => {
    expect(() =>
      resolveWithEnv({
        REPORTS_DATABASE_CONFIG_OPT_IN: 'true',
        NODE_ENV: 'development',
        REPORTS_DATABASE_ISOLATION_MODE: 'shared-dev-database',
      }),
    ).toThrow(/ALLOW_SHARED_DEV_DATABASE/);
  });

  it('falls back to legacy config for allowed development shared-dev-database', () => {
    expect(
      resolveWithEnv({
        REPORTS_DATABASE_CONFIG_OPT_IN: 'true',
        NODE_ENV: 'development',
        REPORTS_DATABASE_ISOLATION_MODE: 'shared-dev-database',
        ALLOW_SHARED_DEV_DATABASE: 'true',
        MONGO_DB: 'legacy_reports',
        MONGO_URI: 'mongodb://legacy.example.invalid/veyviz',
      }),
    ).toEqual({
      uri: 'mongodb://legacy.example.invalid/veyviz',
      dbName: 'legacy_reports',
    });
  });

  it('rejects production shared-dev-database even when allow flag is set', () => {
    expect(() =>
      resolveWithEnv({
        REPORTS_DATABASE_CONFIG_OPT_IN: 'true',
        NODE_ENV: 'production',
        REPORTS_DATABASE_ISOLATION_MODE: 'shared-dev-database',
        ALLOW_SHARED_DEV_DATABASE: 'true',
      }),
    ).toThrow(/shared-dev-database is not allowed in production/);
  });

  it('applies global shared-dev-database and rejects it in production', () => {
    expect(() =>
      resolveWithEnv({
        REPORTS_DATABASE_CONFIG_OPT_IN: 'true',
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
          REPORTS_MONGO_URI_FILE: undefined,
          REPORTS_MONGO_URI: 'mongodb+srv://reports.example.invalid/placeholder',
        }),
      ),
    ).toEqual({
      uri: 'mongodb+srv://reports.example.invalid/placeholder',
      dbName: 'veyviz_reports',
    });
  });
});
