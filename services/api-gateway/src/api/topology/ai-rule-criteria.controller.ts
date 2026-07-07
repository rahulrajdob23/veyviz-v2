import {
  BadRequestException,
  Body,
  Controller,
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
import { AiRuleCriteriaService } from './ai-rule-criteria.service';

@ApiTags('ai-rule-criteria')
@Controller('api/topology/cameras')
export class AiRuleCriteriaController {
  constructor(private readonly aiRuleCriteria: AiRuleCriteriaService) {}

  @Get(':registryId/ai-rule-criteria')
  @Roles('admin', 'viewer')
  @RequirePermission('topology.ai_rule_criteria.read')
  list(
    @Tenant() tenantId: string,
    @Param('registryId') registryId: string,
    @Query('calibrationVersion') calibrationVersion?: string,
  ) {
    return this.aiRuleCriteria.list(
      tenantId,
      registryId,
      this.parseOptionalPositiveInteger(
        calibrationVersion,
        'calibrationVersion',
      ),
    );
  }

  @Get(':registryId/ai-rule-criteria/active/:calibrationVersion')
  @Roles('admin', 'viewer')
  @RequirePermission('topology.ai_rule_criteria.read')
  activeForCalibration(
    @Tenant() tenantId: string,
    @Param('registryId') registryId: string,
    @Param('calibrationVersion') calibrationVersion: string,
  ) {
    return this.aiRuleCriteria.activeForCalibration(
      tenantId,
      registryId,
      this.parsePositiveInteger(calibrationVersion, 'calibrationVersion'),
    );
  }

  @Post(':registryId/ai-rule-criteria')
  @Roles('admin')
  @RequirePermission('topology.ai_rule_criteria.write')
  activate(
    @Tenant() tenantId: string,
    @Param('registryId') registryId: string,
    @Body() body: Record<string, unknown>,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.aiRuleCriteria.activate(
      tenantId,
      registryId,
      body as unknown as Record<string, unknown>,
      req.user?.sub,
    );
  }

  private parseOptionalPositiveInteger(
    value: string | undefined,
    fieldName: string,
  ) {
    if (value === undefined || value.trim() === '') {
      return undefined;
    }
    return this.parsePositiveInteger(value, fieldName);
  }

  private parsePositiveInteger(value: string, fieldName: string) {
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      throw new BadRequestException(`${fieldName} must be a positive integer`);
    }
    return parsed;
  }
}
