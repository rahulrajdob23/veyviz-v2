import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { RequirePermission } from '../../auth/permissions.decorator';
import { Roles } from '../../auth/roles.decorator';
import { Tenant } from '../../auth/tenant.decorator';
import type { RequestUser } from '../../auth/types';
import { DrawingRevisionsService } from './drawing-revisions.service';

/**
 * Pack-14 Phase B routes: geometry, measurement bindings and drawing rules as revisions, plus the
 * deactivate and delete `ai_rule_criteria` never had (ADR-009 decision 5).
 *
 * PERMISSIONS ARE THE EXISTING KEYS AND NO NEW GATE IS ADDED, and that is a decision rather than
 * laziness. Pack-13 D15b rules drawing a BASE TOOL belonging to no module and no tier — "a fence
 * that withholds a drawing key is a defect, not a tier" — so `topology.ai_rule_criteria.read` and
 * `.write` are already in every tenant's ability universe through the `site-topology` capability
 * pack, and inventing a `topology.drawing_rules.*` pair would create exactly the fence D15b
 * forbids on the day someone composed modules without it.
 *
 * `@Roles('admin')` on the write routes does not replace the permission — the guard chain requires
 * BOTH, so an admin without `topology.ai_rule_criteria.write` is still refused. A viewer holds the
 * read routes and nothing else.
 */
@ApiTags('drawing-revisions')
@Controller('api/topology/cameras')
export class DrawingRevisionsController {
  constructor(private readonly drawingRevisions: DrawingRevisionsService) {}

  @Get(':registryId/drawing-geometry')
  @Roles('admin', 'viewer')
  @RequirePermission('topology.ai_rule_criteria.read')
  listGeometry(
    @Tenant() tenantId: string,
    @Param('registryId') registryId: string,
    @Query('calibrationVersion') calibrationVersion?: string,
  ) {
    return this.drawingRevisions.listGeometry(
      tenantId,
      registryId,
      this.optionalPositiveInteger(calibrationVersion),
    );
  }

  @Post(':registryId/drawing-geometry')
  @Roles('admin')
  @RequirePermission('topology.ai_rule_criteria.write')
  activateGeometry(
    @Tenant() tenantId: string,
    @Param('registryId') registryId: string,
    @Body() body: Record<string, unknown>,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.drawingRevisions.activateGeometry(
      tenantId,
      registryId,
      body,
      req.user?.sub,
    );
  }

  @Get(':registryId/measurement-bindings')
  @Roles('admin', 'viewer')
  @RequirePermission('topology.ai_rule_criteria.read')
  listBindings(
    @Tenant() tenantId: string,
    @Param('registryId') registryId: string,
    @Query('calibrationVersion') calibrationVersion?: string,
  ) {
    return this.drawingRevisions.listBindings(
      tenantId,
      registryId,
      this.optionalPositiveInteger(calibrationVersion),
    );
  }

  @Post(':registryId/measurement-bindings')
  @Roles('admin')
  @RequirePermission('topology.ai_rule_criteria.write')
  activateBinding(
    @Tenant() tenantId: string,
    @Param('registryId') registryId: string,
    @Body() body: Record<string, unknown>,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.drawingRevisions.activateBinding(
      tenantId,
      registryId,
      body,
      req.user?.sub,
    );
  }

  @Post(':registryId/measurement-bindings/:measurementBindingId/deactivate')
  @Roles('admin')
  @RequirePermission('topology.ai_rule_criteria.write')
  deactivateBinding(
    @Tenant() tenantId: string,
    @Param('registryId') registryId: string,
    @Param('measurementBindingId') measurementBindingId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.drawingRevisions.deactivateBinding(
      tenantId,
      registryId,
      measurementBindingId,
      req.user?.sub,
    );
  }

  @Get(':registryId/drawing-rules')
  @Roles('admin', 'viewer')
  @RequirePermission('topology.ai_rule_criteria.read')
  listRules(
    @Tenant() tenantId: string,
    @Param('registryId') registryId: string,
    @Query('calibrationVersion') calibrationVersion?: string,
  ) {
    return this.drawingRevisions.listRules(
      tenantId,
      registryId,
      this.optionalPositiveInteger(calibrationVersion),
    );
  }

  @Get(':registryId/drawing-rules/:ruleId/revisions')
  @Roles('admin', 'viewer')
  @RequirePermission('topology.ai_rule_criteria.read')
  listRuleRevisions(
    @Tenant() tenantId: string,
    @Param('registryId') registryId: string,
    @Param('ruleId') ruleId: string,
  ) {
    return this.drawingRevisions.listRuleRevisions(
      tenantId,
      registryId,
      ruleId,
    );
  }

  @Post(':registryId/drawing-rules')
  @Roles('admin')
  @RequirePermission('topology.ai_rule_criteria.write')
  activateRule(
    @Tenant() tenantId: string,
    @Param('registryId') registryId: string,
    @Body() body: Record<string, unknown>,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.drawingRevisions.activateRule(
      tenantId,
      registryId,
      body,
      req.user?.sub,
    );
  }

  /** The switch-off. A rule that cannot be turned off is the defect this route closes. */
  @Post(':registryId/drawing-rules/:ruleId/deactivate')
  @Roles('admin')
  @RequirePermission('topology.ai_rule_criteria.write')
  deactivateRule(
    @Tenant() tenantId: string,
    @Param('registryId') registryId: string,
    @Param('ruleId') ruleId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.drawingRevisions.deactivateRule(
      tenantId,
      registryId,
      ruleId,
      req.user?.sub,
    );
  }

  /** Tombstone, not erasure — the rule leaves the product and its revisions stay answerable. */
  @Delete(':registryId/drawing-rules/:ruleId')
  @Roles('admin')
  @RequirePermission('topology.ai_rule_criteria.write')
  deleteRule(
    @Tenant() tenantId: string,
    @Param('registryId') registryId: string,
    @Param('ruleId') ruleId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.drawingRevisions.deleteRule(
      tenantId,
      registryId,
      ruleId,
      req.user?.sub,
    );
  }

  @Get(':registryId/measurement-config-projection')
  @Roles('admin', 'viewer')
  @RequirePermission('topology.ai_rule_criteria.read')
  readProjection(
    @Tenant() tenantId: string,
    @Param('registryId') registryId: string,
    // A projection is ONE camera at ONE calibration version. Without a version the current one
    // answers; naming one is how a screen reads the set a rule drawn against an older calibration
    // still belongs to.
    @Query('calibrationVersion') calibrationVersion?: string,
  ) {
    return this.drawingRevisions.readProjection(
      tenantId,
      registryId,
      this.optionalPositiveInteger(calibrationVersion),
    );
  }

  private optionalPositiveInteger(value: string | undefined) {
    if (value === undefined || value.trim() === '') {
      return undefined;
    }
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      throw new BadRequestException(
        'calibrationVersion must be a positive integer',
      );
    }
    return parsed;
  }
}
