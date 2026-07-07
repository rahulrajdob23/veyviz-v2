import { Module } from '@nestjs/common';
import { DeviceIdentityPostgresService } from './persistence/device-identity-postgres.service';
import { DeviceIdentityHealthController } from './health/device-identity-health.controller';

@Module({
  controllers: [DeviceIdentityHealthController],
  providers: [DeviceIdentityPostgresService],
})
export class DeviceIdentityModule {}
