import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MongooseModule, getConnectionToken } from '@nestjs/mongoose';
import type {Connection} from 'mongoose';
import {GenericObservationAuthorizationFence} from './domain/generic-observation-authorization-fence.service';
import {GenericObservationAuthorizationController} from './domain/generic-observation-authorization.controller';
import {GenericObservationGrantClient} from './clients/generic-observation-grant.client';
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
import { KeycloakProvisionerService } from './domain/keycloak-provisioner.service';
import {
  ENTITLEMENT_SNAPSHOT_READER,
  TenantRoleBootstrapService,
} from './domain/tenant-role-bootstrap.service';
import { createEntitlementSnapshotReader } from './clients/tenancy-entitlements.client';
import { TenantInvitationService } from './domain/tenant-invitation.service';
import { TenantInvitationReconciler } from './domain/tenant-invitation-reconciler.service';
import { OperatorRealmBootstrapService } from './domain/operator-realm-bootstrap.service';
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
import { IamInvitationEntity, IamInvitationSchema } from './models/iam-invitation.model';
import {
  IamDestroyedPrincipalEntity,
  IamDestroyedPrincipalSchema,
} from './models/iam-destroyed-principal.model';
import {
  LiveReaderSecurityOutboxEntity,
  LiveReaderSecurityOutboxSchema,
} from './models/live-reader-security-outbox.model';
import { AuthorizationSnapshotSigner } from './domain/authorization-snapshot-signer';
import { TenantPurgeService } from './domain/tenant-purge.service';
import { StaffGroupsService } from './domain/staff-groups.service';
import { StaffGroupsController } from './domain/staff-groups.controller';
import {
  IamStaffGroupCommandEntity, IamStaffGroupCommandSchema,
  IamStaffGroupEntity, IamStaffGroupSchema,
  IamStaffGroupFenceEntity, IamStaffGroupFenceSchema,
} from './models/iam-staff-group.model';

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
      { name: IamInvitationEntity.name, schema: IamInvitationSchema },
      { name: IamDestroyedPrincipalEntity.name, schema: IamDestroyedPrincipalSchema },
      { name: IamStaffGroupEntity.name, schema: IamStaffGroupSchema },
      { name: IamStaffGroupCommandEntity.name, schema: IamStaffGroupCommandSchema },
      { name: IamStaffGroupFenceEntity.name, schema: IamStaffGroupFenceSchema },
      {
        name: LiveReaderSecurityOutboxEntity.name,
        schema: LiveReaderSecurityOutboxSchema,
      },
    ]),
  ],
  controllers: [IamController, IamHealthController, GenericObservationAuthorizationController, StaffGroupsController],
  providers: [
    GenericObservationGrantClient,
    {provide:GenericObservationAuthorizationFence,useFactory:(connection:Connection,client:GenericObservationGrantClient)=>new GenericObservationAuthorizationFence(connection,client),inject:[getConnectionToken(),GenericObservationGrantClient]},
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
    KeycloakProvisionerService,
    // `ENTITLEMENT_SNAPSHOT_READER` now has a provider — `tenancy.entitlements.resolve`, answered by
    // the service that owns the plan catalogue and the tenant aggregate (`l2-2.md`, closed by
    // `l1-16.md`). It resolves to `undefined` on any cell that has not been told where tenancy is,
    // which keeps `entitlement_snapshot_reader_unconfigured` reachable and honest rather than
    // turning a missing ConfigMap key into a reported outage. No cell sets `TENANCY_SERVICE_HOST`
    // on IAM today, so that is still every cell.
    { provide: ENTITLEMENT_SNAPSHOT_READER, useFactory: () => createEntitlementSnapshotReader() },
    TenantRoleBootstrapService,
    TenantInvitationService,
    // Converges the four read-driven debts this service carries — an unsent audit event, an
    // unreported orphan candidate, a `revoking` row whose delete never landed, and an accepted
    // administrator with no authorization binding yet — for rows that nothing reads again. See its
    // header for the two things it still does not cover.
    TenantInvitationReconciler,
    // Composes the three Keycloak converges, the role write and the invitation into the one
    // command that makes the operator console reachable. It refuses every call until
    // `PLATFORM_OPERATOR_REALM` is set on this Deployment — no default, so a cell whose values
    // file forgot the key provisions nothing rather than provisioning the wrong realm.
    OperatorRealmBootstrapService,
    // Pack 06 WI-4's purge for IAM: deletes the customer's Keycloak realm and IAM's own
    // tenant-scoped collections. Registered unconditionally and with no flag, for the reason its
    // header gives — a cell where the purge quietly does nothing is worse than one where it fails.
    TenantPurgeService,
    StaffGroupsService,
    AuthorizationSnapshotSigner,
  ],
})
export class IamModule {}
