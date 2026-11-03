import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MongoModule } from './config/mongo.module';
import { IamIdentityProvisioner } from './iam-identity-provisioner';
import { TENANCY_IDENTITY_PROVISIONER } from './identity-provisioner';
import { TenancyCommandController } from './tenancy-command.controller';
import { TenancyHealthController } from './health/tenancy-health.controller';
import { TenancyService } from './tenancy.service';
import { TenantEntity, TenantSchema } from './models/tenant.model';
import {
  TenantCreateRequestEntity,
  TenantCreateRequestSchema,
} from './models/tenant-create-request.model';
import { TenantOperationEntity, TenantOperationSchema } from './models/tenant-operation.model';
import {
  TenantCatalogStateEntity,
  TenantCatalogStateSchema,
} from './models/tenant-catalog-state.model';
import {
  TenantComponentStatusEntity,
  TenantComponentStatusSchema,
} from './models/tenant-component-status.model';
import { TenantCatalogService } from './catalog/tenant-catalog.service';
import { EntitlementResolutionService } from './entitlements/entitlement-resolution.service';
import { MeasurementAIPlanService } from './entitlements/measurement-ai-plan.service';
import { MeasurementAIPlanRpc } from './entitlements/measurement-ai-plan.rpc';
import { MeasurementPlanIntentService, MEASUREMENT_PLAN_CONTROL_PORT } from './entitlements/measurement-plan-intent.service';
import { RpcMeasurementPlanControlPort } from './entitlements/measurement-plan-control.port';
import { PLAN_CATALOGUE, resolvePlanCatalogue } from './entitlements/plan-catalogue';
import { TenantScopedCommandController } from './tenant-scoped-command.controller';
import { TenantOperationEngine } from './tenant-operation.engine';
import { createHttpTenantVerificationPort } from './verification/http-verification.port';
import { TENANT_VERIFICATION_PORT } from './verification/tenant-verification';
import { TENANT_PURGE_PORT } from './purge/tenant-purge';
import { RpcTenantPurgePort } from './purge/rpc-purge.port';

