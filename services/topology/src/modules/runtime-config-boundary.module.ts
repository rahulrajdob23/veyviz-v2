import { Module } from '@nestjs/common';
import { RuntimeConfigRefreshService } from '../services/runtime-config-refresh.service';
import { MongooseModule } from '@nestjs/mongoose';
import { CameraEntity, CameraSchema } from '../models/camera.model';
import { RuntimeConfigDeviceIdentitySource } from '../services/runtime-config-device-identity.source';

@Module({
  imports: [MongooseModule.forFeature([{ name: CameraEntity.name, schema: CameraSchema }])],
  providers: [RuntimeConfigDeviceIdentitySource, RuntimeConfigRefreshService],
  exports: [RuntimeConfigRefreshService, RuntimeConfigDeviceIdentitySource],
})
export class RuntimeConfigBoundaryModule {}
