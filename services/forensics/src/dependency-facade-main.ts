import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions, Transport } from '@nestjs/microservices';
import { assertForensicsDependencyJwtConfig } from './dependencies/dependency-auth';
import { ForensicsDependencyFacadeModule } from './dependencies/dependency-facade.module';

async function bootstrap() {
  assertForensicsDependencyJwtConfig();
  const app = await NestFactory.createMicroservice<MicroserviceOptions>(
    ForensicsDependencyFacadeModule,
    {
      transport: Transport.TCP,
      options: {
        host: process.env.FORENSICS_DEPENDENCY_FACADE_HOST?.trim() || '0.0.0.0',
        port: Number(process.env.FORENSICS_DEPENDENCY_FACADE_PORT || 7011),
      },
    },
  );
  await app.listen();
}

void bootstrap();
