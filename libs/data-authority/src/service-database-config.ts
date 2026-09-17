import {
  DEVELOPMENT_DATABASE_ISOLATION,
  PRODUCTION_DEFAULT_DATABASE_ISOLATION,
  SERVICE_DATABASE_AUTHORITIES,
  type DatabaseIsolationMode,
  type DatabaseProvider,
  type ServiceDatabaseAuthorityId,
} from './database-authority';

export type ServiceDatabaseRuntimeEnvironment = 'development' | 'test' | 'production';

export type ServiceDatabaseEnvValueKind =
  | 'database-isolation-mode'
  | 'cluster-ref'
  | 'connection-uri'
  | 'connection-uri-file'
  | 'connection-url'
  | 'connection-url-file'
  | 'database-name'
  | 'database-user'
  | 'password'
  | 'password-file'
  | 'tls-mode'
  | 'ssl-mode'
  | 'redis-url'
  | 'object-storage-ref';

export type ServiceDatabaseEnvKeyRequirement = {
  name: string;
  valueKind: ServiceDatabaseEnvValueKind;
  requiredIn: readonly ServiceDatabaseRuntimeEnvironment[];
  secret: boolean;
  description: string;
};

export type ServiceDatabaseTenantScopeRule = {
  tenantIdRequired: true;
  tenantIdSource: 'request-context-or-service-client-binding';
  databaseIsolationDoesNotReplaceTenantAuthorization: true;
  preservedIdentityScopes: readonly string[];
};

export type ServiceDatabaseConfigSchema = {
  serviceId: ServiceDatabaseAuthorityId;
  provider: DatabaseProvider;
  defaultIsolationMode: DatabaseIsolationMode;
  developmentIsolationMode: DatabaseIsolationMode;
  logicalDatabaseName: string;
  logicalUserName: string;
  clusterRef: string;
  requiredEnv: readonly ServiceDatabaseEnvKeyRequirement[];
  optionalEnv: readonly ServiceDatabaseEnvKeyRequirement[];
  tenantScope: ServiceDatabaseTenantScopeRule;
  startupValidationStage: 'schema-only-not-runtime-wired';
};

export type ServiceDatabaseConfigValidationOptions = {
  runtimeEnvironment: ServiceDatabaseRuntimeEnvironment;
  allowSharedDevelopmentDatabase: boolean;
};

export type ServiceDatabaseOwnershipValidationOptions = ServiceDatabaseConfigValidationOptions & {
  requireMountedSecretsInProduction: boolean;
};

export type ServiceDatabaseConfigValidationIssue = {
  serviceId: ServiceDatabaseAuthorityId;
  envKey: string;
  message: string;
};

type ProviderEnvKeys = {
  required: readonly ServiceDatabaseEnvKeyRequirement[];
  optional?: readonly ServiceDatabaseEnvKeyRequirement[];
};

export const GLOBAL_DATABASE_ISOLATION_MODE_ENV = 'VEYVIZ_DATABASE_ISOLATION_MODE';
export const ALLOW_SHARED_DEV_DATABASE_ENV = 'ALLOW_SHARED_DEV_DATABASE';

const TENANT_SCOPE_RULE: ServiceDatabaseTenantScopeRule = {
  tenantIdRequired: true,
  tenantIdSource: 'request-context-or-service-client-binding',
  databaseIsolationDoesNotReplaceTenantAuthorization: true,
  preservedIdentityScopes: [
    'tenantId',
    'service client tenant binding',
    'connector tenant binding',
    'camera ownership',
    'agent ownership',
    'zone ownership',
    'site ownership',
    'realm/cell binding',
  ],
};

const PRODUCTION_ENVIRONMENTS = ['production'] as const;
const OPTIONAL_ENVIRONMENTS = [] as const;

export const SERVICE_DATABASE_CONFIG_SERVICE_IDS = [
  'mobile-experience',
  'alerts',
  'analytics',
  'lpr',
  'operations-ledger',
  'topology',
  'device-identity',
  'runtime-config',
  'watchlist',
  'recordings',
  'reports',
  'forensics',
  'legal',
  'policy-audit',
] as const satisfies readonly ServiceDatabaseAuthorityId[];

