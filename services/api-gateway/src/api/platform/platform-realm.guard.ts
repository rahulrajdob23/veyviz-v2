import {
  ForbiddenException,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { readRequestPath } from '../../common/request-audit';
import type { RequestUser } from '../../auth/types';

type PlatformRealmRequest = {
  user?: RequestUser;
  path?: unknown;
  method?: string;
};

/** `/api/platform` and everything under it. Matched on the path, not per-route, so a route added
 * by a later work item is covered by being written, not by remembering to decorate it. */
export function isPlatformRoutePath(path: string): boolean {
  return path === '/api/platform' || path.startsWith('/api/platform/');
}

/**
 * The operator realm, as deployment declares it. **No default, deliberately.**
 *
 * Unset means every caller is refused, including real operators. A default would open a
 * cross-tenant console on any cell whose values file forgot the key, and the failure mode of the
 * wrong default is silent and total — exactly the shape of a gate that fails open. `l3-1.md`
 * makes the same choice on the web side for the same reason.
 */
export function readPlatformOperatorRealm(
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  return env.PLATFORM_OPERATOR_REALM?.trim() || undefined;
}

/**
 * The structural half of platform access: the caller's own realm, checked before any permission is
 * evaluated.
 *
 * `platform.tenants.view` alone is not sufficient, and this is not defence in depth for its own
 * sake. `CANONICAL_PERMISSION_CATALOG` is global, so a customer-tenant admin can bind any catalog
 * key — including `platform.*` — to a role inside their own tenant, and a `permissions` claim on
 * the token is trusted by `PermissionsGuard` without any IAM lookup at all
 * (`permissions.guard.ts` reads `req.user.permissions` straight into the allow set). Either path
 * lets a customer realm hold the string. Neither can change which realm issued the token.
 *
 * **Two different identifiers, and conflating them broke this guard once already:**
 * - the **operator realm** is `PLATFORM_OPERATOR_REALM`, set per cell (`veyviz-staging`,
 *   `veyviz-product`). It is what an operator signs in to, so it is what `OidcGuard` pins
 *   `req.user.tenantId` to, and it is what this guard compares against.
 * - `PLATFORM_TENANT_ID` (`'platform'`) stays the **internal-RPC scope** on the fan-out, because
 *   that is the governance tenant `services/tenancy` authorises against. It is not a realm and no
 *   human signs in to it.
 *
 * An earlier version compared the caller's realm to `PLATFORM_TENANT_ID`. That refused every
 * operator who followed the deployment contract while looking perfectly secure.
 *
 * `req.user.tenantId` is trustworthy here specifically because `OidcGuard` has already rejected
 * any token whose `tenantId` claim disagrees with its issuer realm — this reads a verified value,
 * never a caller-supplied one.
 *
 * IAM refusing `platform.*` bindings outside the operator realm is the other half and is L2's
 * (contract request `l1-1.md`). This guard does not depend on that landing.
 *
 * Registered as an APP_GUARD in `app.module.ts` immediately after `OidcGuard` — it needs
 * `req.user`, and it must run before `PermissionsGuard` so a refused caller never reaches a
 * permission evaluation, and never produces an `allow` policy-audit record for a request that was
 * in fact refused. That ordering is asserted in `app.module.spec.ts`.
 */
@Injectable()
export class PlatformRealmGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    // Scoped to HTTP so a future ws/rpc context cannot be refused by a rule about URL paths that
    // does not apply to it. The gateway has no Nest ws or microservice handlers today (checked:
    // no @WebSocketGateway, @MessagePattern or @EventPattern anywhere in this service), so this
    // is a guard against a later one being added, not a live branch.
    if (context.getType() !== 'http') {
      return true;
    }

    const req = context.switchToHttp().getRequest<PlatformRealmRequest>();
    const path = readRequestPath(req);

    // Fail CLOSED. An unclassifiable request cannot be shown to be a non-platform request, and
    // "I could not tell" must never resolve to "let it through" on the only realm gate there is.
    if (path === undefined) {
      throw new ForbiddenException('request path could not be determined');
    }

    // CORS preflight carries no credential, so there is nothing to judge in either direction.
    if (req.method === 'OPTIONS') {
      return true;
    }

    const operatorRealm = readPlatformOperatorRealm();

    if (!isPlatformRoutePath(path)) {
      // THE INVERSE FENCE. `OidcGuard.verifiableRealms()` admits the operator realm's issuer for
      // EVERY bearer request, not only platform ones — it has to, because a token is verified
      // before anything knows which route it is for. Without this, an operator token authenticated
      // against ordinary customer-facing controllers, and some authenticated routes carry no role
      // or permission fence at all (`legal.controller.ts` `@Get('current')`), so nothing further
      // down the chain would have stopped it.
      //
      // Refused HERE rather than in each controller: this guard already holds both the path and
      // the verified realm, and a rule spread across controllers is a rule the next controller
      // forgets. An operator is not a customer — they have no cameras, alerts or site — so the
      // whole non-platform surface is refused for them by default rather than by remembering.
      //
      // Measured before writing this: the operator console calls `/api/platform/*` and nothing
      // else, so no console function depends on the surface being open.
      //
      // `req.user?.tenantId` is a value `OidcGuard` has already reconciled against the token's
      // issuer, so this cannot be spoofed by a claim. An absent user, a device or a service client
      // is untouched — refusing those here would be a new outage rather than a fix.
      if (operatorRealm && req.user?.tenantId === operatorRealm) {
        throw new ForbiddenException(
          'operator realm is confined to the platform surface',
        );
      }
      return true;
    }

    if (!operatorRealm) {
      throw new ForbiddenException('platform operator realm is not configured');
    }

    // Exact match, not case-folded: Keycloak realm names are case-sensitive, so folding could
    // admit a token from a *different* realm that happens to differ only in case.
    // `?.` is load-bearing: no authenticated user must fail closed here too, not fall through to
    // a later guard that might not run on this path.
    if (req.user?.tenantId !== operatorRealm) {
      throw new ForbiddenException('platform operator realm required');
    }

    return true;
  }
}
