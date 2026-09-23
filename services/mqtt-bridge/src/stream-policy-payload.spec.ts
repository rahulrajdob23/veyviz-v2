import assert from 'node:assert/strict';
import { buildRetainedStreamPolicyPayload } from './stream-policy-payload';

void (async () => {
  const legacyBody = {
    tenantId: 'kgf-studio',
    agentId: 'kgf-studio-ground',
    cameraId: 'cam-03',
    version: 7,
    sdEnabled: true,
    aiHdEnabled: true,
    reason: 'inventory_toggle',
    updatedAt: 1_800_000_000_000,
  };
  assert.equal(buildRetainedStreamPolicyPayload({ ...legacyBody, sdCloudEnabled: false }).sdCloudEnabled, false);
  assert.equal(buildRetainedStreamPolicyPayload({ ...legacyBody, sdCloudEnabled: true }).sdCloudEnabled, true);
  assert.throws(() => buildRetainedStreamPolicyPayload({ ...legacyBody, sdCloudEnabled: 'false' }), /invalid sdCloudEnabled/);

  assert.deepEqual(
    buildRetainedStreamPolicyPayload(legacyBody),
    {
      version: 7,
      sdEnabled: true,
      aiHdEnabled: true,
      reason: 'inventory_toggle',
      updatedAt: 1_800_000_000_000,
    },
    'a legacy body must produce exactly the five pre-existing keys — no direct-feed key may appear unless set',
  );

  assert.equal(
    JSON.stringify(buildRetainedStreamPolicyPayload(legacyBody)),
    '{"version":7,"sdEnabled":true,"aiHdEnabled":true,"reason":"inventory_toggle","updatedAt":1800000000000}',
    'a legacy body must serialize byte-identically to the pre-extraction retained payload',
  );

  assert.deepEqual(
    buildRetainedStreamPolicyPayload({
      ...legacyBody,
      aiHdDelivery: 'direct',
      aiHdAllowedClients: ['pukalakkatt-ai-runtime-prod-v2'],
      // The retired peer-address surface. An outbox row queued before it was deleted
      // still carries these keys, and this rebuild is the drop-point that stops them
      // ever reaching a connector.
      aiHdAllowedPeers: ['100.101.1.7'],
      aiHdDirectAddress: '100.101.1.9:8554',
    }),
    {
      version: 7,
      sdEnabled: true,
      aiHdEnabled: true,
      aiHdDelivery: 'direct',
      aiHdAllowedClients: ['pukalakkatt-ai-runtime-prod-v2'],
      reason: 'inventory_toggle',
      updatedAt: 1_800_000_000_000,
    },
    'a stale peer list on an old outbox row must not reach the connector',
  );

  assert.equal(
    buildRetainedStreamPolicyPayload({ ...legacyBody, aiHdDelivery: 'cloud' }).aiHdDelivery,
    'cloud',
    'an explicit revert to cloud must reach the connector rather than being flattened to absence',
  );

  assert.deepEqual(
    buildRetainedStreamPolicyPayload({
      ...legacyBody,
      aiHdDelivery: 'direct',
      aiHdAllowedClients: ['pukalakkatt-ai-runtime-prod-v2', ' kgf-ai-runtime '],
    }),
    {
      version: 7,
      sdEnabled: true,
      aiHdEnabled: true,
      aiHdDelivery: 'direct',
      aiHdAllowedClients: ['pukalakkatt-ai-runtime-prod-v2', 'kgf-ai-runtime'],
      reason: 'inventory_toggle',
      updatedAt: 1_800_000_000_000,
    },
    'the allowed-client ids must reach the connector as its deny-only narrowing check',
  );

  assert.equal(
    buildRetainedStreamPolicyPayload({
      ...legacyBody,
      aiHdAllowedClients: ['pukalakkatt-ai-runtime-prod-v2'],
    }).aiHdAllowedClients,
    undefined,
    'clients without a delivery mode mean nothing to the connector and must not be emitted',
  );

  assert.throws(
    () =>
      buildRetainedStreamPolicyPayload({
        ...legacyBody,
        aiHdDelivery: 'direct',
        aiHdAllowedClients: [],
      }),
    /invalid aiHdAllowedClients/,
    'an empty client list must be rejected rather than published as an allow-nothing list',
  );
  assert.throws(
    () =>
      buildRetainedStreamPolicyPayload({
        ...legacyBody,
        aiHdDelivery: 'direct',
        aiHdAllowedClients: ['  '],
      }),
    /invalid aiHdAllowedClients/,
    'a blank client name must be rejected',
  );
  assert.throws(
    () =>
      buildRetainedStreamPolicyPayload({
        ...legacyBody,
        aiHdDelivery: 'direct',
        aiHdAllowedClients: [{ name: 'pukalakkatt-ai-runtime-prod-v2' }],
      }),
    /invalid aiHdAllowedClients/,
    'a non-string client entry must be rejected',
  );
  assert.throws(
    () =>
      buildRetainedStreamPolicyPayload({
        ...legacyBody,
        aiHdDelivery: 'direct',
        aiHdAllowedClients: Array.from({ length: 17 }, (_unused, index) => `client-${index}`),
      }),
    /invalid aiHdAllowedClients/,
    'an unbounded client list must be rejected',
  );

  // Version handling moved out of the handler verbatim; assert it still holds.
  assert.equal(
    buildRetainedStreamPolicyPayload({ ...legacyBody, version: -4.7 }).version,
    0,
    'version must stay a non-negative integer',
  );
  assert.throws(
    () => buildRetainedStreamPolicyPayload({ ...legacyBody, version: 'nope' }),
    /invalid payload/,
    'a non-numeric version must still be rejected',
  );

  assert.throws(
    () => buildRetainedStreamPolicyPayload({ ...legacyBody, aiHdDelivery: 'edge' }),
    /invalid aiHdDelivery/,
    'an unknown delivery mode must be rejected, not forwarded to the connector',
  );
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