export const SERVICE_DATABASE_CONFIG_REQUIRED_ENV_KEYS = [
  'MOBILE_EXPERIENCE_DATABASE_ISOLATION_MODE',
  'MOBILE_EXPERIENCE_DATABASE_CLUSTER_REF',
  'MOBILE_EXPERIENCE_MONGO_URI_FILE',
  'MOBILE_EXPERIENCE_MONGO_DB',
  'MOBILE_EXPERIENCE_MONGO_USER',
  'MOBILE_EXPERIENCE_MONGO_PASSWORD_FILE',
  'ALERTS_DATABASE_ISOLATION_MODE',
  'ALERTS_DATABASE_CLUSTER_REF',
  'ALERTS_MONGO_URI_FILE',
  'ALERTS_MONGO_DB',
  'ALERTS_MONGO_USER',
  'ALERTS_MONGO_PASSWORD_FILE',
  'ANALYTICS_DATABASE_ISOLATION_MODE',
  'ANALYTICS_DATABASE_CLUSTER_REF',
  'ANALYTICS_MONGO_URI_FILE',
  'ANALYTICS_MONGO_DB',
  'ANALYTICS_MONGO_USER',
  'ANALYTICS_MONGO_PASSWORD_FILE',
  'LPR_DATABASE_ISOLATION_MODE',
  'LPR_DATABASE_CLUSTER_REF',
  'LPR_MONGO_URI_FILE',
  'LPR_MONGO_DB',
  'LPR_MONGO_USER',
  'LPR_MONGO_PASSWORD_FILE',
  'OPERATIONS_LEDGER_DATABASE_ISOLATION_MODE',
  'OPERATIONS_LEDGER_DATABASE_CLUSTER_REF',
  'OPERATIONS_LEDGER_MONGO_URI_FILE',
  'OPERATIONS_LEDGER_MONGO_DB',
  'OPERATIONS_LEDGER_MONGO_USER',
  'OPERATIONS_LEDGER_MONGO_PASSWORD_FILE',
  'TOPOLOGY_DATABASE_ISOLATION_MODE',
  'TOPOLOGY_DATABASE_CLUSTER_REF',
  'TOPOLOGY_MONGO_URI_FILE',
  'TOPOLOGY_MONGO_DB',
  'TOPOLOGY_MONGO_USER',
  'TOPOLOGY_MONGO_PASSWORD_FILE',
  'DEVICE_IDENTITY_DATABASE_ISOLATION_MODE',
  'DEVICE_IDENTITY_DATABASE_CLUSTER_REF',
  'DEVICE_IDENTITY_DB_URL_FILE',
  'DEVICE_IDENTITY_DB_NAME',
  'DEVICE_IDENTITY_DB_USER',
  'DEVICE_IDENTITY_DB_PASSWORD_FILE',
  'RUNTIME_CONFIG_DATABASE_ISOLATION_MODE',
  'RUNTIME_CONFIG_DATABASE_CLUSTER_REF',
  'RUNTIME_CONFIG_MONGO_URI_FILE',
  'RUNTIME_CONFIG_MONGO_DB',
  'RUNTIME_CONFIG_MONGO_USER',
  'RUNTIME_CONFIG_MONGO_PASSWORD_FILE',
  'WATCHLIST_DATABASE_ISOLATION_MODE',
  'WATCHLIST_DATABASE_CLUSTER_REF',
  'WATCHLIST_MONGO_URI_FILE',
  'WATCHLIST_MONGO_DB',
  'WATCHLIST_MONGO_USER',
  'WATCHLIST_MONGO_PASSWORD_FILE',
  'RECORDINGS_DATABASE_ISOLATION_MODE',
  'RECORDINGS_DATABASE_CLUSTER_REF',
  'RECORDINGS_MONGO_URI_FILE',
  'RECORDINGS_MONGO_DB',
  'RECORDINGS_MONGO_USER',
  'RECORDINGS_MONGO_PASSWORD_FILE',
  'REPORTS_DATABASE_ISOLATION_MODE',
  'REPORTS_DATABASE_CLUSTER_REF',
  'REPORTS_MONGO_URI_FILE',
  'REPORTS_MONGO_DB',
  'REPORTS_MONGO_USER',
  'REPORTS_MONGO_PASSWORD_FILE',
  'FORENSICS_DATABASE_ISOLATION_MODE',
  'FORENSICS_DATABASE_CLUSTER_REF',
  'FORENSICS_DB_URL_FILE',
  'FORENSICS_DB_NAME',
  'FORENSICS_DB_USER',
  'FORENSICS_DB_PASSWORD_FILE',
  'LEGAL_DATABASE_ISOLATION_MODE',
  'LEGAL_DATABASE_CLUSTER_REF',
  'LEGAL_MONGO_URI_FILE',
  'LEGAL_MONGO_DB',
  'LEGAL_MONGO_USER',
  'LEGAL_MONGO_PASSWORD_FILE',
  'POLICY_AUDIT_DATABASE_ISOLATION_MODE',
  'POLICY_AUDIT_DATABASE_CLUSTER_REF',
  'POLICY_AUDIT_DB_URL_FILE',
  'POLICY_AUDIT_DB_NAME',
  'POLICY_AUDIT_DB_USER',
  'POLICY_AUDIT_DB_PASSWORD_FILE',
] as const;

