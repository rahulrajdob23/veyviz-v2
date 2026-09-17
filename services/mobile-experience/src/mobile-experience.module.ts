import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { MobileOwnerClients } from './internal-tcp-client';
import { MobileExperienceController } from './mobile-experience.controller';
import { MobileExperienceService } from './mobile-experience.service';
import { MobileExperiencePolicy } from './policy.service';
import { MobileExperienceMongoModule } from './config/mongo.module';
import {
  MobileNotificationEntity,
  MobileNotificationSchema,
} from './models/mobile-notification.model';
import {
  MobileNotificationReceiptEntity,
  MobileNotificationReceiptSchema,
} from './models/mobile-notification-receipt.model';
import { MobileNotificationInboxService } from './services/mobile-notification-inbox.service';
import { MobilePreferenceEntity, MobilePreferenceSchema } from './models/mobile-preference.model';
import { MobilePreferencesService } from './services/mobile-preferences.service';
import { MobilePushDeviceEntity, MobilePushDeviceSchema } from './models/mobile-push-device.model';
import { DeliveryJobEntity, DeliveryJobSchema } from './models/delivery-job.model';
import { DeliveryAttemptEntity, DeliveryAttemptSchema } from './models/delivery-attempt.model';
import { MobilePushDeviceService } from './services/mobile-push-device.service';
import { DeliveryOutboxService } from './services/delivery-outbox.service';
import { MobilePushDeliveryService } from './services/mobile-push-delivery.service';
import { AlertFactConsumerService } from './services/alert-fact-consumer.service';
import { IamRevocationClient } from './services/iam-revocation.client';
import { MobilePushRegistrationMigrationService } from './services/mobile-push-registration-migration.service';
import { MobileExperienceTenantPurgeService } from './services/tenant-purge.service';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    MobileExperienceMongoModule,
    MongooseModule.forFeature([
      { name: MobileNotificationEntity.name, schema: MobileNotificationSchema },
      { name: MobileNotificationReceiptEntity.name, schema: MobileNotificationReceiptSchema },
      { name: MobilePreferenceEntity.name, schema: MobilePreferenceSchema },
      { name: MobilePushDeviceEntity.name, schema: MobilePushDeviceSchema },
      { name: DeliveryJobEntity.name, schema: DeliveryJobSchema },
      { name: DeliveryAttemptEntity.name, schema: DeliveryAttemptSchema },
    ]),
  ],
  controllers: [MobileExperienceController],
  providers: [
    MobileOwnerClients,
    MobileExperiencePolicy,
    MobileExperienceService,
    MobileNotificationInboxService,
    MobilePreferencesService,
    MobilePushDeviceService,
    DeliveryOutboxService,
    MobilePushDeliveryService,
    AlertFactConsumerService,
    IamRevocationClient,
    MobilePushRegistrationMigrationService,
    MobileExperienceTenantPurgeService,
  ],
})
export class MobileExperienceModule {}
