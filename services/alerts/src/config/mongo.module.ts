import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { resolveServiceMongoAuthority } from '@veyviz/shared';
import { readFileSync } from 'node:fs';

export function resolveAlertsMongoConnection(configService: ConfigService) {
  return resolveServiceMongoAuthority({
    serviceName: 'Alerts',
    envPrefix: 'ALERTS',
    defaultDatabase: 'veyviz_prod_alerts',
    env: process.env,
    getConfig: (key) => configService.get<string>(key),
    readFile: (filePath) => readFileSync(filePath, 'utf8'),
  });
}

@Module({
  imports: [
    MongooseModule.forRootAsync({
      inject: [ConfigService],
      useFactory: resolveAlertsMongoConnection,
    }),
  ],
  exports: [MongooseModule],
})
export class MongoModule {}
