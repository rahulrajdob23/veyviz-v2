import { z } from 'zod';

const id = z.string().trim().min(1);
const instant = z.string().datetime({ offset: true });
const score = z.number().finite().min(0).max(1);
export const NotificationRecipientReferenceSchema = z
  .object({ recipientId: id, channel: z.enum(['email', 'whatsapp']), label: id })
  .strict();
export const ResolvedNotificationRecipientSnapshotSchema = z
  .object({
    recipientId: id,
    channel: z.enum(['email', 'whatsapp']),
    label: id,
    maskedDestination: id,
    resolvedAt: instant,
  })
  .strict();

export const WatchlistMatchDecisionEvidenceSchema = z
  .object({
    tenantId: id,
    alertId: id,
    watchlistPersonId: id,
    score,
    appliedThreshold: score.optional(),
    thresholdRevision: id.optional(),
    decision: z.enum(['accepted', 'below_threshold', 'indeterminate']),
    reasonCode: id.optional(),
    decidedAt: instant,
  })
  .strict()
  .superRefine((v, c) => {
    const historical = v.appliedThreshold !== undefined && v.thresholdRevision !== undefined;
    if (!historical && v.decision !== 'indeterminate')
      c.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'historical threshold and revision required',
      });
    if (
      v.decision === 'accepted' &&
      v.appliedThreshold !== undefined &&
      v.score < v.appliedThreshold
    )
      c.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['decision'],
        message: 'below-threshold score cannot be accepted',
      });
    if (
      v.decision === 'below_threshold' &&
      v.appliedThreshold !== undefined &&
      v.score >= v.appliedThreshold
    )
      c.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['decision'],
        message: 'score is not below threshold',
      });
    if (v.decision === 'indeterminate' && !v.reasonCode)
      c.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['reasonCode'],
        message: 'reason code required',
      });
  });
export const WatchlistResolvedPolicySummarySchema = z
  .object({
    tenantId: id,
    watchlistPersonId: id,
    policyRevision: id,
    recipientMode: z.enum(['inherit', 'add', 'replace', 'mute']),
    notificationsEnabled: z.boolean(),
    severities: z.array(z.enum(['low', 'medium', 'high', 'critical'])),
    recipients: z.array(ResolvedNotificationRecipientSnapshotSchema),
    resolvedAt: instant,
  })
  .strict()
  .superRefine((v, c) => {
    if ((v.recipientMode === 'mute' || !v.notificationsEnabled) && v.recipients.length)
      c.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['recipients'],
        message: 'muted/disabled policy cannot resolve recipients',
      });
  });

export const DeliveryProviderLifecycleEventSchema = z
  .object({
    eventId: id,
    tenantId: id,
    deliveryId: id,
    state: z.enum(['test_only', 'submitted', 'delivered', 'read', 'rejected']),
    occurredAt: instant,
    dryRun: z.boolean().default(false),
    providerMessageId: id.optional(),
    authenticatedCallback: z.boolean().default(false),
    callbackKeyId: id.optional(),
  })
  .strict()
  .superRefine((v, c) => {
    if (v.dryRun && v.state !== 'test_only')
      c.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['state'],
        message: 'dry-run must remain test_only',
      });
    if (v.state === 'test_only' && !v.dryRun)
      c.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['dryRun'],
        message: 'test_only requires dryRun',
      });
    if (v.dryRun && v.providerMessageId)
      c.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['providerMessageId'],
        message: 'dry-run cannot have provider id',
      });
    if (
      (v.state === 'delivered' || v.state === 'read') &&
      (!v.authenticatedCallback || !v.callbackKeyId)
    )
      c.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['authenticatedCallback'],
        message: 'authenticated callback required',
      });
  });
