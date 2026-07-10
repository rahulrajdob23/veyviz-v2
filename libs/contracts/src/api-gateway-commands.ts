import { z } from 'zod';
import type { InternalCommandName } from './generated/internal-command-catalog';
import { isInternalCommandName } from './generated/internal-command-catalog';
import { internalRpcEnvelopeSchema } from './rpc-envelope';

const nonEmptyStringSchema = z.string().trim().min(1).max(1000);
const optionalStringSchema = z.string().trim().min(1).max(1000).optional();
const objectBodySchema = z.record(z.unknown());
const allowedCameraIdsSchema = z.array(nonEmptyStringSchema).max(500).optional();
const emailSchema = z
  .string()
  .trim()
  .email()
  .max(320)
  .transform((value) => value.toLowerCase());
const emailListSchema = z.array(emailSchema).max(100).optional();

const scopedEnvelopeSchema = internalRpcEnvelopeSchema.extend({
  allowedCameraIds: allowedCameraIdsSchema,
});

const queryEnvelopeSchema = internalRpcEnvelopeSchema.extend({
  query: z
    .record(z.union([z.string(), z.array(z.string()), z.boolean(), z.number(), z.undefined()]))
    .optional(),
});

const lprReadQuerySchema = z
  .object({
    cameraId: optionalStringSchema,
    agentId: optionalStringSchema,
    plateText: optionalStringSchema,
    from: optionalStringSchema,
    to: optionalStringSchema,
    page: optionalStringSchema,
    limit: optionalStringSchema,
    allowedCameraIds: allowedCameraIdsSchema,
  })
  .passthrough();

const lprReadEnvelopeSchema = internalRpcEnvelopeSchema.extend(lprReadQuerySchema.shape);

const lprBodyEnvelopeSchema = scopedEnvelopeSchema.extend({
  id: optionalStringSchema,
  body: objectBodySchema,
});

