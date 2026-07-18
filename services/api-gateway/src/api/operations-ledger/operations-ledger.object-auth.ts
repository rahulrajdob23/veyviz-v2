import { Injectable } from '@nestjs/common';
import { PermissionsResolverService } from '../../auth/permissions-resolver.service';
import type { RequestUser } from '../../auth/types';
import { expandPermissionAliases } from '../../auth/permission-aliases';

@Injectable()
export class OperationsLedgerObjectAuth {
  constructor(
    private readonly permissionsResolver: PermissionsResolverService,
  ) {}

  async resolveAllowedCameraIds(input: {
    tenantId: string;
    permissionId: string;
    user?: RequestUser;
    sourceIp?: string;
  }): Promise<string[] | undefined> {
    const principalIds = this.getPrincipalIds(input.user);
    if (!input.user || principalIds.length === 0) {
      return [];
    }
    const tokenPermissions = expandPermissionAliases(
      input.user.permissions ?? [],
    );
    if (tokenPermissions.has(input.permissionId)) {
      return undefined;
    }
    const globallyBoundPermissions = await Promise.all(
      principalIds.map((principalId) =>
        this.permissionsResolver.resolvePermissions(
          input.tenantId,
          input.user?.principalType ?? 'user',
          principalId,
          undefined,
          input.user?.jti,
        ),
      ),
    );
    if (
      globallyBoundPermissions.some((permissions) =>
        expandPermissionAliases(permissions).has(input.permissionId),
      )
    ) {
      return undefined;
    }
    return this.permissionsResolver.resolveAllowedCameraIds(
      input.tenantId,
      input.user.principalType ?? 'user',
      principalIds,
      input.permissionId,
      input.sourceIp?.trim() || undefined,
      input.user.jti,
    );
  }

  private getPrincipalIds(user?: RequestUser): string[] {
    if (!user) return [];
    return Array.from(
      new Set(
        [
          user.sub,
          ...(Array.isArray(user.principalIds) ? user.principalIds : []),
        ]
          .map((value) => value?.trim())
          .filter((value): value is string => Boolean(value)),
      ),
    );
  }
}
