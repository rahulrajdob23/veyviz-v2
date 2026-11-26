import { z } from 'zod';
import { OperationsLedgerTaskPolicySchema } from '@veyviz/contracts';
import { ManualGuestChoicesBodySchema, ManualGuestCreateBodySchema, ManualGuestListBodySchema, ManualGuestTransitionBodySchema } from '@veyviz/contracts/dist/manual-guest-v1';
import { IncidentTaskContextBodySchema, IncidentTaskContextResultSchema } from '@veyviz/contracts/dist/incident-task-context-v1';

export const OperationsLedgerIncidentTaskContextBodySchema = IncidentTaskContextBodySchema;
export type OperationsLedgerIncidentTaskContextBody = z.infer<typeof OperationsLedgerIncidentTaskContextBodySchema>;
export const OperationsLedgerIncidentTaskContextResultSchema = IncidentTaskContextResultSchema;
export type OperationsLedgerIncidentTaskContextResult = z.infer<typeof OperationsLedgerIncidentTaskContextResultSchema>;

export const OperationsLedgerTaskPolicyListBodySchema = z.object({ cursor: z.string().min(1).max(1024).optional(), limit: z.number().int().min(1).max(10).optional() }).strict();
export type OperationsLedgerTaskPolicyListBody = z.infer<typeof OperationsLedgerTaskPolicyListBodySchema>;
export const OperationsLedgerTaskPolicyBodySchema = z.object({
  commandId: z.string().trim().min(1).max(200),
  expectedRevision: z.string().trim().min(1).max(200).nullable(),
  policy: OperationsLedgerTaskPolicySchema,
  workflowId: z.string().trim().min(1).max(200).optional(),
  name: z.string().trim().min(1).max(100).optional(),
  cameraIds: z.array(z.string().trim().min(1).max(200)).min(1).max(64).optional(),
  ticketingClosure: z.object({ verificationRequired: z.boolean() }).strict().optional(),
}).strict().refine(body => body.workflowId
  ? Boolean(body.name && body.cameraIds?.length && new Set(body.cameraIds).size === body.cameraIds.length)
  : body.name === undefined && body.cameraIds === undefined
).refine(({ ticketingClosure, workflowId, policy }) => !ticketingClosure ||
  Boolean(workflowId && policy.acceptanceDueMs && (!ticketingClosure.verificationRequired || policy.transitionRoles.verify?.length)),
  { path: ['ticketingClosure'], message: 'Ticketing requires a named workflow, an acceptance deadline and a role for any required verification' },
);
export type OperationsLedgerTaskPolicyBody = z.infer<typeof OperationsLedgerTaskPolicyBodySchema>;

export const ManualGuestChoicesQuerySchema = ManualGuestChoicesBodySchema.extend({ limit: z.coerce.number().int().min(1).max(100), includeCameras:z.literal('1').optional() }).strict();
export type ManualGuestChoicesQuery = z.infer<typeof ManualGuestChoicesQuerySchema>;
export const ManualGuestListQuerySchema = ManualGuestListBodySchema.extend({ limit: z.coerce.number().int().min(1).max(100) }).strict();
export { ManualGuestCreateBodySchema, ManualGuestTransitionBodySchema };
export type ManualGuestListQuery = z.infer<typeof ManualGuestListBodySchema>;
export type ManualGuestCreateBody = z.infer<typeof ManualGuestCreateBodySchema>;
export type ManualGuestTransitionBody = z.infer<typeof ManualGuestTransitionBodySchema>;

const optionalText = z.string().trim().min(1).optional();

export const OperationsLedgerListEventsQuerySchema = z.object({
  siteId: optionalText,
  status: optionalText,
  areaId: optionalText,
  from: optionalText,
  to: optionalText,
  limit: optionalText,
});

export type OperationsLedgerListEventsQuery = z.infer<
  typeof OperationsLedgerListEventsQuerySchema
>;

export const OperationsLedgerScopeQuerySchema = z.object({
  siteId: optionalText,
  areaId: optionalText,
});

export type OperationsLedgerScopeQuery = z.infer<
  typeof OperationsLedgerScopeQuerySchema
>;

export const OperationsLedgerAlertTriageQuerySchema = z.object({
  incidentId: z.string().trim().min(1).max(200),
  limit: z.coerce.number().int().min(1).max(200).optional(),
}).strict();
export type OperationsLedgerAlertTriageQuery = z.infer<typeof OperationsLedgerAlertTriageQuerySchema>;