const reportDeliverySchema = z
  .object({
    email: z
      .object({
        enabled: z.boolean().optional(),
        recipients: emailListSchema,
        useConfiguredRecipients: z.boolean().optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .optional();

const reportContextSchema = z
  .object({
    source: optionalStringSchema,
    trigger: optionalStringSchema,
    reason: optionalStringSchema,
    requestedBy: optionalStringSchema,
  })
  .strict()
  .optional();

const reportRunSchema = internalRpcEnvelopeSchema
  .extend({
    windowMs: z.number().int().positive().optional(),
    site: optionalStringSchema,
    email: z.boolean().optional(),
    recipients: emailListSchema,
    delivery: reportDeliverySchema,
    context: reportContextSchema,
    locale: optionalStringSchema,
  })
  .passthrough();

const reportAttachmentSchema = reportRunSchema.extend({
  filename: optionalStringSchema,
  pdfBase64: z.string().trim().min(10).optional(),
});

const forensicsCallbackStatusSchema = z.enum(['queued', 'running', 'done', 'error']);

const forensicsCallbackSchema = internalRpcEnvelopeSchema.extend({
  body: z
    .object({
      searchId: nonEmptyStringSchema,
      taskId: nonEmptyStringSchema.optional(),
      status: forensicsCallbackStatusSchema,
      results: z.array(objectBodySchema).max(500).optional(),
    })
    .passthrough(),
});

const forensicsStartSchema = internalRpcEnvelopeSchema.extend({
  body: z
    .object({
      source: objectBodySchema,
      people: z.array(objectBodySchema).min(1).max(100),
      requestedBy: objectBodySchema.optional(),
    })
    .passthrough(),
});

const operationDecisionSchema = scopedEnvelopeSchema.extend({
  exceptionId: nonEmptyStringSchema,
  body: objectBodySchema,
  sourceIp: optionalStringSchema,
});

const operationEventsSchema = scopedEnvelopeSchema
  .extend({
    siteId: optionalStringSchema,
    areaId: optionalStringSchema,
    status: optionalStringSchema,
    limit: z.union([z.string(), z.number()]).optional(),
  })
  .passthrough();

const alertPayloadSchema = internalRpcEnvelopeSchema
  .extend({
    body: objectBodySchema.optional(),
    query: objectBodySchema.optional(),
    locale: optionalStringSchema,
  })
  .passthrough();

export const API_GATEWAY_INTERNAL_COMMANDS = {
  analytics: {
    queueBreaches: 'analytics.queue_breaches',
    lnprEvents: 'analytics.lnpr_events',
    lnprStats: 'analytics.lnpr_stats',
    lprVisitSessions: 'analytics.lpr_visit_sessions',
    lprVisitSession: 'analytics.lpr_visit_session',
    lprVisitSummary: 'analytics.lpr_visit_summary',
    lprVehiclePolicies: {
      list: 'analytics.lpr_vehicle_policies.list',
      upsert: 'analytics.lpr_vehicle_policies.upsert',
      delete: 'analytics.lpr_vehicle_policies.delete',
    },
    lprPurposes: {
      list: 'analytics.lpr_purposes.list',
      replace: 'analytics.lpr_purposes.replace',
    },
    lprRecognitionsIngest: 'analytics.lpr_recognitions.ingest',
    lprVisitSessionsVisitorLog: 'analytics.lpr_visit_sessions.visitor_log',
    lprVisitSessionsDecision: 'analytics.lpr_visit_sessions.decision',
    lprVisitSessionsAuthorityFlag: 'analytics.lpr_visit_sessions.authority_flag',
    lprVisitSessionsRebuild: 'analytics.lpr_visit_sessions.rebuild',
  },
  nativeLpr: {
    lnprEvents: 'lpr.lnpr_events',
    lnprStats: 'lpr.lnpr_stats',
    visitSessions: 'lpr.visit_sessions',
    visitSession: 'lpr.visit_session',
    visitSummary: 'lpr.visit_summary',
    vehiclePolicies: {
      list: 'lpr.vehicle_policies.list',
      upsert: 'lpr.vehicle_policies.upsert',
      delete: 'lpr.vehicle_policies.delete',
    },
    purposes: {
      list: 'lpr.purposes.list',
      replace: 'lpr.purposes.replace',
    },
    recognitionsIngest: 'lpr.recognitions.ingest',
    visitorLog: 'lpr.visit_sessions.visitor_log',
    decision: 'lpr.visit_sessions.decision',
    authorityFlag: 'lpr.visit_sessions.authority_flag',
    rebuild: 'lpr.visit_sessions.rebuild',
  },
  operationsLedger: {
    areasUpsert: 'operations.ledger.areas.upsert',
    exceptionsDecision: 'operations.ledger.exceptions.decision',
    events: 'operations.ledger.events',
    eventsReview: 'operations.ledger.events.review',
  },
  forensics: {
    searchesStart: 'forensics.searches.start',
    searchesGet: 'forensics.searches.get',
    callbacksIngest: 'forensics.callbacks.ingest',
  },
  reports: {
    run: 'reports.run',
    sendAttachment: 'reports.send_attachment',
  },
  alerts: {
    acknowledge: 'alerts.acknowledge',
    create: 'alerts.create',
    notify: 'alerts.notify',
  },
} as const;

export const CRITICAL_API_GATEWAY_COMMANDS = [
  API_GATEWAY_INTERNAL_COMMANDS.analytics.queueBreaches,
  API_GATEWAY_INTERNAL_COMMANDS.analytics.lnprEvents,
  API_GATEWAY_INTERNAL_COMMANDS.analytics.lnprStats,
  API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSessions,
  API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSession,
  API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSummary,
  API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVehiclePolicies.list,
  API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVehiclePolicies.upsert,
  API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVehiclePolicies.delete,
  API_GATEWAY_INTERNAL_COMMANDS.analytics.lprRecognitionsIngest,
  API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSessionsVisitorLog,
  API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSessionsDecision,
  API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSessionsAuthorityFlag,
  API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSessionsRebuild,
  API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.lnprEvents,
  API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.lnprStats,
  API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.visitSessions,
  API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.visitSession,
  API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.visitSummary,
  API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.vehiclePolicies.list,
  API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.vehiclePolicies.upsert,
  API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.vehiclePolicies.delete,
  API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.purposes.list,
  API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.purposes.replace,
  API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.recognitionsIngest,
  API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.visitorLog,
  API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.decision,
  API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.authorityFlag,
  API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.rebuild,
  API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.areasUpsert,
  API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.exceptionsDecision,
  API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.events,
  API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.eventsReview,
  API_GATEWAY_INTERNAL_COMMANDS.forensics.searchesStart,
  API_GATEWAY_INTERNAL_COMMANDS.forensics.searchesGet,
  API_GATEWAY_INTERNAL_COMMANDS.forensics.callbacksIngest,
  API_GATEWAY_INTERNAL_COMMANDS.reports.run,
  API_GATEWAY_INTERNAL_COMMANDS.reports.sendAttachment,
  API_GATEWAY_INTERNAL_COMMANDS.alerts.acknowledge,
  API_GATEWAY_INTERNAL_COMMANDS.alerts.create,
  API_GATEWAY_INTERNAL_COMMANDS.alerts.notify,
] as const satisfies readonly InternalCommandName[];

export type CriticalApiGatewayCommandName = (typeof CRITICAL_API_GATEWAY_COMMANDS)[number];

const payloadSchemas = {
  [API_GATEWAY_INTERNAL_COMMANDS.analytics.queueBreaches]: queryEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.analytics.lnprEvents]: lprReadEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.analytics.lnprStats]: lprReadEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSessions]: lprReadEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSession]: scopedEnvelopeSchema.extend({
    id: nonEmptyStringSchema,
  }),
  [API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSummary]: lprReadEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVehiclePolicies.list]: queryEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVehiclePolicies.upsert]:
    internalRpcEnvelopeSchema.extend({ body: objectBodySchema }),
  [API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVehiclePolicies.delete]:
    internalRpcEnvelopeSchema.extend({ id: nonEmptyStringSchema }),
  [API_GATEWAY_INTERNAL_COMMANDS.analytics.lprRecognitionsIngest]: internalRpcEnvelopeSchema.extend(
    { body: objectBodySchema },
  ),
  [API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSessionsVisitorLog]: lprBodyEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSessionsDecision]: lprBodyEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSessionsAuthorityFlag]: lprBodyEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSessionsRebuild]:
    internalRpcEnvelopeSchema.extend({ body: objectBodySchema }),
  [API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.lnprEvents]: lprReadEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.lnprStats]: lprReadEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.visitSessions]: lprReadEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.visitSession]: scopedEnvelopeSchema.extend({
    id: nonEmptyStringSchema,
  }),
  [API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.visitSummary]: lprReadEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.vehiclePolicies.list]: queryEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.vehiclePolicies.upsert]:
    internalRpcEnvelopeSchema.extend({ body: objectBodySchema }),
  [API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.vehiclePolicies.delete]:
    internalRpcEnvelopeSchema.extend({ id: nonEmptyStringSchema }),
  [API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.purposes.list]: internalRpcEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.purposes.replace]: internalRpcEnvelopeSchema.extend({
    items: z.array(objectBodySchema).max(500),
  }),
  [API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.recognitionsIngest]: internalRpcEnvelopeSchema.extend({
    body: objectBodySchema,
  }),
  [API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.visitorLog]: lprBodyEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.decision]: lprBodyEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.authorityFlag]: lprBodyEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.rebuild]: internalRpcEnvelopeSchema.extend({
    body: objectBodySchema,
  }),
  [API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.exceptionsDecision]: operationDecisionSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.events]: operationEventsSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.eventsReview]: operationDecisionSchema
    .omit({ exceptionId: true })
    .extend({
      eventId: nonEmptyStringSchema,
    }),
  [API_GATEWAY_INTERNAL_COMMANDS.forensics.searchesStart]: forensicsStartSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.forensics.searchesGet]: internalRpcEnvelopeSchema.extend({
    id: nonEmptyStringSchema,
  }),
  [API_GATEWAY_INTERNAL_COMMANDS.forensics.callbacksIngest]: forensicsCallbackSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.reports.run]: reportRunSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.reports.sendAttachment]: reportAttachmentSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.alerts.acknowledge]: scopedEnvelopeSchema.extend({
    id: nonEmptyStringSchema,
    body: objectBodySchema.optional(),
  }),
  [API_GATEWAY_INTERNAL_COMMANDS.alerts.create]: alertPayloadSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.alerts.notify]: alertPayloadSchema,
} satisfies Partial<Record<InternalCommandName, z.ZodTypeAny>>;

export function parseApiGatewayCommandPayload(
  command: InternalCommandName,
  payload: unknown,
): unknown {
  if (!isInternalCommandName(command)) {
    throw new Error(`Unknown internal command: ${command}`);
  }
  const schema =
    (payloadSchemas as Partial<Record<InternalCommandName, z.ZodTypeAny>>)[command] ??
    internalRpcEnvelopeSchema;
  return schema.parse(payload);
}
