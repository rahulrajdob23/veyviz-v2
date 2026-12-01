import { LPR_SNAPSHOT_UPLOAD_MODEL, LprSnapshotUploadSchema, LPR_SNAPSHOT_ADMISSION_MODEL, LprSnapshotAdmissionSchema } from './uploads/lpr-snapshot-upload.model';
import { LprSnapshotUploadController } from './uploads/lpr-snapshot-upload.controller';
import { LprSnapshotUploadService } from './uploads/lpr-snapshot-upload.service';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { LprHealthController } from './health/lpr-health.controller';
import { LprMongoModule } from './config/lpr-mongo.module';
import { LprReadController } from './domains/lpr-read.controller';
import {
  LNPR_EVENT_MODEL,
  LPR_PURPOSE_MODEL,
  LPR_VEHICLE_POLICY_MODEL,
  LPR_VISIT_SESSION_MODEL,
  createLprLooseSchema,
  createLprLnprEventSchema,
} from './domains/lpr-read.schemas';
import { LprReadService } from './domains/lpr-read.service';
import { LPR_OUTBOX_EVENT_MODEL, LprOutboxEventSchema } from './domains/lpr-outbox.schemas';
import { LprAuthorityService } from './domains/lpr-authority.service';
import { LprOutboxService } from './domains/lpr-outbox.service';
import { LprRecognitionMaterializer } from './domains/lpr-recognition-materializer.service';
import { LprWriteController } from './domains/lpr-write.controller';
import { LprTenantPurgeService } from './domains/lpr-tenant-purge.service';
import { LPR_TENANT_FENCE_MODEL, createLprTenantFenceSchema } from './domains/lpr-tenant-fence';
import { LprAnalyticsSummaryDispatcher } from './domains/lpr-analytics-summary.dispatcher';
import {
  LPR_OUTBOX_MODEL,
  LPR_READ_MODEL_MODEL,
  LprReadModelProjectionSchema,
  LprWorkflowOutboxSchema,
  LprWorkflowStore,
} from './workflow/lpr-workflow.store';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    LprMongoModule,
    MongooseModule.forFeature([
      { name: LPR_TENANT_FENCE_MODEL, schema: createLprTenantFenceSchema() },
      { name: LPR_SNAPSHOT_UPLOAD_MODEL, schema: LprSnapshotUploadSchema },
      { name: LPR_SNAPSHOT_ADMISSION_MODEL, schema: LprSnapshotAdmissionSchema },
      { name: LNPR_EVENT_MODEL, schema: createLprLnprEventSchema(), collection: 'lnpr_events' },
      {
        name: LPR_VISIT_SESSION_MODEL,
        schema: createLprLooseSchema(),
        collection: 'lpr_visit_sessions',
      },
      {
        name: LPR_VEHICLE_POLICY_MODEL,
        schema: createLprLooseSchema(),
        collection: 'lpr_vehicle_policies',
      },
      {
        name: LPR_PURPOSE_MODEL,
        schema: createLprLooseSchema(),
        collection: 'lpr_purpose_catalog',
      },
      {
        name: LPR_OUTBOX_MODEL,
        schema: LprWorkflowOutboxSchema,
      },
      {
        name: LPR_OUTBOX_EVENT_MODEL,
        schema: LprOutboxEventSchema,
      },
      {
        name: LPR_READ_MODEL_MODEL,
        schema: LprReadModelProjectionSchema,
      },
    ]),
  ],
  controllers: [LprHealthController, LprReadController, LprWriteController, LprSnapshotUploadController],
  providers: [
    LprSnapshotUploadService,
    LprReadService,
    LprWorkflowStore,
    LprOutboxService,
    LprAuthorityService,
    LprRecognitionMaterializer,
    LprTenantPurgeService,
    LprAnalyticsSummaryDispatcher,
  ],
})
export class LprModule {}