export const OperationsLedgerReportDataQuerySchema = z.object({
  siteId: optionalText,
  areaId: optionalText,
  section: z.literal('alerts_triage').optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  cursor: z.string().min(1).max(8192).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
}).superRefine((value, context) => {
  if (value.section === 'alerts_triage') {
    if (!value.from || !value.to || Date.parse(value.from) > Date.parse(value.to)) {
      context.addIssue({ code: 'custom', path: ['from'], message: 'A valid from/to window is required for alert triage' });
    }
    if (value.areaId) {
      context.addIssue({ code: 'custom', path: ['areaId'], message: 'Operational areas cannot filter alert triage' });
    }
  }
});
export type OperationsLedgerReportDataQuery = z.infer<typeof OperationsLedgerReportDataQuerySchema>;

const exactRoutingAreaId = z.string().trim().min(1).max(160).refine(id => !/[*?]/.test(id) && !/^(all|any)$/i.test(id));
export const OperationsLedgerRoutingAreaCreateBodySchema = z.object({
  id: exactRoutingAreaId, siteId: exactRoutingAreaId,
  name: z.string().trim().min(1).max(160), registryId: exactRoutingAreaId,
}).strict();
export type OperationsLedgerRoutingAreaCreateBody = z.infer<typeof OperationsLedgerRoutingAreaCreateBodySchema>;
const routingAreaRevision = z.string().regex(/^ledger-area:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
export const OperationsLedgerRoutingAreaCreateResultSchema = OperationsLedgerRoutingAreaCreateBodySchema.omit({ registryId: true }).extend({
  cameraIds: z.tuple([exactRoutingAreaId]), enabled: z.literal(true), routingRevision: routingAreaRevision,
}).strict();
const routingAreaReadId = z.string().refine(id => id === id.trim()).pipe(exactRoutingAreaId);
export const OperationsLedgerRoutingAreaReadResultSchema = z.array(z.object({
  id: routingAreaReadId, name: OperationsLedgerRoutingAreaCreateBodySchema.shape.name,
  tenantId: routingAreaReadId, siteId: routingAreaReadId,
  ticketingRoutingV3: z.object({
    revision: routingAreaRevision,
    registryIds: z.array(routingAreaReadId).min(1).max(64).refine(ids => new Set(ids).size === ids.length),
  }).strict(),
}).strict()).max(64);

export const OperationsLedgerAreaBodySchema = z.object({
  id: z.string().trim().min(1).max(160),
  siteId: z.string().trim().min(1).max(160),
  name: z.string().trim().min(1).max(160),
  areaType: z.string().trim().min(1).max(80).default('custom'),
  cameraIds: z.array(z.string().trim().min(1).max(160)).default([]),
  drawingRefs: z
    .array(
      z.object({
        registryId: z.string().trim().min(1).max(160),
        calibrationVersion: z.number().int().positive(),
        lineIds: z.array(z.string().trim().min(1).max(160)).default([]),
        polygonIds: z.array(z.string().trim().min(1).max(160)).default([]),
      }),
    )
    .default([]),
  enabledRulePackIds: z.array(z.string().trim().min(1).max(160)).default([]),
  enabled: z.boolean().default(true),
});

export type OperationsLedgerAreaBody = z.infer<
  typeof OperationsLedgerAreaBodySchema
>;

const ledgerCommand = { commandId: z.string().trim().min(1).max(200),
  expectedVersion: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER) };
function commandPair(value: { commandId?: string; expectedVersion?: number }, context: z.RefinementCtx) {
  if ((value.commandId === undefined) !== (value.expectedVersion === undefined))
    context.addIssue({ code: 'custom', message: 'commandId and expectedVersion must be supplied together' });
}
const ledgerReviewBody = z.object({
  status: z.enum([
    'reviewing',
    'authorized',
    'escalated',
    'resolved',
    'false_positive',
  ]),
  note: z.string().trim().max(1000).optional(),
  commandId: ledgerCommand.commandId.optional(), expectedVersion: ledgerCommand.expectedVersion.optional(),
}).strict();
export const OperationsLedgerReviewBodySchema = ledgerReviewBody.superRefine(commandPair);
export const OperationsLedgerReviewV2BodySchema = ledgerReviewBody.extend(ledgerCommand);
export type OperationsLedgerReviewV2Body = z.infer<typeof OperationsLedgerReviewV2BodySchema>;

export type OperationsLedgerReviewBody = z.infer<
  typeof OperationsLedgerReviewBodySchema
>;