function envKey(
  name: string,
  valueKind: ServiceDatabaseEnvValueKind,
  description: string,
  options: {
    requiredIn?: readonly ServiceDatabaseRuntimeEnvironment[];
    secret?: boolean;
  } = {},
): ServiceDatabaseEnvKeyRequirement {
  return {
    name,
    valueKind,
    requiredIn: options.requiredIn ?? PRODUCTION_ENVIRONMENTS,
    secret: options.secret ?? false,
    description,
  };
}

function optionalEnvKey(
  name: string,
  valueKind: ServiceDatabaseEnvValueKind,
  description: string,
  options: {
    secret?: boolean;
  } = {},
): ServiceDatabaseEnvKeyRequirement {
  return envKey(name, valueKind, description, {
    requiredIn: OPTIONAL_ENVIRONMENTS,
    secret: options.secret,
  });
}

function mongoEnv(prefix: string): ProviderEnvKeys {
  return {
    required: [
      envKey(
        `${prefix}_DATABASE_ISOLATION_MODE`,
        'database-isolation-mode',
        'Selected DB isolation mode.',
      ),
      envKey(
        `${prefix}_DATABASE_CLUSTER_REF`,
        'cluster-ref',
        'Operator-owned database cluster reference.',
      ),
      envKey(
        `${prefix}_MONGO_URI_FILE`,
        'connection-uri-file',
        'File path containing the Mongo URI.',
        {
          secret: true,
        },
      ),
      envKey(`${prefix}_MONGO_DB`, 'database-name', 'Service-owned Mongo database name.'),
      envKey(`${prefix}_MONGO_USER`, 'database-user', 'Least-privilege Mongo user.'),
      envKey(
        `${prefix}_MONGO_PASSWORD_FILE`,
        'password-file',
        'File path containing Mongo password.',
        {
          secret: true,
        },
      ),
    ],
    optional: [
      optionalEnvKey(`${prefix}_MONGO_URI`, 'connection-uri', 'Inline Mongo URI.', {
        secret: true,
      }),
      optionalEnvKey(`${prefix}_MONGO_PASSWORD`, 'password', 'Inline Mongo password.', {
        secret: true,
      }),
      optionalEnvKey(`${prefix}_MONGO_TLS_MODE`, 'tls-mode', 'Mongo TLS mode.'),
      optionalEnvKey(`${prefix}_REDIS_URL`, 'redis-url', 'Service-owned Redis fallback URL.', {
        secret: true,
      }),
      optionalEnvKey(
        `${prefix}_OBJECT_STORAGE_REF`,
        'object-storage-ref',
        'Service-owned object-storage fallback reference.',
      ),
    ],
  };
}

