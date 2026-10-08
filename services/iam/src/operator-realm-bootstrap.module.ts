import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { MongoModule } from './config/mongo.module';
import { TopologyCameraReferencesClient } from './clients/topology-camera-references.client';
import { PolicyAuditClient } from './clients/policy-audit.client';
import { KeycloakAdminService } from './clients/keycloak-admin.service';
import { IamService } from './domain/iam.service';
import { LiveReaderSecurityOutboxService } from './domain/live-reader-security-outbox.service';
import { KeycloakProvisionerService } from './domain/keycloak-provisioner.service';
import { TenantInvitationService } from './domain/tenant-invitation.service';
import { OperatorRealmBootstrapService } from './domain/operator-realm-bootstrap.service';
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
import { IamInvitationEntity, IamInvitationSchema } from './models/iam-invitation.model';
import {
  LiveReaderSecurityOutboxEntity,
  LiveReaderSecurityOutboxSchema,
} from './models/live-reader-security-outbox.model';
import {
  IamDestroyedPrincipalEntity,
  IamDestroyedPrincipalSchema,
} from './models/iam-destroyed-principal.model';

/**
 * Exactly what `iam.operator-realm.bootstrap` needs, and nothing that runs on a timer.
 *
 * WHY NOT `IamModule`. The entrypoint used it, which booted the whole IAM runtime for a one-shot
 * command. Three of those providers do continuous work:
 *
 *  - `LiveReaderSecurityOutboxDispatcher` polls every 250 ms and CLAIMS security-outbox rows. A
 *    bootstrap Job that claims real security events and then releases them with a growing retry
 *    delay is worse than one that fails — it interferes with live processing while looking
 *    successful. The Job also never carried that dispatcher's signing secret or signaling token,
 *    so it would have claimed rows it could not dispatch.
 *  - `SessionRevocationsService` opens a Redis connection this command never reads.
 *  - `TenantInvitationReconciler` sweeps invitation debt on its own schedule, which is another
 *    writer against the very rows this command is converging.
 *
 * None of them is a dependency of the provisioner, so the fix is to leave them out rather than to
 * add a flag that turns them off — a flag is a second thing to keep right, and a provider that is
 * absent cannot be started by accident.
 *
 * WHAT IS DELIBERATELY STILL HERE, so nobody reads this module as a claim that the entrypoint now
 * starts nothing at all:
 *
 *  - `IamService.onModuleInit` backfills and dedupes principal-binding constraint hashes. It is a
 *    hard dependency of the provisioner and the work is one-shot and idempotent rather than
 *    periodic, so it stays.
 *  - `LiveReaderSecurityOutboxService.onModuleInit` runs the C8 transaction-path guard, which
 *    `IamService` awaits. Refusing to start against a Mongo that cannot do transactions is
 *    correct for this Job too — it writes an invitation row and a role in one.
 *
 * `SessionRevocationEntity` is the one model deliberately absent: nothing left in this graph
 * reads it, and its service is what opens Redis.
 *
 * A missing provider here fails LOUDLY at Nest resolution rather than silently, so this list
 * cannot rot into a half-wired context: if the provisioner grows a dependency, the Job stops.
 */
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    MongoModule,
    MongooseModule.forFeature([
      { name: IamPermissionEntity.name, schema: IamPermissionSchema },
      { name: IamRoleEntity.name, schema: IamRoleSchema },
      { name: IamRolePermissionEntity.name, schema: IamRolePermissionSchema },
      { name: IamPrincipalBindingEntity.name, schema: IamPrincipalBindingSchema },
      { name: IamInvitationEntity.name, schema: IamInvitationSchema },
      { name: IamDestroyedPrincipalEntity.name, schema: IamDestroyedPrincipalSchema },
      { name: LiveReaderSecurityOutboxEntity.name, schema: LiveReaderSecurityOutboxSchema },
    ]),
  ],
  // No controllers: this context answers no RPC and serves no HTTP. It runs one command and exits.
  providers: [
    IamService,
    // THE STORE, NOT THE DISPATCHER, and the distinction is the whole fix. This provider's only
    // lifecycle hook is `verifyTransactionPathOnce()` — the C8 guard that refuses to start against
    // a Mongo with no usable transaction path — and `IamService.onModuleInit` AWAITS it before
    // backfilling. The 250 ms poller that claims security-outbox rows lives in
    // `LiveReaderSecurityOutboxDispatcher`, which is NOT here.
    //
    // It is also not optional in the DI sense: `IamService`'s parameter is `securityOutbox?` in
    // TypeScript but carries no `@Optional()`, so Nest requires it. Leaving it out failed
    // resolution loudly — which is the property this module's header claims, demonstrated.
    LiveReaderSecurityOutboxService,
    PolicyAuditClient,
    TopologyCameraReferencesClient,
    KeycloakAdminService,
    KeycloakProvisionerService,
    TenantInvitationService,
    OperatorRealmBootstrapService,
  ],
})
export class OperatorRealmBootstrapModule {}
