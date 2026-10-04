import test from 'node:test';
import assert from 'node:assert/strict';
import { DeliveryProviderError, toCustomerDeliveryState } from '../dist/domain/delivery-outbox.js';

test('unknown acceptance stays unknown unless authenticated delivery evidence exists', () => {
  const job = { status: 'retry_dead', providerAcceptanceState: 'indeterminate' };
  assert.equal(toCustomerDeliveryState(job), 'unknown');
  assert.equal(toCustomerDeliveryState({ ...job, status: 'retry_scheduled' }), 'unknown');
  assert.equal(toCustomerDeliveryState({ ...job, providerCallbackState: 'delivered', providerDeliveredAt: new Date(), providerCallbackAuthenticated: true }), 'delivered');
  assert.equal(new DeliveryProviderError('lost acknowledgment', { acceptanceIndeterminate: true }).retryable, true);
});