function postgresEnv(prefix: string): ProviderEnvKeys {
  return {
    required: [
      envKey(
        `${prefix}_DATABASE_ISOLATION_MODE`,
        'database-isolation-mode',
        'Selected DB isolation mode.',
      ),
      envKey(
        `${prefix}_DATABASE_CLUSTER_REF`,
        'cluster-ref',
        'Operator-owned database cluster reference.',
      ),
      envKey(
        `${prefix}_DB_URL_FILE`,
        'connection-url-file',
        'File path containing PostgreSQL URL.',
        {
          secret: true,
        },
      ),
      envKey(`${prefix}_DB_NAME`, 'database-name', 'Service-owned PostgreSQL database name.'),
      envKey(`${prefix}_DB_USER`, 'database-user', 'Least-privilege PostgreSQL user.'),
      envKey(
        `${prefix}_DB_PASSWORD_FILE`,
        'password-file',
        'File path containing PostgreSQL password.',
        {
          secret: true,
        },
      ),
    ],
    optional: [
      optionalEnvKey(`${prefix}_DB_URL`, 'connection-url', 'Inline PostgreSQL URL.', {
        secret: true,
      }),
      optionalEnvKey(`${prefix}_DB_PASSWORD`, 'password', 'Inline PostgreSQL password.', {
        secret: true,
      }),
      optionalEnvKey(`${prefix}_DB_SSLMODE`, 'ssl-mode', 'PostgreSQL TLS mode.'),
      optionalEnvKey(`${prefix}_REDIS_URL`, 'redis-url', 'Service-owned Redis fallback URL.', {
        secret: true,
      }),
      optionalEnvKey(
        `${prefix}_OBJECT_STORAGE_REF`,
        'object-storage-ref',
        'Service-owned object-storage fallback reference.',
      ),
    ],
  };
}

const SERVICE_ENV_KEYS = {
  'mobile-experience': mongoEnv('MOBILE_EXPERIENCE'),
  alerts: mongoEnv('ALERTS'),
  analytics: mongoEnv('ANALYTICS'),
  lpr: mongoEnv('LPR'),
  'operations-ledger': mongoEnv('OPERATIONS_LEDGER'),
  topology: mongoEnv('TOPOLOGY'),
  'device-identity': postgresEnv('DEVICE_IDENTITY'),
  'runtime-config': mongoEnv('RUNTIME_CONFIG'),
  watchlist: mongoEnv('WATCHLIST'),
  recordings: mongoEnv('RECORDINGS'),
  reports: mongoEnv('REPORTS'),
  forensics: postgresEnv('FORENSICS'),
  // Schema-only reference; the active Legal startup consumes its URI file and DB name,
  // not the illustrative separate user/password/cluster keys in this scaffold.
  legal: mongoEnv('LEGAL'),
  'policy-audit': postgresEnv('POLICY_AUDIT'),
  tenancy: mongoEnv('TENANCY'),
} as const satisfies Record<ServiceDatabaseAuthorityId, ProviderEnvKeys>;

export const SERVICE_DATABASE_CONFIG_SCHEMAS = SERVICE_DATABASE_AUTHORITIES.map((authority) => {
  const envKeys = SERVICE_ENV_KEYS[authority.serviceId];

  return {
    serviceId: authority.serviceId,
    provider: authority.provider,
    defaultIsolationMode: PRODUCTION_DEFAULT_DATABASE_ISOLATION,
    developmentIsolationMode: DEVELOPMENT_DATABASE_ISOLATION,
    logicalDatabaseName: authority.logicalDatabaseName,
    logicalUserName: authority.logicalUserName,
    clusterRef: authority.clusterRef,
    requiredEnv: envKeys.required,
    optionalEnv: envKeys.optional ?? [],
    tenantScope: TENANT_SCOPE_RULE,
    startupValidationStage: 'schema-only-not-runtime-wired',
  };
}) as readonly ServiceDatabaseConfigSchema[];

export type ServiceDatabaseConfigSchemaId =
  (typeof SERVICE_DATABASE_CONFIG_SCHEMAS)[number]['serviceId'];