@Module({
  imports: [
    MongoModule,
    MongooseModule.forFeature([
      { name: TenantEntity.name, schema: TenantSchema },
      { name: TenantOperationEntity.name, schema: TenantOperationSchema },
      { name: TenantCreateRequestEntity.name, schema: TenantCreateRequestSchema },
      { name: TenantCatalogStateEntity.name, schema: TenantCatalogStateSchema },
      { name: TenantComponentStatusEntity.name, schema: TenantComponentStatusSchema },
    ]),
  ],
  // `TenantScopedCommandController` carries its own guard, and it must: its commands' payload
  // `tenantId` is a CUSTOMER tenant, which `PlatformCommandGuard` refuses by design.
  controllers: [TenancyHealthController, TenancyCommandController, TenantScopedCommandController],
  // `TENANCY_IDENTITY_PROVISIONER` is the real IAM adapter.
  //
  // The comment that used to sit here said the token was deliberately unprovided because the IAM
  // commands "are the L2 lane's and do not exist yet". That was STALE and it was load-bearing:
  // `iam.keycloak.ensure-realm`, `ensure-clients` and `ensure-realm-roles` have been served by
  // `services/iam` for some time, so steps 4 and 5 were failing on a missing adapter on THIS side,
  // not on a missing owner on the other. `iam.tenant.bootstrap-roles` genuinely does not exist; the
  // adapter surfaces that as its own terminal code rather than as a pass — see
  // `iam-identity-provisioner.ts` and contract request l1-2.
  //
  // Registered unconditionally, with no environment flag. A flag would mean a cell could be
  // deployed in which tenant creation silently stops at step 4, which is the same silent pass the
  // engine's `@Optional()` refusal exists to prevent — only wearing a deliberate-looking switch. If
  // IAM is unreachable the adapter says so, retryably, on every attempt.
  //
  // CORRECTED: the line above about `iam.tenant.bootstrap-roles` genuinely not existing has itself
  // gone stale. IAM serves that command (`services/iam/src/iam.controller.ts`) and it is in the
  // generated catalog; what it lacked was an entitlement snapshot to derive the grant from, which
  // `EntitlementResolutionService` below now answers. The same correction is owed in
  // `identity-provisioner.ts` and `iam-identity-provisioner.ts`, and is deliberately NOT made here:
  // both files are being rewritten by the `mtp/l1-admin-email` lane and a comment edit in them
  // would be a merge conflict for no behaviour.
  providers: [
    TenancyService,
    TenantCatalogService,
    TenantOperationEngine,
    { provide: TENANCY_IDENTITY_PROVISIONER, useClass: IamIdentityProvisioner },
    // Read ONCE, at module construction, and not per request. A plan catalogue that could change
    // under a running pod would let two concurrent reads of the same tenant derive two different
    // permission sets, and nothing downstream could tell which one a role was written from. A
    // malformed value throws here, so the pod never starts — see `resolvePlanCatalogue` for why
    // that is preferred over booting with a silently empty catalogue.
    { provide: PLAN_CATALOGUE, useFactory: () => resolvePlanCatalogue() },
    /**
     * The verification canary's transport, and it is allowed to resolve to `undefined`.
     *
     * That is the one difference from `TENANCY_IDENTITY_PROVISIONER` above, and it is deliberate
     * rather than a weaker version of the same wiring. An unwired identity provisioner means a step
     * that was meant to converge a realm did not run, which is a failure. An unwired verifier means
     * nothing was CHECKED — the tenant may be perfectly healthy — so the honest record is
     * `could-not-check`, which parks the operation visibly instead of failing or passing it.
     *
     * Read ONCE at module construction, exactly like the plan catalogue and for the same reason: a
     * base URL that could change under a running pod would let two probes of one tenant hit two
     * different identity surfaces, and nothing on the record could say which one answered.
     *
     * WIRED ON EVERY CELL AS OF THE RETRY-AND-PURGE LANE. This comment used to read "NOT WIRED ON ANY
     * CELL TODAY — no chart supplies `TENANCY_VERIFICATION_BASE_URL`. So every `verify` step parks,
     * every tenant stops one step short of `ACTIVE`", and that was true and measured: it is why no
     * customer this saga ever minted became servable. Both rendered bundles now supply
     * `http://keycloak:8080/keycloak`, pinned by `assertTenancyWiring`.
     *
     * The factory can still resolve to `undefined` — an older chart, an overriding profile — and that
     * path is unchanged on purpose: it parks rather than passing. See
     * `createHttpTenantVerificationPort`.
     */
    { provide: TENANT_VERIFICATION_PORT, useFactory: () => createHttpTenantVerificationPort() },
    /**
     * The purge fan-out's transport.
     *
     * Registered UNCONDITIONALLY, with no environment flag, for the reason
     * `TENANCY_IDENTITY_PROVISIONER` above gives: a flag would mean a cell could be deployed in
     * which a purge silently stops asking owner services to delete anything, which is the same
     * silent pass the engine's `@Optional()` refusal exists to prevent, only wearing a
     * deliberate-looking switch.
     *
     * IT DOES NOT READ ITS ENVIRONMENT AT CONSTRUCTION, and that is the difference from the
     * verification port beside it. That one resolves a base URL once at module scope because a URL
     * that changed under a running pod would let two probes hit two identity surfaces. This one
     * resolves a HOST PER OWNER SERVICE at send time, because there are as many as
     * `TENANT_PURGE_COMMANDS` names and an unset one must park the step rather than fail the pod's
     * boot — a cell that has not wired the recordings service yet should still be able to run every
     * other command it serves.
     */
    { provide: TENANT_PURGE_PORT, useClass: RpcTenantPurgePort },
    EntitlementResolutionService,
    MeasurementAIPlanService,
    MeasurementAIPlanRpc,
    MeasurementPlanIntentService,
    { provide: MEASUREMENT_PLAN_CONTROL_PORT, useClass: RpcMeasurementPlanControlPort },
  ],
})
export class TenancyModule {}
