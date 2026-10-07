import test from 'node:test';
import assert from 'node:assert/strict';
import { DeliveryProviderError, toCustomerDeliveryState } from "file:///C:/secure/acceptance-alerts-d022-compiled-20261007-extract01/shared/domain/delivery-outbox.js";

test('unknown acceptance stays unknown unless authenticated delivery evidence exists', () => {
  const job = { status: 'retry_dead', providerAcceptanceState: 'indeterminate' };
  assert.equal(toCustomerDeliveryState(job), 'unknown');
  assert.equal(toCustomerDeliveryState({ ...job, status: 'retry_scheduled' }), 'unknown');
  assert.equal(toCustomerDeliveryState({ ...job, providerCallbackState: 'delivered', providerDeliveredAt: new Date(), providerCallbackAuthenticated: true }), 'delivered');
  assert.equal(new DeliveryProviderError('lost acknowledgment', { acceptanceIndeterminate: true }).retryable, true);
});

import fs from 'node:fs';
test.after(() => fs.writeFileSync("E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/alerts-indeterminate-candidate-20261007-qualification-focused-result.json",JSON.stringify({kind:'existing-pure-candidate-contract-test',candidatePath:"C:/secure/acceptance-alerts-d022-compiled-20261007-extract01/shared/domain/delivery-outbox.js",candidateSHA256:"6769514bc359baf875c494a50ee54a9e1501885d60d3a55a772f63805d597f84",sourceTestSHA256:"f12f164d8a5a3206ffa50e21cc91b62e139f772e14a933c3d92a4ff80fac34eb",mocked:false,networkCalls:0,databaseCalls:0,maxRSSKiB:process.resourceUsage().maxRSS,runtimeOwners:0},null,2)+'\n',{flag:'wx'}));
