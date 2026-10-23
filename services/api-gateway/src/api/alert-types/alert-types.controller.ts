import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ZodValidationPipe } from '../../common/zod.pipe';
import {
  AlertTypeCreateInput,
  AlertTypeCreateSchema,
  AlertTypeIdParamSchema,
  AlertTypeLoadDefaultsInput,
  AlertTypeLoadDefaultsSchema,
  AlertTypeUpdateInput,
  AlertTypeUpdateSchema,
} from '../../dto/alert-types.dto';
import { Roles } from '../../auth/roles.decorator';
import { RequirePermission } from '../../auth/permissions.decorator';
import { Tenant } from '../../auth/tenant.decorator';
import {
  AlertTypesGatewayContract,
  type AlertTypesGatewayOptions,
} from './alert-types.service-contract';
import { DrawingRevisionsService } from '../topology/drawing-revisions.service';

type AlertTypesTraceHeaders = {
  traceparent?: string;
  tracestate?: string;
  requestId?: string;
  correlationId?: string;
  'x-request-id'?: string;
  'x-correlation-id'?: string;
};

@ApiTags('alert-types')
@Controller('api/alert-types')
export class AlertTypesController {
  constructor(
    private readonly service: AlertTypesGatewayContract,
    private readonly drawingRules: DrawingRevisionsService,
  ) {}

  @Get()
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.alerts.read')
  list(
    @Tenant() tenantId: string,
    @Headers() headers?: AlertTypesTraceHeaders,
  ) {
    const options = this.toGatewayOptions(headers);
    return options
      ? this.service.list(tenantId, options)
      : this.service.list(tenantId);
  }

  @Post()
  @Roles('admin')
  @RequirePermission('alerts.types.configure')
  create(
    @Body(new ZodValidationPipe(AlertTypeCreateSchema))
    body: AlertTypeCreateInput,
    @Tenant() tenantId: string,
    @Headers() headers?: AlertTypesTraceHeaders,
  ) {
    const options = this.toGatewayOptions(headers);
    return options
      ? this.service.create(body, tenantId, options)
      : this.service.create(body, tenantId);
  }

  @Post('load-defaults')
  @Roles('admin')
  @RequirePermission('alerts.types.configure')
  loadDefaults(
    @Body(new ZodValidationPipe(AlertTypeLoadDefaultsSchema))
    body: AlertTypeLoadDefaultsInput,
    @Tenant() tenantId: string,
    @Headers() headers?: AlertTypesTraceHeaders,
  ) {
    const options = this.toGatewayOptions(headers);
    return options
      ? this.service.loadDefaults(body, tenantId, options)
      : this.service.loadDefaults(body, tenantId);
  }

  @Patch(':id')
  @Roles('admin')
  @RequirePermission('alerts.types.configure')
  async update(
    @Param(new ZodValidationPipe(AlertTypeIdParamSchema))
    params: { id: string },
    @Body(new ZodValidationPipe(AlertTypeUpdateSchema))
    body: AlertTypeUpdateInput,
    @Tenant() tenantId: string,
    @Headers() headers?: AlertTypesTraceHeaders,
  ) {
    const options = this.toGatewayOptions(headers);
    if (
      body.enabled === false ||
      body.scope !== undefined ||
      body.key !== undefined
    ) {
      await this.refuseWhenDrawingRulesReference(
        params.id,
        tenantId,
        options,
        'disable, remap, or change scope for',
      );
    }
    return options
      ? this.service.update(params.id, body, tenantId, options)
      : this.service.update(params.id, body, tenantId);
  }

  @Delete(':id')
  @Roles('admin')
  @RequirePermission('alerts.types.configure')
  async remove(
    @Param(new ZodValidationPipe(AlertTypeIdParamSchema))
    params: {
      id: string;
    },
    @Tenant() tenantId: string,
    @Headers() headers?: AlertTypesTraceHeaders,
  ) {
    const options = this.toGatewayOptions(headers);
    await this.refuseWhenDrawingRulesReference(params.id, tenantId, options);
    return options
      ? this.service.delete(params.id, tenantId, options)
      : this.service.delete(params.id, tenantId);
  }

  /**
   * pack-14 §2.1: "Deleting a referenced Alert Type returns HTTP 409 until rules are remapped or
   * deactivated."
   *
   * Neither owner can answer this alone — Alerts holds the type and Topology holds the rules — so
   * the gateway, which already talks to both, asks. FAIL CLOSED: if Topology cannot be reached the
   * call throws and the delete does not happen, because "I could not check" is not "nothing
   * references it", and the cost of the wrong answer is a live rule pointing at a type that is
   * gone.
   */
  private async refuseWhenDrawingRulesReference(
    id: string,
    tenantId: string,
    options?: AlertTypesGatewayOptions,
    action = 'delete',
  ) {
    const rows = (await (options
      ? this.service.list(tenantId, options)
      : this.service.list(tenantId))) as unknown as Array<{
      id?: string;
      key?: string;
    }>;
    // The route takes either identifier. A type this tenant does not have is not this guard's to
    // answer — the owner's own refusal is the right one, and inventing a 404 here would tell an
    // unauthorised caller which ids exist.
    const target = (rows ?? []).find((row) => row.id === id || row.key === id);
    if (!target?.key) {
      return;
    }
    const answer = (await this.drawingRules.alertTypeReferences(
      tenantId,
      target.key,
    )) as {
      data?: Array<{ ruleId: string; registryId: string; name: string }>;
    };
    const rules = answer?.data ?? [];
    if (rules.length === 0) {
      return;
    }
    throw new ConflictException({
      message: `cannot ${action} alert type ${target.key}; it is used by ${rules.length} active drawing rule(s)`,
      code: 'alert_type_referenced',
      alertTypeKey: target.key,
      rules,
    });
  }

  private toGatewayOptions(
    headers?: AlertTypesTraceHeaders,
  ): AlertTypesGatewayOptions | undefined {
    const trace = {
      traceparent: this.cleanHeader(headers?.traceparent),
      tracestate: this.cleanHeader(headers?.tracestate),
      requestId: this.cleanHeader(
        headers?.requestId ?? headers?.['x-request-id'],
      ),
      correlationId: this.cleanHeader(
        headers?.correlationId ?? headers?.['x-correlation-id'],
      ),
    };

    const filteredTrace = Object.fromEntries(
      Object.entries(trace).filter(([, value]) => value),
    );

    return Object.keys(filteredTrace).length > 0
      ? { trace: filteredTrace }
      : undefined;
  }

  private cleanHeader(value?: string) {
    const trimmed = value?.trim();
    return trimmed || undefined;
  }
}
