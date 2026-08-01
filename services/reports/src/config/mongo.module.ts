import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { resolveServiceMongoAuthority } from '@veyviz/shared/dist/config/service-mongo';
import { readFileSync } from 'node:fs';

export function resolveReportsMongoConnectionOptions(
  configService: ConfigService,
  env: NodeJS.ProcessEnv = process.env,
  readFile?: (filePath: string) => string,
) {
  return resolveServiceMongoAuthority({
    serviceName: 'Reports',
    envPrefix: 'REPORTS',
    defaultDatabase: 'veyviz_prod_reports',
    env,
    getConfig: (key) => configService.get<string>(key),
    readFile: readFile ?? ((filePath) => readFileSync(filePath, 'utf8')),
  });
}

@Module({
  imports: [
    MongooseModule.forRootAsync({
      inject: [ConfigService],
      useFactory: resolveReportsMongoConnectionOptions,
    }),
  ],
  exports: [MongooseModule],
})
export class MongoModule {}