export function getServiceDatabaseConfigSchema(
  serviceId: string,
): ServiceDatabaseConfigSchema | undefined {
  return SERVICE_DATABASE_CONFIG_SCHEMAS.find((schema) => schema.serviceId === serviceId);
}

export function requireServiceDatabaseConfigSchema(serviceId: string): ServiceDatabaseConfigSchema {
  const schema = getServiceDatabaseConfigSchema(serviceId);
  if (!schema) {
    throw new Error(`Unknown service database config schema: ${serviceId}`);
  }
  return schema;
}

export function validateServiceDatabaseConfigEnvironment(
  schema: ServiceDatabaseConfigSchema,
  env: Readonly<Record<string, string | undefined>>,
  options: ServiceDatabaseConfigValidationOptions,
): ServiceDatabaseConfigValidationIssue[] {
  const issues: ServiceDatabaseConfigValidationIssue[] = [];
  const isolationKey = `${envPrefixForService(schema.serviceId)}_DATABASE_ISOLATION_MODE`;
  const requestedIsolation = env[isolationKey]?.trim();
  const globalIsolation = env[GLOBAL_DATABASE_ISOLATION_MODE_ENV]?.trim();
  const effectiveIsolation = requestedIsolation ?? globalIsolation ?? schema.defaultIsolationMode;

  if (requestedIsolation && !isKnownDatabaseIsolationMode(requestedIsolation)) {
    issues.push({
      serviceId: schema.serviceId,
      envKey: isolationKey,
      message: `${requestedIsolation} is not a supported database isolation mode.`,
    });
  }

  if (globalIsolation && !isKnownDatabaseIsolationMode(globalIsolation)) {
    issues.push({
      serviceId: schema.serviceId,
      envKey: GLOBAL_DATABASE_ISOLATION_MODE_ENV,
      message: `${globalIsolation} is not a supported database isolation mode.`,
    });
  }

  if (
    options.runtimeEnvironment === 'production' &&
    effectiveIsolation === DEVELOPMENT_DATABASE_ISOLATION
  ) {
    issues.push({
      serviceId: schema.serviceId,
      envKey:
        requestedIsolation === DEVELOPMENT_DATABASE_ISOLATION
          ? isolationKey
          : GLOBAL_DATABASE_ISOLATION_MODE_ENV,
      message: 'shared-dev-database is not allowed in production.',
    });
  }

  const usingSharedDevelopmentDatabase =
    effectiveIsolation === DEVELOPMENT_DATABASE_ISOLATION &&
    options.runtimeEnvironment !== 'production';

  if (usingSharedDevelopmentDatabase && !options.allowSharedDevelopmentDatabase) {
    issues.push({
      serviceId: schema.serviceId,
      envKey: ALLOW_SHARED_DEV_DATABASE_ENV,
      message: `${schema.serviceId} requested shared-dev-database without ALLOW_SHARED_DEV_DATABASE=true.`,
    });
  }

  if (usingSharedDevelopmentDatabase && options.allowSharedDevelopmentDatabase) {
    return issues;
  }

  for (const envKey of schema.requiredEnv) {
    if (!envKey.requiredIn.includes(options.runtimeEnvironment)) {
      continue;
    }

    const value = env[envKey.name]?.trim();
    if (!value && !hasConnectionAlternative(schema, envKey, env)) {
      issues.push({
        serviceId: schema.serviceId,
        envKey: envKey.name,
        message: `${envKey.name} is required for ${schema.serviceId} ${options.runtimeEnvironment} database startup validation.`,
      });
    }
  }

  return issues;
}

