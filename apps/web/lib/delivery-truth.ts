export type CustomerDeliveryState =
  | 'test_only'
  | 'queued'
  | 'sending'
  | 'submitted'
  | 'delivered'
  | 'read'
  | 'retrying'
  | 'failed'
  | 'unknown';

export type CustomerDeliveryTruth = {
  state?: string;
  status?: string;
  dryRun?: boolean;
  providerAcceptanceState?: string;
  providerMessageId?: string;
  callbackEvidence?: {
    authenticatedCallback?: boolean;
    state?: string;
  };
};

/**
 * One delivery-proof row as the alerts and reports drawers receive it. Both pages used to keep
 * their own copy of this shape and they had already drifted apart — the alerts copy knew about
 * `lastAttemptAt` / `lastProviderStatus` (both really on the wire) and the reports copy did not.
 */
export type DeliveryProof = CustomerDeliveryTruth & {
  id?: string;
  channel?: string;
  provider?: string;
  status?: string;
  recipient?: {
    label?: string;
    maskedDestination?: string;
  };
  recipientMasked?: string;
  providerMessageId?: string;
  acceptedAt?: string;
  failedAt?: string;
  lastAttemptAt?: string;
  lastProviderStatus?: string;
  failureReason?: string;
};

export function customerDeliveryState(delivery: CustomerDeliveryTruth): CustomerDeliveryState {
  if (
    delivery.dryRun ||
    delivery.state === 'test_mode' ||
    delivery.state === 'test_only' ||
    delivery.providerMessageId?.startsWith('aisensy-dry-run:')
  ) {
    return 'test_only';
  }
  const state = delivery.state?.trim().toLowerCase();
  const status = delivery.status?.trim().toLowerCase();
  const callbackState = delivery.callbackEvidence?.state?.trim().toLowerCase();
  if (
    state === 'read' &&
    callbackState === 'read' &&
    delivery.callbackEvidence?.authenticatedCallback === true
  ) {
    return 'read';
  }
  if (
    state === 'delivered' &&
    callbackState === 'delivered' &&
    delivery.callbackEvidence?.authenticatedCallback === true
  ) {
    return 'delivered';
  }
  if (state === 'unknown' || delivery.providerAcceptanceState === 'indeterminate') return 'unknown';
  if (state === 'queued' || status === 'queued') return 'queued';
  if (state === 'sending' || status === 'sending') return 'sending';
  if (state === 'retrying' || status === 'retry_scheduled') return 'retrying';
  if (state === 'failed' || status === 'failed' || status === 'retry_dead') return 'failed';
  if (state === 'submitted' || state === 'accepted' || status === 'sent') return 'submitted';
  return 'unknown';
}

export function formatCustomerDeliveryTruth(delivery: CustomerDeliveryTruth) {
  switch (customerDeliveryState(delivery)) {
    case 'test_only':
      return 'Test mode — no message was sent';
    case 'queued':
      return 'Waiting to send';
    case 'sending':
      return 'Sending';
    case 'submitted':
      return 'Submitted to messaging service';
    case 'delivered':
      return 'Delivered';
    case 'read':
      return 'Read';
    case 'retrying':
      return 'Will retry';
    case 'failed':
      return 'Could not be sent';
    case 'unknown':
      return 'Delivery status unavailable';
  }
}

export function customerRecipientLabel(delivery: {
  channel?: string;
  recipient?: { label?: string; maskedDestination?: string };
  recipientMasked?: string;
}) {
  const channel =
    delivery.channel === 'whatsapp'
      ? 'WhatsApp'
      : delivery.channel === 'email'
        ? 'Email'
        : 'Message';
  const label = delivery.recipient?.label?.trim();
  const destination = delivery.recipient?.maskedDestination ?? delivery.recipientMasked;
  return [channel, label || destination || 'Recipient'].join(' — ');
}