const ledgerDecisionBody = z.object({
  decision: z.enum([
    'assigned_action',
    'authorized',
    'resolved',
    'false_alert',
    'incident_locked',
  ]),
  note: z.string().trim().max(1000).optional(),
  assignToUserId: z.string().trim().max(160).optional(),
  commandId: ledgerCommand.commandId.optional(), expectedVersion: ledgerCommand.expectedVersion.optional(),
}).strict();
export const OperationsLedgerDecisionBodySchema = ledgerDecisionBody.superRefine(commandPair);
export const OperationsLedgerDecisionV2BodySchema = ledgerDecisionBody.extend(ledgerCommand);
export type OperationsLedgerDecisionV2Body = z.infer<typeof OperationsLedgerDecisionV2BodySchema>;
export const OperationsLedgerRoleAckBodySchema = z.object(ledgerCommand).strict();
export type OperationsLedgerRoleAckBody = z.infer<typeof OperationsLedgerRoleAckBodySchema>;
export const OperationsLedgerTaskActionBodySchema = z.object({
  ...ledgerCommand, action: z.enum(['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen']),
  assigneeId: z.string().trim().min(1).max(200).optional(), workflowId: z.string().trim().min(1).max(200).optional(),
  evidenceRefs: z.object({ snapshotObjectId: z.string().trim().min(1).max(512).optional(),
    clipObjectId: z.string().trim().min(1).max(512).optional(), recordingId: z.string().trim().min(1).max(512).optional() }).strict().optional(),
}).strict();
export type OperationsLedgerTaskActionBody = z.infer<typeof OperationsLedgerTaskActionBodySchema>;

export type OperationsLedgerDecisionBody = z.infer<
  typeof OperationsLedgerDecisionBodySchema
>;

export const OperationsLedgerRuleInstanceBodySchema = z.object({
  siteId: z.string().trim().min(1).max(160),
  areaId: z.string().trim().min(1).max(160),
  ruleTemplateId: z.string().trim().min(1).max(160).optional(),
  rulePackId: z.string().trim().min(1).max(160).optional(),
  name: z.string().trim().min(1).max(160),
  enabled: z.boolean().default(false),
  deployabilityStatus: z
    .enum([
      'ready',
      'needs_published_drawing',
      'needs_camera',
      'calibration_mismatch',
      'evidence_weak',
      'paused',
      'requires_dual_approval',
    ])
    .default('paused'),
  financialBasisStatus: z
    .enum([
      'not_configured',
      'rate_configured',
      'booking_configured',
      'pos_configured',
      'manual_formula_approved',
    ])
    .default('not_configured'),
  parameters: z.record(z.unknown()).default({}),
});

export type OperationsLedgerRuleInstanceBody = z.infer<
  typeof OperationsLedgerRuleInstanceBodySchema
>;

export const OperationsLedgerContextBodySchema = z.object({
  siteId: z.string().trim().min(1).max(160),
  areaIds: z.array(z.string().trim().min(1).max(160)).default([]),
  type: z.enum([
    'cash_handover_window',
    'maintenance_override',
    'room_booking',
    'active_shoot',
    'shift',
  ]),
  label: z.string().trim().min(1).max(160),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  timezone: z.string().trim().min(1).max(120),
  expectedPeopleMin: z.number().int().nonnegative().optional(),
  expectedPeopleMax: z.number().int().nonnegative().optional(),
  allowedOccupancy: z.number().int().positive().optional(),
  vendorName: z.string().trim().max(160).optional(),
  escalationContact: z.string().trim().max(160).optional(),
  approvedBy: z.string().trim().max(160).optional(),
  notes: z.string().trim().max(1000).optional(),
  enabled: z.boolean().default(true),
});

export type OperationsLedgerContextBody = z.infer<
  typeof OperationsLedgerContextBodySchema
>;

export const OperationsLedgerCameraCapabilityBodySchema = z.object({
  siteId: z.string().trim().min(1).max(160),
  detectionEnabled: z.boolean(),
  trackingEnabled: z.boolean(),
  faceDetectionEnabled: z.boolean(),
  faceRecognitionEnabled: z.boolean(),
  faceEligible: z.boolean(),
  faceEligibilityReason: z.string().trim().max(240).default(''),
});

export type OperationsLedgerCameraCapabilityBody = z.infer<
  typeof OperationsLedgerCameraCapabilityBodySchema
>;

export const OperationsLedgerReportBodySchema = z.object({
  siteId: z.string().trim().min(1).max(160),
  from: z.string().datetime(),
  to: z.string().datetime(),
  areaIds: z.array(z.string().trim().min(1).max(160)).default([]),
  sections: z
    .array(
      z.enum([
        'exceptions',
        'resolved',
        'evidence_health',
        'rule_performance',
        'billing_pending',
        'alerts_triage',
      ]),
    )
    .min(1),
  delivery: z
    .object({
      email: z
        .object({
          enabled: z.boolean().optional(),
          recipients: z.array(z.string().email()).max(100).optional(),
          useConfiguredRecipients: z.boolean().optional(),
        })
        .optional(),
    })
    .optional(),
});

export type OperationsLedgerReportBody = z.infer<
  typeof OperationsLedgerReportBodySchema
>;
