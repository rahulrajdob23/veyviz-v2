import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { requireInternalServiceToken, type InternalMessage } from './internal-auth';
import { refusePlatformScope } from './platform-command.guard';

/**
 * The guard for tenancy commands whose payload `tenantId` is a CUSTOMER tenant.
 *
 * `PlatformCommandGuard` cannot serve them: it pins `tenantId` to the platform literal and refuses
 * every call carrying a customer tenant, which is why `tenancy.component-status.report` and the
 * six `tenancy.ai-integration.*` commands have been declared and unservable.
 *
 * WHAT THIS PROVES: the caller holds the shared internal mesh token, and the command is not
 * wearing the platform literal.
 *
 * WHAT IT DOES NOT PROVE, stated rather than implied: WHICH service is calling. There is one
 * shared token for the whole mesh, so any holder can present itself as any component. This guard
 * therefore AUTHENTICATES the mesh; it does not AUTHORIZE the caller for the named tenant, and it
 * does not bind `component` to the caller's identity. The in-handler checks narrow that (a report
 * must name a known component, an existing tenant, a revision that has actually been published,
 * and a state from this service's own taxonomy), but they cannot close it: any token holder can
 * store `APPLIED` or `FAILED` as any known component for any existing customer tenant.
 *
 * ponytail: closing it needs per-service identity on the internal seam — the operatorAssertion
 * pattern, or mTLS — which does not exist service-to-service in this repository and is not this
 * lane's to invent (contract request l1-13). What IS closed here is the BLAST RADIUS, and it is
 * closed by an enforced interlock rather than by this comment: a forged acknowledgement can only
 * decide provisioning convergence once a component is REQUIRED, and `TenantCatalogService`'s
 * `onModuleInit` refuses to start the pod while `CATALOG_REQUIRED_COMPONENTS` is non-empty. So the
 * unauthorized row is real today and inert today, and it cannot be silently armed.
 *
 * Applied at CLASS level for the same reason `PlatformCommandGuard` is: a handler a later work
 * item adds cannot forget a check it never had to write.
 */
@Injectable()
export class TenantScopedCommandGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const payload = (context.switchToRpc().getData() ?? {}) as InternalMessage & {
      tenantId?: unknown;
    };

    // Order is load-bearing, exactly as on the platform guard: an unauthenticated caller must not
    // be able to learn which tenantIds this service refuses by reading the scope refusal back.
    requireInternalServiceToken(payload);
    refusePlatformScope(payload);
    return true;
  }
}
