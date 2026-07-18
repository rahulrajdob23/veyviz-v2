import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Request } from 'express';
import type { RequestUser } from '../../auth/types';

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
  canActivate(context: ExecutionContext): boolean {
    const request = context
      .switchToHttp()
      .getRequest<MobileAvailabilityRequest>();
    const path =
      String(request.url ?? '')
        .split('?')[0]
        ?.toLowerCase() ?? '';
    const tenantId = this.tenantId(request);

    if (
      !enabled('MOBILE_API_V1_ENABLED') ||
      !tenantId ||
      !allowedTenants().has(tenantId.toLowerCase())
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
