import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions, Transport } from '@nestjs/microservices';
import { DeviceIdentityModule } from './device-identity.module';

function readFirstEnv(keys: readonly string[]) {
  for (const key of keys) {
    const value = process.env[key]?.trim();
    if (value) return value;
  }
  return undefined;
}

function readFirstNumberEnv(keys: readonly string[], fallback: number) {
  for (const key of keys) {
    const raw = process.env[key]?.trim();
    const parsed = raw ? Number(raw) : NaN;
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return fallback;
}

export async function bootstrapDeviceIdentityService() {
  const app = await NestFactory.createMicroservice<MicroserviceOptions>(DeviceIdentityModule, {
    transport: Transport.TCP,
    options: {
      host: readFirstEnv(['DEVICE_IDENTITY_HOST', 'HOST']) ?? '0.0.0.0',
      port: readFirstNumberEnv(['DEVICE_IDENTITY_SERVICE_PORT', 'DEVICE_IDENTITY_PORT'], 7012),
    },
  });
  await app.listen();
  return app;
}

if (require.main === module) {
  void bootstrapDeviceIdentityService();
}
