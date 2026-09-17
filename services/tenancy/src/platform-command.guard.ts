import {
  ForbiddenException,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { PLATFORM_TENANT_ID } from '@veyviz/contracts';
import { requireInternalServiceToken, type InternalMessage } from './internal-auth';
import { TENANCY_ERROR_CODES } from './tenancy.service';

/**
 * The runtime half of C3, which the contract set deferred to this lane.
 *
 * `tenancy-commands.ts` pins the payload `tenantId` of every platform-scope request to the
 * `PLATFORM_TENANT_ID` literal, but that is a *compile-time* guarantee and only binds callers
 * that are TypeScript in this repo. The Nest TCP transport puts the payload on the wire as
 * plain JSON, so a caller that sends `{ tenantId: 'kgf-studio' }` type-checks nowhere and
 * arrives here anyway. This is the check that refuses it.
 */
export function requirePlatformScope(payload: {
  tenantId?: unknown;
}): asserts payload is { tenantId: typeof PLATFORM_TENANT_ID } {
  if (payload?.tenantId !== PLATFORM_TENANT_ID) {
    throw new ForbiddenException({
      code: TENANCY_ERROR_CODES.platformScopeRequired,
      message: `platform-scope commands require tenantId '${PLATFORM_TENANT_ID}'`,
    });
  }
}

/**
 * The INVERSE pin, for the commands whose `tenantId` is a CUSTOMER tenant.
 *
 * Beside its opposite on purpose: the two rules are one decision about what a `tenantId` on this
 * service's wire is allowed to be, and splitting them across files is how they drift apart.
 *
 * Without it a caller-confusion bug — a gateway route that reaches for the platform literal
 * because every other tenancy command wants it — lands a component-status row against a tenant
 * literally named `platform`, and every operator screen then renders a tenant that does not exist.
 *
 * NORMALISED BEFORE COMPARING, and ONLY here. The handlers this guard fronts trim their
 * `tenantId` before using it, so a raw-equality refusal reads `' platform '`, lets it through, and
 * the handler then stores a row under exactly the realm this function exists to refuse. Its
 * opposite `requirePlatformScope` stays on raw equality deliberately: normalising a REFUSAL
 * narrows what gets through, normalising an ACCEPTANCE widens it, and the accepting side is the
 * one that fronts every platform mutation.
 */
export function refusePlatformScope(payload: { tenantId?: unknown }): void {
  const named =
    typeof payload?.tenantId === 'string'
      ? payload.tenantId.trim().toLowerCase()
      : payload?.tenantId;
  if (named === PLATFORM_TENANT_ID) {
    throw new ForbiddenException({
      code: TENANCY_ERROR_CODES.tenantScopeRequired,
      message: `tenant-scoped commands require a customer tenantId, never '${PLATFORM_TENANT_ID}'`,
    });
  }
}

/**
 * Applied once, on the controller class, so it runs before the body of every `@MessagePattern`
 * the class declares — including the ones WI-3/WI-4 have not been written yet. The previous
 * shape called these two functions from inside each handler, which is a rule a future handler
 * can forget by simply being written without it; a platform *mutation* that forgets it is an
 * unauthenticated tenant create.
 *
 * Health commands are deliberately NOT covered: they live on `TenancyHealthController`, which is
 * a different class and carries no guard, because a liveness probe has no internal token and no
 * tenant. That exemption is a separate controller on purpose, not a per-method opt-out.
 */
@Injectable()
export class PlatformCommandGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const payload = (context.switchToRpc().getData() ?? {}) as InternalMessage & {
      tenantId?: unknown;
    };

    // Order is load-bearing: an unauthenticated caller must not be able to learn which tenantId
    // the platform commands accept by reading the scope refusal back.
    requireInternalServiceToken(payload);
    requirePlatformScope(payload);
    return true;
  }
}
