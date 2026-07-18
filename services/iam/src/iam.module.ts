import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { MongoModule } from './config/mongo.module';
import { IamController } from './iam.controller';
import { IamService } from './domain/iam.service';
import { SessionRevocationsService } from './domain/session-revocations.service';
import { LiveReaderSecurityOutboxService } from './domain/live-reader-security-outbox.service';
import {
  LIVE_READER_SECURITY_EVENT_TRANSPORT,
  LiveReaderSecurityOutboxDispatcher,
} from './domain/live-reader-security-outbox.dispatcher';
import { PolicyAuditClient } from './clients/policy-audit.client';
import { TopologyCameraReferencesClient } from './clients/topology-camera-references.client';
import { KeycloakAdminService } from './clients/keycloak-admin.service';
import { ConfiguredLiveReaderSecurityEventTransport } from './clients/configured-live-reader-security-event.transport';
import { IamHealthController } from './health/iam-health.controller';
import { IamPermissionEntity, IamPermissionSchema } from './models/iam-permission.model';
import { IamRoleEntity, IamRoleSchema } from './models/iam-role.model';
import {
  IamRolePermissionEntity,
  IamRolePermissionSchema,
} from './models/iam-role-permission.model';
import {
  IamPrincipalBindingEntity,
  IamPrincipalBindingSchema,
} from './models/iam-principal-binding.model';
import {
  SessionRevocationEntity,
  SessionRevocationSchema,
} from './models/session-revocation.model';
import {
  LiveReaderSecurityOutboxEntity,
  LiveReaderSecurityOutboxSchema,
} from './models/live-reader-security-outbox.model';
import { AuthorizationSnapshotSigner } from './domain/authorization-snapshot-signer';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    MongoModule,
    MongooseModule.forFeature([
      { name: IamPermissionEntity.name, schema: IamPermissionSchema },
      { name: IamRoleEntity.name, schema: IamRoleSchema },
      { name: IamRolePermissionEntity.name, schema: IamRolePermissionSchema },
      { name: IamPrincipalBindingEntity.name, schema: IamPrincipalBindingSchema },
      { name: SessionRevocationEntity.name, schema: SessionRevocationSchema },
      {
        name: LiveReaderSecurityOutboxEntity.name,
        schema: LiveReaderSecurityOutboxSchema,
      },
    ]),
  ],
  controllers: [IamController, IamHealthController],
  providers: [
    IamService,
    SessionRevocationsService,
    LiveReaderSecurityOutboxService,
    LiveReaderSecurityOutboxDispatcher,
    {
      provide: LIVE_READER_SECURITY_EVENT_TRANSPORT,
      useFactory: () => new ConfiguredLiveReaderSecurityEventTransport(),
    },
    PolicyAuditClient,
    TopologyCameraReferencesClient,
    KeycloakAdminService,
    AuthorizationSnapshotSigner,
  ],
})
export class IamModule {}
