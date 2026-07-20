import { formatCustomerDeliveryTruth } from './delivery-truth';

describe('customer delivery truth', () => {
  it('never presents test mode as provider acceptance', () => {
    expect(formatCustomerDeliveryTruth({ state: 'accepted', dryRun: true })).toBe(
      'Test mode — no message was sent',
    );
  });

  it('distinguishes submission from recipient delivery', () => {
    expect(formatCustomerDeliveryTruth({ state: 'submitted' })).toBe(
      'Submitted — not yet delivered',
    );
    expect(formatCustomerDeliveryTruth({ state: 'delivered' })).toBe('Delivered');
  });

  it('does not expose unknown provider status text', () => {
    expect(formatCustomerDeliveryTruth({})).toBe('Delivery status unavailable');
  });
});
