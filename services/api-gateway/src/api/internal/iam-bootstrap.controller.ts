import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { InternalServiceGuard } from '../../auth/internal-service.guard';
import {
  BindingUpsertSchema,
  PermissionUpsertSchema,
  RoleUpsertSchema,
} from '../../dto/iam.dto';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { IamService } from '../iam/iam.service';

const InternalIamDemoAccessBootstrapSchema = z.object({
  tenantId: z.string().trim().min(1).max(200),
  actorId: z.string().trim().min(1).max(200),
  permissions: z.array(PermissionUpsertSchema).max(500),
  roles: z.array(RoleUpsertSchema).max(100),
  bindings: z.array(BindingUpsertSchema).max(100),
});

type InternalIamDemoAccessBootstrapInput = z.infer<
  typeof InternalIamDemoAccessBootstrapSchema
>;

const InternalTenantDiscoverySchema = z.object({
  email: z.string().trim().email().max(320),
  tenants: z
    .array(
      z.object({
        realm: z
          .string()
          .trim()
          .regex(/^[A-Za-z0-9._-]+$/)
          .max(200),
        displayName: z.string().trim().min(1).max(200),
      }),
    )
    .max(50),
});

type InternalTenantDiscoveryInput = z.infer<
  typeof InternalTenantDiscoverySchema
>;

@ApiTags('internal')
@Controller('/api/internal/iam')
export class InternalIamBootstrapController {
  constructor(private readonly iamService: IamService) {}

  @Post('demo-access-bootstrap')
  @UseGuards(InternalServiceGuard)
  async bootstrapDemoAccess(
    @Body(new ZodValidationPipe(InternalIamDemoAccessBootstrapSchema))
    body: InternalIamDemoAccessBootstrapInput,
  ) {
    let permissionUpsertCount = 0;
    if (this.iamService.isCatalogGovernanceTenant(body.tenantId)) {
      for (const permission of body.permissions) {
        await this.iamService.upsertPermission(
          body.tenantId,
          body.actorId,
          permission,
        );
        permissionUpsertCount += 1;
      }
    }
    for (const role of body.roles) {
      await this.iamService.upsertRole(
        body.tenantId,
        role,
        body.actorId,
        role.id,
      );
    }
    for (const binding of body.bindings) {
      await this.iamService.upsertBinding(
        body.tenantId,
        binding,
        body.actorId,
        binding.id,
      );
    }
    return {
      ok: true,
      permissions: permissionUpsertCount,
      roles: body.roles.length,
      bindings: body.bindings.length,
    };
  }

  @Post('tenant-discovery')
  @UseGuards(InternalServiceGuard)
  async discoverTenantByKeycloakUser(
    @Body(new ZodValidationPipe(InternalTenantDiscoverySchema))
    body: InternalTenantDiscoveryInput,
  ) {
    return this.iamService.discoverTenantsByUserEmail(body.email, body.tenants);
  }
}
