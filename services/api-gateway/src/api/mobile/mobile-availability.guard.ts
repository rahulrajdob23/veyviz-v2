import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Request } from 'express';
import { readRequestPath } from '../../common/request-audit';
import type { RequestUser } from '../../auth/types';
import { catalogPublishesRealm } from './mobile-api-foundation';

type MobileAvailabilityRequest = Request & { user?: RequestUser };

const CAPABILITY_FLAGS = [
  {
    matches: (path: string) => path.startsWith('/api/mobile/v1/devices'),
    name: 'MOBILE_PUSH_ENABLED',
  },
  {
    matches: (path: string) => path.startsWith('/api/mobile/v1/live/'),
    name: 'MOBILE_STREAM_TOKEN_ENABLED',
  },
  {
    matches: (path: string) =>
      path.startsWith('/api/mobile/v1/recording-exports/') ||
      /^\/api\/mobile\/v1\/recordings\/[^/]+\/exports$/.test(path),
    name: 'MOBILE_RECORDING_EXPORT_ENABLED',
  },
  {
    matches: (path: string) => path.startsWith('/api/mobile/v1/lpr/'),
    name: 'MOBILE_LNPR_ENABLED',
  },
] as const;

@Injectable()
export class MobileAvailabilityGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<MobileAvailabilityRequest>();
    // Routed path, never `request.url`. Under an absolute-form request line `request.url` is
    // `http://host/api/mobile/v1/devices`, so every CAPABILITY_FLAGS matcher missed and the
    // per-capability check below was skipped entirely — a switched-off surface (push, stream
    // tokens, recording export, LNPR) was served. Fail closed on an unclassifiable path for the
    // same reason: this guard's whole job is to make a disabled surface absent, and it cannot do
    // that for a route it cannot name.
    const path = readRequestPath(request);
    const tenantId = this.tenantId(request);

    if (path === undefined || !enabled('MOBILE_API_V1_ENABLED') || !tenantId) {
      throw unavailable();
    }

    // WALL 1 OF THE PHONE APP, AND THE ONE THAT MADE EVERY OTHER ONE UNREACHABLE. This guard runs
    // before every mobile route including all four auth doors, so a customer outside the static
    // `MOBILE_API_V1_ALLOWED_TENANTS` was 404 `mobile_api_unavailable` — the phone could not even
    // fetch a sign-in configuration for a workspace whose realm existed and whose catalog entry
    // said ACTIVE. The env list is consulted first and unchanged, so this only ever ADDS a realm;
    // see `catalogPublishesRealm` for why it is keyed on every lifecycle state rather than the
    // ACTIVE-only roster, and for the owner decision that supersedes AUTH-001's per-tenant half.
    if (
      !allowedTenants().has(tenantId.toLowerCase()) &&
      !(await catalogPublishesRealm(tenantId))
    ) {
      throw unavailable();
    }

    const capability = CAPABILITY_FLAGS.find((entry) => entry.matches(path));
    if (capability && !enabled(capability.name)) {
      throw unavailable();
    }

    return true;
  }

  private tenantId(request: MobileAvailabilityRequest): string | undefined {
    const userTenant = cleanString(request.user?.tenantId);
    if (userTenant) return userTenant;

    const queryTenant = cleanString(request.query?.tenantId);
    if (queryTenant) return queryTenant;

    if (request.body && typeof request.body === 'object') {
      return cleanString((request.body as Record<string, unknown>).tenantId);
    }

    return undefined;
  }
}

function enabled(name: string): boolean {
  return (
    String(process.env[name] ?? '')
      .trim()
      .toLowerCase() === 'true'
  );
}

function allowedTenants(): Set<string> {
  return new Set(
    String(process.env.MOBILE_API_V1_ALLOWED_TENANTS ?? '')
      .split(',')
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean),
  );
}

function cleanString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim();
  return normalized.length > 0 ? normalized : undefined;
}

function unavailable(): NotFoundException {
  return new NotFoundException('mobile_api_unavailable');
}
