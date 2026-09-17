import {
  CanActivate,
  ExecutionContext,
  HttpException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Request } from 'express';
import { LegalService } from '../api/legal/legal.service';
import { readPlatformOperatorRealm } from '../api/platform/platform-realm.guard';
import {
  getRequestAuditMetadata,
  readRequestPath,
} from '../common/request-audit';
import type { RequestUser } from './types';

const ALLOWED_EXACT_PATHS = new Set([
  '/health/live',
  '/health/ready',
  '/health/deep',
  '/api/health',
  '/api/healthz',
  '/api/healthz/deep',
  '/api/legal/current',
  '/api/legal/me',
  // Reachable by staff too — see the operator exemption below for why the inverse fence in
  // `PlatformRealmGuard` is the only thing stopping a staff POST here, and must stay that way.
  '/api/legal/accept',
  '/api/legal/public/current',
  '/api/iam/me',
  '/api/iam/account/sessions',
  '/api/iam/account/sessions/logout',
  '/api/mobile/v1/auth/config',
  '/api/mobile/v1/auth/login',
  '/api/mobile/v1/auth/exchange',
  '/api/mobile/v1/auth/login-internal',
  '/api/mobile/v1/auth/refresh',
  '/api/mobile/v1/auth/logout',
]);

const ALLOWED_PREFIXES = ['/api/auth/', '/api/internal/'];

@Injectable()
export class LegalAcceptanceGuard implements CanActivate {
  constructor(private readonly legalService: LegalService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context
      .switchToHttp()
      .getRequest<Request & { user?: RequestUser; id?: string }>();
    // `undefined` means the routed path could not be determined. Both remaining early exits below
    // are EXEMPTIONS from the gate, so "I could not tell" has to fall on the GATED side — it must
    // decline the exemption, not grant it.
    //
    // Note the polarity, because it is the opposite of a naive fail-closed guard: "closed" here is
    // *withhold the exemption and run the acceptance check*, never *reject the request*. Turning
    // an unclassifiable path into a refusal would 428 every non-/api/ route, which are deliberately
    // ungated. This is exactly the direction the bug got wrong — reading `originalUrl`, an
    // absolute-form request line looked like `http://host/api/...`, failed `startsWith('/api/')`
    // and took the non-API exemption, skipping the acceptance gate on every API route.
    const path = readRequestPath(req);

    if (req.method === 'OPTIONS') {
      return true;
    }
    if (path !== undefined && this.isAllowedBeforeAcceptance(path)) {
      return true;
    }

    const user = req.user;
    if (!user) {
      return true;
    }
    const principalType = user.principalType ?? 'user';
    if (principalType !== 'user') {
      return true;
    }

    // STAFF ARE NOT CUSTOMERS, so the customer legal gate does not apply to them.
    //
    // The three documents this gate enforces are CUSTOMER END-USER TERMS — privacy policy, AI
    // acceptable use, terms and conditions — written for the party that operates cameras on their
    // own site ("Use Veyviz only for authorized business security..."). A Veyviz staff member
    // signing in to the operator console has no cameras, no site and no customers; their
    // obligations to Veyviz are contractual, not click-through.
    //
    // Seeding those documents onto the operator realm was considered and REFUSED by the owner. It
    // would not merely be tidy-looking: `legal_acceptances` is an audit record, and a row saying
    // "this staff member accepted the customer end-user terms" is a false statement about a party
    // that never agreed to them, written into the one table whose value is that it is true.
    //
    // If Veyviz ever wants staff-specific terms, that is a NEW document type with its own
    // acceptance flow, and this exemption NARROWS to "exempt from the customer documents" rather
    // than disappearing.
    //
    // Keyed on the CONFIGURED operator realm — the same reader `PlatformRealmGuard` uses, so the
    // realm gate and this exemption cannot drift apart — and never on a role, a path, or an email
    // domain, each of which a customer tenant can hold or reach.
    //
    // FAIL CLOSED in this guard's own sense of the word, stated above: an unset, empty or
    // whitespace realm yields `undefined`, no request matches, and every caller is gated exactly as
    // they are today. A cell that forgot the key loses the exemption, never the gate.
    //
    // EXACT MATCH. NEVER CASE-FOLDED, and here that is not merely the tidy choice `PlatformRealmGuard`
    // makes for the same reason (`platform-realm.guard.ts:128-129`) — folding is CONSTRUCTIBLE ABUSE.
    // Keycloak realm names are case-sensitive and `OidcGuard.isSafeRealmName` admits mixed case, so a
    // CUSTOMER realm may legally be named `Veyviz-Operators` while this cell is configured
    // `veyviz-operators`. Such a token verifies (its realm is in the customer allowlist), passes the
    // inverse fence (an exact `!==`, so no 403), reaches here — and under a folded comparison EVERY
    // USER IN THAT CUSTOMER TENANT is exempted from the compliance gate across the whole customer API
    // surface, invisibly, since they never touch the operator console.
    //
    // Surrounding whitespace needs no handling and no test: `readPlatformOperatorRealm` trims
    // (`platform-realm.guard.ts:33`) and `OidcGuard.resolveTenantId` trims both the `tenant_id` claim
    // and the issuer-derived realm (`oidc.guard.ts:664-678`), so a padded value cannot exist on
    // either side of this comparison.
    //
    // DO NOT "FIX" THE INVERSE FENCE TO LET STAFF REACH `/api/legal/accept`. That path is in
    // `ALLOWED_EXACT_PATHS` above, so `PlatformRealmGuard`'s non-platform refusal is the ONLY thing
    // stopping a staff POST to it — and that POST would write exactly the false `legal_acceptances`
    // row the owner refused: a staff member recorded as having accepted customer end-user terms.
    // The console has no reason to call it; opening the fence for "completeness" reintroduces the
    // whole defect this exemption exists to avoid.
    const operatorRealm = readPlatformOperatorRealm();
    if (operatorRealm !== undefined && user.tenantId === operatorRealm) {
      return true;
    }
    if (path !== undefined && !path.startsWith('/api/')) {
      return true;
    }

    const metadata = getRequestAuditMetadata(req);
    let allowed = false;
    try {
      allowed = await this.legalService.hasAcceptedAllRequiredDocuments({
        tenantId: user.tenantId,
        principalType,
        principalId: user.sub,
        email: user.email,
        requestId: metadata.requestId,
      });
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw new ServiceUnavailableException(
        'legal acceptance check unavailable',
      );
    }

    if (allowed) {
      return true;
    }

    throw new HttpException(
      {
        code: 'LEGAL_ACCEPTANCE_REQUIRED',
        message:
          'You must accept the current legal documents before using Veyviz.',
        redirectTo: '/legal/accept',
      },
      428,
    );
  }

  private isAllowedBeforeAcceptance(path: string) {
    return (
      ALLOWED_EXACT_PATHS.has(path) ||
      ALLOWED_PREFIXES.some((prefix) => path.startsWith(prefix))
    );
  }
}
