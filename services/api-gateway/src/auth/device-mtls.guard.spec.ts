import {
  ForbiddenException,
  type ExecutionContext,
} from '@nestjs/common';
import { DeviceMtlsGuard } from './device-mtls.guard';
import type { PermissionsResolverService } from './permissions-resolver.service';

function createHttpContext(req: {
  path?: string;
  headers?: Record<string, string | string[] | undefined>;
  user?: unknown;
}): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => req,
    }),
  } as unknown as ExecutionContext;
}

describe('DeviceMtlsGuard', () => {
  const originalEnforce = process.env.DEVICE_MTLS_ENFORCE;
  const originalRequirePermission = process.env.DEVICE_MTLS_REQUIRE_PERMISSION;

  afterEach(() => {
    process.env.DEVICE_MTLS_ENFORCE = originalEnforce;
    process.env.DEVICE_MTLS_REQUIRE_PERMISSION = originalRequirePermission;
    jest.clearAllMocks();
  });

  it('requires device action permission for mapped mTLS routes even when legacy flag is disabled', async () => {
    process.env.DEVICE_MTLS_ENFORCE = 'true';
    process.env.DEVICE_MTLS_REQUIRE_PERMISSION = 'false';
    const resolver = {
      resolvePermissions: jest.fn().mockResolvedValue([]),
    } as unknown as PermissionsResolverService;
    const guard = new DeviceMtlsGuard(resolver);

    const context = createHttpContext({
      path: '/api/device/publish-ticket',
      headers: {
        'x-client-cert-verified': 'SUCCESS',
        'x-client-cert-fingerprint': 'AA:BB',
        'x-client-cert-subject': 'CN=device-1,O=Veyviz',
        'x-client-cert-tenant': 'tenant-a',
      },
    });

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(resolver.resolvePermissions).toHaveBeenCalledWith(
      'tenant-a',
      'device',
      'device-1',
    );
  });
});
