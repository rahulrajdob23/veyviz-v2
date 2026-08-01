import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all ~30 modules — about 9 MB resident per pod that this service never uses.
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