export const DeliveryProofV2Schema = z
  .object({
    contractVersion: z.literal('delivery.v2'),
    tenantId: id,
    deliveryId: id,
    channel: z.enum(['email', 'whatsapp']),
    recipient: ResolvedNotificationRecipientSnapshotSchema,
    state: z.enum([
      'test_only',
      'queued',
      'sending',
      'retrying',
      'submitted',
      'delivered',
      'read',
      'failed',
      'unknown',
    ]),
    dryRun: z.boolean().default(false),
    providerMessageId: id.optional(),
    submittedAt: instant.optional(),
    deliveredAt: instant.optional(),
    readAt: instant.optional(),
    callbackEvidence: DeliveryProviderLifecycleEventSchema.optional(),
    reasonCode: id.optional(),
  })
  .strict()
  .superRefine((v, c) => {
    if (v.dryRun && v.state !== 'test_only')
      c.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['state'],
        message: 'dry-run cannot represent provider delivery',
      });
    if (v.state === 'test_only' && !v.dryRun)
      c.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['dryRun'],
        message: 'test_only requires dryRun',
      });
    if (
      v.dryRun &&
      (v.providerMessageId || v.submittedAt || v.deliveredAt || v.readAt || v.callbackEvidence)
    )
      c.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'dry-run cannot contain provider evidence',
      });
    if (v.state === 'delivered' || v.state === 'read') {
      const e = v.callbackEvidence;
      if (
        !e ||
        e.tenantId !== v.tenantId ||
        e.deliveryId !== v.deliveryId ||
        e.state !== v.state ||
        !e.authenticatedCallback
      )
        c.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['callbackEvidence'],
          message: 'matching authenticated callback required',
        });
    }
  });
export const ReportDeliveryStatusSchema = z
  .object({
    reportDeliveryId: id,
    tenantId: id,
    state: z.enum([
      'queued',
      'generating',
      'generated',
      'submitting',
      'submitted',
      'delivered',
      'failed',
      'retrying',
      'test_only',
    ]),
    dryRun: z.boolean().default(false),
    recipient: ResolvedNotificationRecipientSnapshotSchema,
    createdAt: instant,
    updatedAt: instant,
    callbackEvidence: DeliveryProviderLifecycleEventSchema.optional(),
    reasonCode: id.optional(),
  })
  .strict()
  .superRefine((v, c) => {
    if (v.dryRun && v.state !== 'test_only')
      c.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['state'],
        message: 'dry-run report cannot be submitted/delivered',
      });
    if (v.state === 'test_only' && !v.dryRun)
      c.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['dryRun'],
        message: 'test_only requires dryRun',
      });
    if (
      v.state === 'delivered' &&
      (!v.callbackEvidence ||
        v.callbackEvidence.state !== 'delivered' ||
        v.callbackEvidence.tenantId !== v.tenantId ||
        !v.callbackEvidence.authenticatedCallback)
    )
      c.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['callbackEvidence'],
        message: 'authenticated delivery callback required',
      });
  });
export const TopologyDisplayContextSchema = z
  .object({
    tenantId: id,
    cameraResourceId: id,
    cameraName: id,
    siteId: id,
    siteName: id,
    floorId: id.optional(),
    floorName: id.optional(),
    zoneId: id.optional(),
    zoneName: id.optional(),
    completeness: z.enum(['complete', 'partial']),
    reasonCode: id.optional(),
  })
  .strict()
  .superRefine((v, c) => {
    if (v.completeness === 'partial' && !v.reasonCode)
      c.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['reasonCode'],
        message: 'partial topology requires reason code',
      });
    for (const [a, b] of [
      ['floorId', 'floorName'],
      ['zoneId', 'zoneName'],
    ] as const)
      if (Boolean(v[a]) !== Boolean(v[b]))
        c.addIssue({ code: z.ZodIssueCode.custom, path: [b], message: `${a}/${b} pair required` });
  });

export type WatchlistMatchDecisionEvidence = z.infer<typeof WatchlistMatchDecisionEvidenceSchema>;
export type WatchlistResolvedPolicySummary = z.infer<typeof WatchlistResolvedPolicySummarySchema>;
export type NotificationRecipientReference = z.infer<typeof NotificationRecipientReferenceSchema>;
export type ResolvedNotificationRecipientSnapshot = z.infer<
  typeof ResolvedNotificationRecipientSnapshotSchema
>;
export type DeliveryProofV2 = z.infer<typeof DeliveryProofV2Schema>;
export type DeliveryProviderLifecycleEvent = z.infer<typeof DeliveryProviderLifecycleEventSchema>;
export type ReportDeliveryStatus = z.infer<typeof ReportDeliveryStatusSchema>;
export type TopologyDisplayContext = z.infer<typeof TopologyDisplayContextSchema>;
