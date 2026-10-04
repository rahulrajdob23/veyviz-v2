import { sanitizeDeliveryProofResponse } from './delivery-proof-sanitization';

describe('delivery proof transport', () => {
  it('preserves exact identities and owner truth while excluding private callback and payload data', () => {
    const id = '35224349abcdef0123456789';
    const sourceId = 'owned-http-f2ea5a9a35224349b4c9997f01ca2833';
    const response = sanitizeDeliveryProofResponse({ data: [{
      id, sourceId, status: 'retry_dead', state: 'unknown',
      providerAcceptanceState: 'indeterminate', dryRun: false,
      payload: { to: 'owner@example.com', token: 'secret' },
    }, {
      id: 'receipt-1', status: 'sent', state: 'delivered', dryRun: false,
      callbackEvidence: { authenticatedCallback: true, state: 'delivered',
        occurredAt: '2026-10-02T08:00:00.000Z', callbackKeyId: 'private-key-id',
        recipient: 'owner@example.com', rawBody: 'secret' },
    }, {
      id: 'owner@example.com', callbackEvidence: { authenticatedCallback: false, state: 'read' },
    }] });
    expect(response).toEqual({ data: [{
      id, sourceId, status: 'retry_dead', state: 'unknown',
      providerAcceptanceState: 'indeterminate', dryRun: false,
    }, {
      id: 'receipt-1', status: 'sent', state: 'delivered', dryRun: false,
      callbackEvidence: { authenticatedCallback: true, state: 'delivered',
        occurredAt: '2026-10-02T08:00:00.000Z' },
    }, {}] });
  });
});
