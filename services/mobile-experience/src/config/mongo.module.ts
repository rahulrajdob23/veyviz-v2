import { Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { resolveServiceMongoAuthority } from '@veyviz/shared/dist/config/service-mongo';
import type { Connection, Model, Schema } from 'mongoose';
import { readFileSync } from 'node:fs';

// Mongoose builds every declared index when the model is compiled and then throws
// the outcome away: mongoose's own connection.js calls
// `model.init().catch(function $modelInitNoop() {})`. So an index MongoDB refuses
// - a changed TTL, a unique index some duplicate blocks - leaves this pod reporting
// healthy, with the old index still in place, and not one line anywhere saying so.
// Index CHANGES are applied by the mongodb-index-migrations Helm hook before this
// pod rolls; this listener is what makes a refusal visible when one gets past it.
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

export function resolveMobileExperienceMongoConnection(configService: ConfigService) {
  return resolveServiceMongoAuthority({
    serviceName: 'Mobile Experience',
    envPrefix: 'MOBILE_EXPERIENCE',
    defaultDatabase: 'veyviz_mobile_experience',
    env: process.env,
    getConfig: (key) => configService.get<string>(key),
    readFile: (filePath) => readFileSync(filePath, 'utf8'),
  });
}

@Module({
  imports: [
    MongooseModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        ...resolveMobileExperienceMongoConnection(configService),
        connectionFactory: reportMongoIndexBuildFailures,
      }),
    }),
  ],
  exports: [MongooseModule],
})
export class MobileExperienceMongoModule {}
