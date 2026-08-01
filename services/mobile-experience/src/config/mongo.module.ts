import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { resolveServiceMongoAuthority } from '@veyviz/shared/dist/config/service-mongo';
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