export function validateServiceDatabaseOwnershipEnvironment(
  schema: ServiceDatabaseConfigSchema,
  env: Readonly<Record<string, string | undefined>>,
  options: ServiceDatabaseOwnershipValidationOptions,
): ServiceDatabaseConfigValidationIssue[] {
  const issues = validateServiceDatabaseConfigEnvironment(schema, env, options);
  if (options.runtimeEnvironment !== 'production') {
    return issues;
  }

  requireExactProductionValue(
    issues,
    schema,
    `${envPrefixForService(schema.serviceId)}_DATABASE_CLUSTER_REF`,
    schema.clusterRef,
    env,
  );

  const databaseNameKey = schema.requiredEnv.find(
    (envKey) => envKey.valueKind === 'database-name',
  )?.name;
  if (databaseNameKey) {
    requireExactProductionValue(issues, schema, databaseNameKey, schema.logicalDatabaseName, env);
  }

  const databaseUserKey = schema.requiredEnv.find(
    (envKey) => envKey.valueKind === 'database-user',
  )?.name;
  if (databaseUserKey) {
    requireExactProductionValue(issues, schema, databaseUserKey, schema.logicalUserName, env);
  }

  if (options.requireMountedSecretsInProduction) {
    for (const envKey of schema.requiredEnv) {
      if (
        envKey.valueKind !== 'connection-uri-file' &&
        envKey.valueKind !== 'connection-url-file' &&
        envKey.valueKind !== 'password-file'
      ) {
        continue;
      }
      const value = env[envKey.name]?.trim();
      if (value) {
        continue;
      }
      const inlineAlternative = findInlineSecretAlternative(schema, envKey, env);
      if (inlineAlternative) {
        issues.push({
          serviceId: schema.serviceId,
          envKey: inlineAlternative.name,
          message: `${inlineAlternative.name} is not allowed for ${schema.serviceId} production ownership validation; use ${envKey.name}.`,
        });
      }
    }
  }

  return issues;
}

function hasConnectionAlternative(
  schema: ServiceDatabaseConfigSchema,
  envKey: ServiceDatabaseEnvKeyRequirement,
  env: Readonly<Record<string, string | undefined>>,
): boolean {
  const alternativeValueKind =
    envKey.valueKind === 'connection-uri-file'
      ? 'connection-uri'
      : envKey.valueKind === 'connection-url-file'
        ? 'connection-url'
        : undefined;

  if (!alternativeValueKind) {
    return false;
  }

  return schema.optionalEnv.some((optionalEnvKey) => {
    if (optionalEnvKey.valueKind !== alternativeValueKind) {
      return false;
    }
    return Boolean(env[optionalEnvKey.name]?.trim());
  });
}

function findInlineSecretAlternative(
  schema: ServiceDatabaseConfigSchema,
  envKey: ServiceDatabaseEnvKeyRequirement,
  env: Readonly<Record<string, string | undefined>>,
): ServiceDatabaseEnvKeyRequirement | undefined {
  const alternativeValueKind =
    envKey.valueKind === 'connection-uri-file'
      ? 'connection-uri'
      : envKey.valueKind === 'connection-url-file'
        ? 'connection-url'
        : envKey.valueKind === 'password-file'
          ? 'password'
          : undefined;

  if (!alternativeValueKind) {
    return undefined;
  }

  return schema.optionalEnv.find(
    (optionalEnvKey) =>
      optionalEnvKey.valueKind === alternativeValueKind &&
      Boolean(env[optionalEnvKey.name]?.trim()),
  );
}

function requireExactProductionValue(
  issues: ServiceDatabaseConfigValidationIssue[],
  schema: ServiceDatabaseConfigSchema,
  envKey: string,
  expectedValue: string,
  env: Readonly<Record<string, string | undefined>>,
) {
  const actualValue = env[envKey]?.trim();
  if (!actualValue || actualValue === expectedValue) {
    return;
  }
  issues.push({
    serviceId: schema.serviceId,
    envKey,
    message: `${envKey} must be ${expectedValue} for ${schema.serviceId} production database ownership validation.`,
  });
}

export function envPrefixForService(serviceId: ServiceDatabaseAuthorityId): string {
  return serviceId.replace(/-/g, '_').toUpperCase();
}

export function isKnownDatabaseIsolationMode(value: string): value is DatabaseIsolationMode {
  return (
    value === 'shared-dev-database' ||
    value === 'logical-db-per-service' ||
    value === 'dedicated-domain-cluster' ||
    value === 'dedicated-service-cluster'
  );
}

export const SERVICE_DATABASE_CONFIG_RUNTIME_GUARDRAIL =
  'schema-only-not-runtime-wired: do not import this startup validation scaffolding into runtime services until the approved runtime cutover phase.';
