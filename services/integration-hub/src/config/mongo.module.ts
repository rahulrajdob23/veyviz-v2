import { Logger, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process.
import { resolveServiceMongoAuthority } from '@veyviz/shared/dist/config/service-mongo';
import type { Connection, Model, Schema } from 'mongoose';
import { readFileSync } from 'node:fs';

// Mongoose builds every declared index when the model is compiled and then throws the outcome
// away: mongoose's own connection.js calls `model.init().catch(function $modelInitNoop() {})`.
// So an index MongoDB refuses — a changed TTL, a unique index some duplicate blocks — leaves
// this pod reporting healthy, with the old index still in place, and not one line anywhere
// saying so. Index CHANGES are applied by the mongodb-index-migrations Helm hook before this
// pod rolls; this listener is what makes a refusal visible when one gets past it.
//
// It matters more here than almost anywhere: WI-2's webhook inbox de-duplicates money events
// on a UNIQUE index. A unique index that silently failed to build turns "replayed event
// refused" into "customer charged twice", with every probe green.
const mongoIndexLogger = new Logger('MongoIndexBuild');

export function reportMongoIndexBuildFailures(connection: Connection): Connection {
  connection.plugin((schema: Schema) => {
    schema.on('init', (model: Model<unknown>) => {
      model.on(
        'index-single-done',
        (error: unknown, fields: Record<string, unknown>, options: { name?: string }) => {
          if (!error) {
            return;
          }
          mongoIndexLogger.error(
            `index build refused collection=${model.collection.name} ` +
              `index=${options?.name ?? JSON.stringify(fields)} ` +
              `reason=${error instanceof Error ? error.message : String(error)}`,
          );
        },
      );
    });
  });
  return connection;
}

/**
 * The one database this service is the authority for. Mongo per-service authority is a
 * data-plane invariant, not a convention: cross-database access is denied.
 */
export const INTEGRATION_HUB_DATABASE = 'veyviz_integration_hub';

/**
 * The shared resolver picks the database out of whatever URI it is handed, so an
 * `INTEGRATION_HUB_MONGO_URI` ending `/veyviz_alerts` resolves `dbName: veyviz_alerts` and this
 * service would open another owner's authority with whatever credentials the URI carries. The
 * resolver cannot refuse that on its own — it has no idea which database belongs to which
 * service. This does: the answer is checked against the authority integration-hub is registered
 * for, and a mismatch stops the process at boot rather than at the first write.
 */
export function resolveIntegrationHubMongoAuthority(
  env: Record<string, string | undefined> = process.env,
  readFile: (filePath: string) => string = (filePath) => readFileSync(filePath, 'utf8'),
): { uri: string; dbName: string } {
  const authority = resolveServiceMongoAuthority({
    serviceName: 'Integration hub',
    envPrefix: 'INTEGRATION_HUB',
    defaultDatabase: INTEGRATION_HUB_DATABASE,
    env,
    readFile,
  });

  if (
    !authority?.uri ||
    typeof authority.uri !== 'string' ||
    typeof authority.dbName !== 'string'
  ) {
    throw new Error(
      `Integration hub Mongo authority resolved to an unusable shape: ${JSON.stringify(authority)}. ` +
        'Expected { uri: string, dbName: string }.',
    );
  }

  if (authority.dbName !== INTEGRATION_HUB_DATABASE) {
    throw new Error(
      `Integration hub is the authority for database '${INTEGRATION_HUB_DATABASE}' but the ` +
        `configured Mongo authority resolves to database '${authority.dbName}'. Cross-database ` +
        'access is denied. Fix INTEGRATION_HUB_MONGO_URI / INTEGRATION_HUB_MONGO_URI_FILE / ' +
        'INTEGRATION_HUB_MONGO_DB.',
    );
  }

  return authority;
}

@Module({
  imports: [
    MongooseModule.forRootAsync({
      useFactory: () => ({
        ...resolveIntegrationHubMongoAuthority(),
        connectionFactory: reportMongoIndexBuildFailures,
      }),
    }),
  ],
  exports: [MongooseModule],
})
export class MongoModule {}
