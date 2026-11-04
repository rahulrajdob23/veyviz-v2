import { Body, Controller, Get, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  AlertCreateInput,
  AlertCreateSchema,
  AlertsListQuery,
  AlertsListQuerySchema,
} from '../../dto/common';
import {
  DeliveryQuerySchema,
  type DeliveryQueryInput,
} from '../../dto/delivery-query.dto';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { AlertsService } from './alerts.service';
import { getRequestAuditMetadata } from '../../common/request-audit';
import { Tenant } from '../../auth/tenant.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RequirePermission } from '../../auth/permissions.decorator';
import type { Request } from 'express';
import type { RequestUser } from '../../auth/types';
import { z } from 'zod';
import { ManualIncidentInputSchema, type ManualIncidentInput } from '@veyviz/contracts/dist/manual-incident-v1';
import { readProviderCallbackEnvelope } from '../../common/provider-callback-transport';
import {
  AlertPreferencesPatchSchema, AlertTriageRequestSchema,
  type AlertPreferencesPatch, type AlertTriageRequest,
} from '@veyviz/contracts/dist/alerts-workspace';

const NotificationRoutingSchema = z.object({
  recipients: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(160),
        label: z.string().trim().min(1).max(160),
        contact: z.string().trim().min(1).max(320),
        channel: z.enum(['email', 'whatsapp']),
        locale: z.enum(['en', 'ar']).optional(),
      }),
    )
    .max(100),
});

type NotificationRoutingInput = z.infer<typeof NotificationRoutingSchema>;
const I4BindingSchema = z.object({ recipientId: z.string().trim().min(1).max(160), principalId: z.string().trim().min(1).max(160), consent: z.enum(['opted_in','opted_out']), subscriptions: z.object({ groupOpen: z.boolean(), eventTypes: z.array(z.string().min(1).max(64).regex(/^[a-z0-9_\-:.]+$/i)).max(100).refine(v => new Set(v).size === v.length) }).strict().optional(), expectedRevision: z.number().int().safe().positive(), commandId: z.string().trim().min(1).max(160) }).strict();

@ApiTags('alerts')
@Controller('api/alerts')
export class AlertsController {
  constructor(private readonly alertsService: AlertsService) {}

  @Post('provider-delivery-callbacks/v1')
  providerDeliveryCallback(@Req() req: Request) {
    return this.alertsService.ingestProviderDeliveryCallback(
      readProviderCallbackEnvelope(req),
    );
  }

  @Get()
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.alerts.read')
  list(
    @Query(new ZodValidationPipe(AlertsListQuerySchema))
    query: AlertsListQuery,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    const auditRequestId = getRequestAuditMetadata(req).requestId;
    const requestId = /^[a-zA-Z0-9._:-]{1,128}$/.test(auditRequestId) ? auditRequestId : undefined;
    return this.alertsService.list(query, tenantId, req.user, sourceIp, requestId);
  }

  @Get('taxonomy')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.alerts.read')
  taxonomy(@Tenant() tenantId: string) {
    return this.alertsService.taxonomy(tenantId);
  }

  @Get('facets')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.alerts.read')
  facets(
    @Query(new ZodValidationPipe(AlertsListQuerySchema)) query: AlertsListQuery,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.alertsService.facets(query, tenantId, req.user, req.ip ?? req.socket?.remoteAddress);
  }

