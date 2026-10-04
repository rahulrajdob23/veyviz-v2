import {
  customerDeliveryState,
  customerRecipientLabel,
  formatCustomerDeliveryTruth,
} from './delivery-truth';

describe('customer delivery truth', () => {
  it('treats explicit and legacy dry runs as test-only', () => {
    expect(formatCustomerDeliveryTruth({ state: 'accepted', dryRun: true })).toBe(
      'Test mode — no message was sent',
    );
    expect(
      customerDeliveryState({
        state: 'submitted',
        providerMessageId: 'aisensy-dry-run:alert-1',
      }),
    ).toBe('test_only');
  });

  it('maps queue, send, submission, retry, and failure without provider jargon', () => {
    expect(formatCustomerDeliveryTruth({ status: 'queued' })).toBe('Waiting to send');
    expect(formatCustomerDeliveryTruth({ status: 'sending' })).toBe('Sending');
    expect(formatCustomerDeliveryTruth({ status: 'sent' })).toBe('Submitted to messaging service');
    expect(formatCustomerDeliveryTruth({ status: 'retry_scheduled' })).toBe('Will retry');
    expect(formatCustomerDeliveryTruth({ status: 'retry_dead' })).toBe('Could not be sent');
  });

  it('keeps ambiguous acceptance unknown even after terminal retries', () => {
    expect(formatCustomerDeliveryTruth({ state: 'unknown', status: 'retry_dead' })).toBe(
      'Delivery status unavailable',
    );
    expect(customerDeliveryState({ providerAcceptanceState: 'indeterminate', status: 'retry_dead' }))
      .toBe('unknown');
    expect(customerDeliveryState({ state: 'delivered', status: 'retry_dead',
      providerAcceptanceState: 'indeterminate',
      callbackEvidence: { authenticatedCallback: true, state: 'delivered' },
    })).toBe('delivered');
  });

  it('requires authenticated matching callback evidence for delivered/read', () => {
    expect(customerDeliveryState({ state: 'delivered' })).toBe('unknown');
    expect(
      customerDeliveryState({
        state: 'delivered',
        callbackEvidence: { authenticatedCallback: true, state: 'delivered' },
      }),
    ).toBe('delivered');
    expect(
      customerDeliveryState({
        state: 'read',
        callbackEvidence: { authenticatedCallback: true, state: 'read' },
      }),
    ).toBe('read');
  });

  it('uses recipient labels and safe masked fallback', () => {
    expect(
      customerRecipientLabel({
        channel: 'whatsapp',
        recipient: { label: 'Rahul, Security Manager', maskedDestination: '+91***1234' },
      }),
    ).toBe('WhatsApp — Rahul, Security Manager');
    expect(customerRecipientLabel({ channel: 'email', recipientMasked: 'o***s@example.com' })).toBe(
      'Email — o***s@example.com',
    );
  });
});
