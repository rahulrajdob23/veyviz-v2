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
      aiHdAllowedPeers: ['100.101.1.7', ' 100.127.255.254 '],
      aiHdDirectAddress: '100.101.1.9:8554',
    }),
    {
      version: 7,
      sdEnabled: true,
      aiHdEnabled: true,
      aiHdDelivery: 'direct',
      aiHdAllowedPeers: ['100.101.1.7', '100.127.255.254'],
      reason: 'inventory_toggle',
      updatedAt: 1_800_000_000_000,
    },
    'a direct body must carry delivery and the peer list to the connector, and must not leak the hub-side direct address',
  );

  assert.equal(
    buildRetainedStreamPolicyPayload({ ...legacyBody, aiHdDelivery: 'cloud' }).aiHdDelivery,
    'cloud',
    'an explicit revert to cloud must reach the connector rather than being flattened to absence',
  );

  assert.equal(
    buildRetainedStreamPolicyPayload({
      ...legacyBody,
      aiHdAllowedPeers: ['100.101.1.7'],
    }).aiHdAllowedPeers,
    undefined,
    'peers without a delivery mode mean nothing to the connector and must not be emitted',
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
    'the allowed-client names must reach the connector as its deny-only narrowing check',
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
  assert.throws(
    () =>
      buildRetainedStreamPolicyPayload({
        ...legacyBody,
        aiHdDelivery: 'direct',
        aiHdAllowedPeers: ['10.0.0.5'],
      }),
    /invalid aiHdAllowedPeers/,
    'a LAN peer is outside the tailnet and must be rejected',
  );
  assert.throws(
    () =>
      buildRetainedStreamPolicyPayload({
        ...legacyBody,
        aiHdDelivery: 'direct',
        aiHdAllowedPeers: ['100.128.0.1'],
      }),
    /invalid aiHdAllowedPeers/,
    'an address just above 100.64.0.0/10 must be rejected',
  );
  assert.throws(
    () =>
      buildRetainedStreamPolicyPayload({
        ...legacyBody,
        aiHdDelivery: 'direct',
        aiHdAllowedPeers: [{ ip: '100.101.1.7' }],
      }),
    /invalid aiHdAllowedPeers/,
    'a non-string peer entry must be rejected',
  );
  assert.throws(
    () =>
      buildRetainedStreamPolicyPayload({
        ...legacyBody,
        aiHdDelivery: 'direct',
        aiHdAllowedPeers: [],
      }),
    /invalid aiHdAllowedPeers/,
    'an empty peer list must be rejected',
  );
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
