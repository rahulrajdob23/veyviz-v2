export interface ServiceMongoAuthorityOptions {
  serviceName: string;
  envPrefix: string;
  defaultDatabase: string;
  env: Record<string, string | undefined>;
  getConfig?: (key: string) => string | undefined;
  readFile: (filePath: string) => string;
}

function clean(value: string | undefined | null) {
  const normalized = value?.trim();
  return normalized || undefined;
}

function databaseFromUri(uri: string) {
  try {
    const parsed = new URL(uri);
    return clean(decodeURIComponent(parsed.pathname.replace(/^\/+/, '').split('/')[0] || ''));
  } catch {
    return undefined;
  }
}

export function resolveServiceMongoAuthority({
  serviceName,
  envPrefix,
  defaultDatabase,
  env,
  getConfig = () => undefined,
  readFile,
}: ServiceMongoAuthorityOptions): { uri: string; dbName: string } {
  const value = (key: string) => clean(getConfig(key) ?? env[key]);
  const uriFile = value(`${envPrefix}_MONGO_URI_FILE`);
  const inlineUri = value(`${envPrefix}_MONGO_URI`);
  const mountedUri = uriFile ? clean(readFile(uriFile)) : undefined;
  const uri = mountedUri ?? inlineUri;
  const production = clean(env.NODE_ENV)?.toLowerCase() === 'production';

  if (!uri && production) {
    throw new Error(
      `${serviceName} Mongo authority is missing. Set ${envPrefix}_MONGO_URI_FILE or ${envPrefix}_MONGO_URI. Generic MONGO_URI fallback is forbidden in production.`,
    );
  }

  const resolvedUri = uri ?? `mongodb://mongo:27017/${defaultDatabase}`;
  const explicitDatabase = value(`${envPrefix}_MONGO_DB`);
  const uriDatabase = databaseFromUri(resolvedUri);
  const dbName = explicitDatabase ?? uriDatabase ?? defaultDatabase;

  if (production && explicitDatabase && uriDatabase && explicitDatabase !== uriDatabase) {
    throw new Error(
      `${serviceName} Mongo database mismatch: ${envPrefix}_MONGO_DB does not match the service-owned URI database.`,
    );
  }

  return { uri: resolvedUri, dbName };
}