  @Get('preferences')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.alerts.read')
  preferences(@Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser }) {
    return this.alertsService.preferences(tenantId, req.user, req.ip ?? req.socket?.remoteAddress);
  }

  @Patch('preferences')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.alerts.read')
  updatePreferences(
    @Body(new ZodValidationPipe(AlertPreferencesPatchSchema)) body: AlertPreferencesPatch,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.alertsService.updatePreferences(body, tenantId, req.user, req.ip ?? req.socket?.remoteAddress);
  }

  @Patch('incidents/:incidentId/lifecycle')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.alerts.write')
  transitionIncident(
    @Param('incidentId') incidentId: string,
    @Body(new ZodValidationPipe(AlertTriageRequestSchema)) body: AlertTriageRequest,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.alertsService.transitionIncident(incidentId, body, tenantId, req.user, req.ip ?? req.socket?.remoteAddress);
  }

  @Get('notification-routing')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.types.configure')
  notificationRouting(@Tenant() tenantId: string) {
    return this.alertsService.getNotificationRouting(tenantId);
  }

  @Put('notification-routing')
  @Roles('admin')
  @RequirePermission('alerts.types.configure')
  setNotificationRouting(
    @Body(new ZodValidationPipe(NotificationRoutingSchema))
    body: NotificationRoutingInput,
    @Tenant() tenantId: string,
  ) {
    return this.alertsService.setNotificationRouting(tenantId, body);
  }

  @Get('notification-routing/i4-binding')
  @Roles('admin')
  @RequirePermission('alerts.types.configure')
  getI4Bindings(@Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser }) {
    return this.alertsService.getI4Bindings(tenantId, req.user, req.ip ?? req.socket?.remoteAddress);
  }

  @Put('notification-routing/i4-binding')
  @Roles('admin')
  @RequirePermission('alerts.types.configure')
  setI4Binding(@Body(new ZodValidationPipe(I4BindingSchema)) body: z.infer<typeof I4BindingSchema>, @Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser }) {
    return this.alertsService.setI4Binding(tenantId, body, req.user, req.ip ?? req.socket?.remoteAddress);
  }

  @Get('stats')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.stats.read')
  stats(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('severity') severity?: string,
    @Query('siteId') siteId?: string,
    @Query('view') view?: string,
    @Query('includeBuckets') includeBuckets?: string,
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.alertsService.stats({
      tenantId,
      from,
      to,
      severity,
      siteId,
      view: z.enum(['incidents', 'detections']).optional().parse(view),
      includeBuckets: includeBuckets === 'true',
      user: req.user,
      sourceIp,
    });
  }

  @Get('incidents/:incidentId')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.alerts.read')
  incidentDetail(
    @Param('incidentId') incidentId: string,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.alertsService.incidentDetail(
      incidentId,
      tenantId,
      req.user,
      req.ip ?? req.socket?.remoteAddress,
    );
  }

  @Get('incidents/:incidentId/deliveries')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.alerts.read')
  incidentDeliveries(
    @Param('incidentId', new ZodValidationPipe(z.string().min(1).max(200).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/)))
    incidentId: string,
    @Query(new ZodValidationPipe(DeliveryQuerySchema)) query: DeliveryQueryInput,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.alertsService.listIncidentDeliveries(
      incidentId, tenantId, query, req.user, req.ip ?? req.socket?.remoteAddress,
    );
  }

  @Get(':alertId/deliveries')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.alerts.read')
  deliveries(
    @Param('alertId') alertId: string,
    @Query(new ZodValidationPipe(DeliveryQuerySchema))
    query: DeliveryQueryInput,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.alertsService.listDeliveries(
      tenantId,
      {
        sourceId: alertId,
        channel: query.channel,
        provider: query.provider,
        status: query.status,
      },
      req.user,
      req.ip ?? req.socket?.remoteAddress,
    );
  }

  @Post('incidents/manual')
  @RequirePermission('alerts.alerts.write')
  createManualIncident(@Body(new ZodValidationPipe(ManualIncidentInputSchema)) body: ManualIncidentInput,
    @Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser }) {
    return this.alertsService.createManualIncident(body, tenantId, req.user, req.ip ?? req.socket?.remoteAddress);
  }
  @Post()
  @RequirePermission('alerts.alerts.write')
  create(
    @Body(new ZodValidationPipe(AlertCreateSchema))
    body: AlertCreateInput,
    @Tenant() tenantId: string,
  ) {
    return this.alertsService.create(body, tenantId);
  }
}
