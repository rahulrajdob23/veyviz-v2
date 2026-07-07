import {
  Body,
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
  constructor(private readonly service: AlertTypesGatewayContract) {}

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
  update(
    @Param(new ZodValidationPipe(AlertTypeIdParamSchema))
    params: { id: string },
    @Body(new ZodValidationPipe(AlertTypeUpdateSchema))
    body: AlertTypeUpdateInput,
    @Tenant() tenantId: string,
    @Headers() headers?: AlertTypesTraceHeaders,
  ) {
    const options = this.toGatewayOptions(headers);
    return options
      ? this.service.update(params.id, body, tenantId, options)
      : this.service.update(params.id, body, tenantId);
  }

  @Delete(':id')
  @Roles('admin')
  @RequirePermission('alerts.types.configure')
  remove(
    @Param(new ZodValidationPipe(AlertTypeIdParamSchema))
    params: {
      id: string;
    },
    @Tenant() tenantId: string,
    @Headers() headers?: AlertTypesTraceHeaders,
  ) {
    const options = this.toGatewayOptions(headers);
    return options
      ? this.service.delete(params.id, tenantId, options)
      : this.service.delete(params.id, tenantId);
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
