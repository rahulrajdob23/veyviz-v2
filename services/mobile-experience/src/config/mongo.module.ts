import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { resolveServiceMongoAuthority } from '@veyviz/shared';
import { readFileSync } from 'node:fs';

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
      useFactory: resolveMobileExperienceMongoConnection,
    }),
  ],
  exports: [MongooseModule],
})
export class MobileExperienceMongoModule {}
