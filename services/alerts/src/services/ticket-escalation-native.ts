export const TICKET_ESCALATION_JOB_STATUS = 'ticket_v3' as const;
export const TICKET_ESCALATION_ATTEMPT_KIND = 'alerts.ticket-escalation.attempt.v3' as const;

export type TicketEscalationNativeAttempt = {
  readonly version: 3;
  readonly kind: typeof TICKET_ESCALATION_ATTEMPT_KIND;
  readonly attemptKey: string;
  readonly bindingHash: string;
  readonly tenantId: string;
  readonly siteId: string;
  readonly registryId: string;
  readonly incidentId: string;
  readonly sourceDomain: 'alerts';
  readonly sourceId: string;
  readonly parentAlertId: string;
  readonly ownerMedia: { readonly version: 1; readonly tenantId: string; readonly alertId: string; readonly cameraId: string };
  readonly channel: 'email';
  readonly provider: 'smtp';
  readonly intentKey: string;
  readonly recipientRef: string;
  readonly batchHash: string;
  readonly adoptionHash: string;
  readonly routingRevision: number;
  readonly templateId: string;
  readonly templateRevision: string;
  readonly providerConfigRevision: string;
  readonly payload: { readonly from: string; readonly to: string; readonly subject: string; readonly text: string };
};

export type TicketEscalationJobV3 = {
  version: 3;
  kind: typeof TICKET_ESCALATION_ATTEMPT_KIND;
  attemptKey: string;
  bindingHash: string;
  parentAlertId: string;
  state: 'invoking' | 'retry' | 'accepted' | 'failed' | 'unknown';
};

/** The registered SMTP owner supplies these fields from its actual transport result. */
export type TicketEscalationSmtpEvidence = {
  smtpAcceptedRecipient?: string;
  providerMessageId?: string;
};

export function smtpRejectionCode(error: unknown): number | undefined {
  if (!(error instanceof Error)) return undefined;
  const code = Reflect.get(error, 'smtpResponseCode');
  return Number.isInteger(code) && code >= 400 && code <= 599 ? code as number : undefined;
}
