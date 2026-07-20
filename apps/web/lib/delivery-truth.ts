export type CustomerDeliveryTruth = {
  state?:
    | 'queued'
    | 'retrying'
    | 'test_mode'
    | 'submitted'
    | 'accepted'
    | 'delivered'
    | 'read'
    | 'failed'
    | 'indeterminate';
  dryRun?: boolean;
};

export function formatCustomerDeliveryTruth(delivery: CustomerDeliveryTruth) {
  if (delivery.dryRun || delivery.state === 'test_mode') {
    return 'Test mode — no message was sent';
  }
  switch (delivery.state) {
    case 'queued':
      return 'Queued for sending';
    case 'retrying':
      return 'Retry scheduled';
    case 'submitted':
      return 'Submitted — not yet delivered';
    case 'accepted':
      return 'Accepted for sending — delivery not confirmed';
    case 'delivered':
      return 'Delivered';
    case 'read':
      return 'Read';
    case 'failed':
      return 'Delivery failed';
    case 'indeterminate':
    default:
      return 'Delivery status unavailable';
  }
}
