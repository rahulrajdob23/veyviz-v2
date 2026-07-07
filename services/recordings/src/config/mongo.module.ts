import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import {
  requireServiceDatabaseConfigSchema,
  validateServiceDatabaseConfigEnvironment,
} from '@veyviz/data-authority';
import { resolveSecretEnvValue } from '@veyviz/shared';
import { readFileSync } from 'node:fs';

const DEFAULT_URI = 'mongodb://mongo:27017/veyviz';
const RECORDINGS_DATABASE_CONFIG_OPT_IN_ENV = 'RECORDINGS_DATABASE_CONFIG_OPT_IN';
const SHARED_DEV_DATABASE_ISOLATION = 'shared-dev-database';

type ReadFile = (filePath: string) => string;

function isTruthyEnvFlag(value?: string) {
  const normalized = value?.trim().toLowerCase();
  return normalized === '1' || normalized === 'true' || normalized === 'yes' || normalized === 'on';
}

function runtimeEnvironmentFromEnv(env: NodeJS.ProcessEnv) {
  const nodeEnv = env.NODE_ENV?.trim().toLowerCase();
  if (nodeEnv === 'production') return 'production';
  if (nodeEnv === 'test') return 'test';
  return 'development';
}

function configValue(configService: ConfigService, env: NodeJS.ProcessEnv, key: string) {
  return configService.get<string>(key) ?? env[key];
}

function withMongoCredentials(uri: string, username: string | undefined, password: string) {
  const cleanUsername = username?.trim();
  if (!cleanUsername) return uri;
  if (!password) {
    throw new Error('RECORDINGS database password secret is empty or unavailable.');
  }

  const parsed = new URL(uri);
  parsed.username = cleanUsername;
  parsed.password = password;
  return parsed.toString();
}

export function resolveRecordingsMongoConnectionOptions(
  configService: ConfigService,
  env: NodeJS.ProcessEnv = process.env,
  readFile: ReadFile = (filePath) => readFileSync(filePath, 'utf8'),
): { uri: string; dbName: string } {
  if (!isTruthyEnvFlag(env[RECORDINGS_DATABASE_CONFIG_OPT_IN_ENV])) {
    return resolveLegacyRecordingsMongoConnectionOptions(configService, env, readFile);
  }

  return resolveOptInRecordingsMongoConnectionOptions(configService, env, readFile);
}

function resolveLegacyRecordingsMongoConnectionOptions(
  configService: ConfigService,
  env: NodeJS.ProcessEnv,
  readFile: ReadFile,
) {
  const uri =
    resolveSecretEnvValue({
      env: {
        ...env,
        MONGO_URI: configService.get<string>('MONGO_URI') ?? env.MONGO_URI,
        MONGO_URI_FILE: configService.get<string>('MONGO_URI_FILE') ?? env.MONGO_URI_FILE,
      },
      fileKeys: ['MONGO_URI_FILE'],
      valueKeys: ['MONGO_URI'],
      readFile,
    }) || DEFAULT_URI;
  const dbName = configService.get<string>('MONGO_DB') ?? env.MONGO_DB ?? 'veyviz';

  return { uri, dbName };
}

function resolveOptInRecordingsMongoConnectionOptions(
  configService: ConfigService,
  env: NodeJS.ProcessEnv,
  readFile: ReadFile,
) {
  const schema = requireServiceDatabaseConfigSchema('recordings');
  const validationEnv = {
    ...env,
    RECORDINGS_DATABASE_ISOLATION_MODE: configValue(
      configService,
      env,
      'RECORDINGS_DATABASE_ISOLATION_MODE',
    ),
    RECORDINGS_DATABASE_CLUSTER_REF: configValue(
      configService,
      env,
      'RECORDINGS_DATABASE_CLUSTER_REF',
    ),
    RECORDINGS_MONGO_URI: configValue(configService, env, 'RECORDINGS_MONGO_URI'),
    RECORDINGS_MONGO_URI_FILE: configValue(configService, env, 'RECORDINGS_MONGO_URI_FILE'),
    RECORDINGS_MONGO_DB: configValue(configService, env, 'RECORDINGS_MONGO_DB'),
    RECORDINGS_MONGO_USER: configValue(configService, env, 'RECORDINGS_MONGO_USER'),
    RECORDINGS_MONGO_PASSWORD: configValue(configService, env, 'RECORDINGS_MONGO_PASSWORD'),
    RECORDINGS_MONGO_PASSWORD_FILE: configValue(
      configService,
      env,
      'RECORDINGS_MONGO_PASSWORD_FILE',
    ),
    RECORDINGS_MONGO_TLS_MODE: configValue(configService, env, 'RECORDINGS_MONGO_TLS_MODE'),
    VEYVIZ_DATABASE_ISOLATION_MODE: configValue(
      configService,
      env,
      'VEYVIZ_DATABASE_ISOLATION_MODE',
    ),
    ALLOW_SHARED_DEV_DATABASE: configValue(configService, env, 'ALLOW_SHARED_DEV_DATABASE'),
    NODE_ENV: configValue(configService, env, 'NODE_ENV'),
  };

  const runtimeEnvironment = runtimeEnvironmentFromEnv(env);
  const allowSharedDevelopmentDatabase = isTruthyEnvFlag(validationEnv.ALLOW_SHARED_DEV_DATABASE);
  const issues = validateServiceDatabaseConfigEnvironment(schema, validationEnv, {
    runtimeEnvironment,
    allowSharedDevelopmentDatabase,
  });

  if (issues.length) {
    throw new Error(
      `RECORDINGS database configuration is invalid: ${issues
        .map((issue) => `${issue.envKey}: ${issue.message}`)
        .join('; ')}`,
    );
  }

  const serviceIsolation = validationEnv.RECORDINGS_DATABASE_ISOLATION_MODE?.trim();
  const globalIsolation = validationEnv.VEYVIZ_DATABASE_ISOLATION_MODE?.trim();
  const usingAllowedSharedDevelopmentDatabase =
    runtimeEnvironment !== 'production' &&
    allowSharedDevelopmentDatabase &&
    (serviceIsolation === SHARED_DEV_DATABASE_ISOLATION ||
      (!serviceIsolation && globalIsolation === SHARED_DEV_DATABASE_ISOLATION));

  if (usingAllowedSharedDevelopmentDatabase) {
    return resolveLegacyRecordingsMongoConnectionOptions(configService, env, readFile);
  }

  const uri =
    resolveSecretEnvValue({
      env: validationEnv,
      fileKeys: ['RECORDINGS_MONGO_URI_FILE'],
      valueKeys: ['RECORDINGS_MONGO_URI'],
      readFile,
    }) || DEFAULT_URI;
  const password = resolveSecretEnvValue({
    env: validationEnv,
    fileKeys: ['RECORDINGS_MONGO_PASSWORD_FILE'],
    valueKeys: ['RECORDINGS_MONGO_PASSWORD'],
    readFile,
  });

  const dbName = validationEnv.RECORDINGS_MONGO_DB ?? schema.logicalDatabaseName;

  return {
    uri: withMongoCredentials(uri, validationEnv.RECORDINGS_MONGO_USER, password),
    dbName,
  };
}

@Module({
  imports: [
    MongooseModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        return resolveRecordingsMongoConnectionOptions(configService);
      },
    }),
  ],
  exports: [MongooseModule],
})
export class MongoModule {}
