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
const REPORTS_DATABASE_CONFIG_OPT_IN_ENV = 'REPORTS_DATABASE_CONFIG_OPT_IN';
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

export function resolveReportsMongoConnectionOptions(
  configService: ConfigService,
  env: NodeJS.ProcessEnv = process.env,
  readFile: ReadFile = (filePath) => readFileSync(filePath, 'utf8'),
) {
  if (!isTruthyEnvFlag(env[REPORTS_DATABASE_CONFIG_OPT_IN_ENV])) {
    return resolveLegacyReportsMongoConnectionOptions(configService, env, readFile);
  }

  return resolveOptInReportsMongoConnectionOptions(configService, env, readFile);
}

function resolveLegacyReportsMongoConnectionOptions(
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

function resolveOptInReportsMongoConnectionOptions(
  configService: ConfigService,
  env: NodeJS.ProcessEnv,
  readFile: ReadFile,
) {
  const schema = requireServiceDatabaseConfigSchema('reports');
  const validationEnv = {
    ...env,
    REPORTS_DATABASE_ISOLATION_MODE: configValue(
      configService,
      env,
      'REPORTS_DATABASE_ISOLATION_MODE',
    ),
    REPORTS_DATABASE_CLUSTER_REF: configValue(configService, env, 'REPORTS_DATABASE_CLUSTER_REF'),
    REPORTS_MONGO_URI: configValue(configService, env, 'REPORTS_MONGO_URI'),
    REPORTS_MONGO_URI_FILE: configValue(configService, env, 'REPORTS_MONGO_URI_FILE'),
    REPORTS_MONGO_DB: configValue(configService, env, 'REPORTS_MONGO_DB'),
    REPORTS_MONGO_USER: configValue(configService, env, 'REPORTS_MONGO_USER'),
    REPORTS_MONGO_PASSWORD: configValue(configService, env, 'REPORTS_MONGO_PASSWORD'),
    REPORTS_MONGO_PASSWORD_FILE: configValue(configService, env, 'REPORTS_MONGO_PASSWORD_FILE'),
    REPORTS_MONGO_TLS_MODE: configValue(configService, env, 'REPORTS_MONGO_TLS_MODE'),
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
      `REPORTS database configuration is invalid: ${issues
        .map((issue) => `${issue.envKey}: ${issue.message}`)
        .join('; ')}`,
    );
  }

  const serviceIsolation = validationEnv.REPORTS_DATABASE_ISOLATION_MODE?.trim();
  const globalIsolation = validationEnv.VEYVIZ_DATABASE_ISOLATION_MODE?.trim();
  const usingAllowedSharedDevelopmentDatabase =
    runtimeEnvironment !== 'production' &&
    allowSharedDevelopmentDatabase &&
    (serviceIsolation === SHARED_DEV_DATABASE_ISOLATION ||
      (!serviceIsolation && globalIsolation === SHARED_DEV_DATABASE_ISOLATION));

  if (usingAllowedSharedDevelopmentDatabase) {
    return resolveLegacyReportsMongoConnectionOptions(configService, env, readFile);
  }

  const uri =
    resolveSecretEnvValue({
      env: validationEnv,
      fileKeys: ['REPORTS_MONGO_URI_FILE'],
      valueKeys: ['REPORTS_MONGO_URI'],
      readFile,
    }) || DEFAULT_URI;

  const dbName = validationEnv.REPORTS_MONGO_DB ?? schema.logicalDatabaseName;

  return { uri, dbName };
}

@Module({
  imports: [
    MongooseModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        return resolveReportsMongoConnectionOptions(configService);
      },
    }),
  ],
  exports: [MongooseModule],
})
export class MongoModule {}
