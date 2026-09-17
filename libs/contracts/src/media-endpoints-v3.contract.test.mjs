import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AI_HD_DELIVERY_MODES,
  AI_HD_ROUTES,
  AiHdDeliverySchema,
  AiHdRouteSchema,
  CONNECTOR_MANIFEST_MIGRATION,
  CONTROL_PLANE_HOSTNAMES,
  ConnectorManifestV3Schema,
  MEDIA_HOSTNAMES,
  MediaPolicyConfigSchema,
  MediaRouteObservationSchema,
  VIEWER_MEDIA_ROUTES,
  ViewerCapabilityPayloadSchema,
  ViewerMediaRouteSchema,
  acceptConnectorManifest,
  parseEndpointHost,
  resolveMediaEnvironment,
} from '../dist/media-endpoints-v3.js';

const stagingManifest = {
  manifestVersion: 3,
  tenantId: 'kgf-studio',
  deviceId: 'connector-01',
  controlPlane: {
    bootstrapUrl: 'https://ingest-staging.veyviz.com/connector-bootstrap/api/device/bootstrap-cert',
    publishTicketUrl: 'https://ingest-staging.veyviz.com/connector-api/api/device/publish-ticket',
    rotateCertificateUrl: 'https://ingest-staging.veyviz.com/connector-api/api/device/rotate-cert',
    signalingUrl: 'wss://staging.veyviz.com/signaling/events',
  },
  cloudMedia: {
    rtspPublishUrl: 'rtsps://stream-ingest-staging.veyviz.com:8555',
    mqttUrl: 'mqtts://mqtt-ingest-staging.veyviz.com:8883',
  },
  viewerIce: {
    stunUrls: ['stun:turn-staging.veyviz.com:3478'],
    turnCredentialEndpoint: 'https://staging.veyviz.com/api/mobile/v1/live/peer',
  },
  aiHd: { delivery: 'direct-tailnet', tailnetDomain: 'tail4507f4.ts.net' },
};

const productionManifest = {
  manifestVersion: 3,
  tenantId: 'kgf-studio',
  deviceId: 'connector-01',
  controlPlane: {
    bootstrapUrl: 'https://hubingest.veyviz.com/connector-bootstrap/api/device/bootstrap-cert',
    publishTicketUrl: 'https://hubingest.veyviz.com/connector-api/api/device/publish-ticket',
    rotateCertificateUrl: 'https://hubingest.veyviz.com/connector-api/api/device/rotate-cert',
    signalingUrl: 'wss://app.veyviz.com/signaling/events',
  },
  cloudMedia: {
    rtspPublishUrl: 'rtsps://stream-ingest.veyviz.com:8555',
    mqttUrl: 'mqtts://mqtt-ingest.veyviz.com:8883',
  },
  viewerIce: {
    stunUrls: ['stun:turn.veyviz.com:3478'],
    turnCredentialEndpoint: 'https://app.veyviz.com/api/mobile/v1/live/peer',
  },
  aiHd: { delivery: 'direct-tailnet', tailnetDomain: 'tail4507f4.ts.net' },
};

const withMedia = (manifest, cloudMedia) => ({
  ...manifest,
  cloudMedia: { ...manifest.cloudMedia, ...cloudMedia },
});

const dropKey = (source, key) => {
  const copy = { ...source };
  delete copy[key];
  return copy;
};

/**
 * Asserts the manifest is refused and hands back the reason. `assert.throws` alone is too weak for
 * the mixing rule: an input can be refused for the RIGHT reason ("mixed environments") or the wrong
 * one ("unrecognized hostname"), and only the first proves the host was recognised and voted.
 * Several of the assertions below still pass with the guard removed unless the reason is read.
 */
const refusal = (manifest) => {
  const parsed = ConnectorManifestV3Schema.safeParse(manifest);
  assert.equal(parsed.success, false, 'expected this manifest to be refused');
  return parsed.error.issues.map((issue) => issue.message).join('; ');
};

const withControlPlane = (manifest, controlPlane) => ({
  ...manifest,
  controlPlane: { ...manifest.controlPlane, ...controlPlane },
});

/* 1 - contract schema round-trip. */
test('media contract schemas round-trip their canonical payloads', () => {
  assert.deepEqual(ConnectorManifestV3Schema.parse(stagingManifest), stagingManifest);
  assert.deepEqual(ConnectorManifestV3Schema.parse(productionManifest), productionManifest);

  // The Pack 0 viewer capability payload, verbatim, and exactly five fields.
  const capability = {
    transport: 'webrtc',
    videoCodecs: ['h265', 'h264'],
    adaptiveDecoderFallback: true,
    hardwareVideoCodecs: ['h265', 'h264'],
    softwareVideoCodecs: ['h264'],
  };
  assert.deepEqual(ViewerCapabilityPayloadSchema.parse(capability), capability);
  // A SUPERSET of the gateway DTO, not a subset of it: mobile-live.controller.ts accepts these two
  // today, so a `.strict()` contract without them 400s every client that sends resolution limits.
  // Deleting `maxDecodeWidth` from ViewerCapabilityPayloadSchema fails this line.
  const withLimits = { ...capability, maxDecodeWidth: 1920, maxDecodeHeight: 1080 };
  assert.deepEqual(ViewerCapabilityPayloadSchema.parse(withLimits), withLimits);
  // A decoder codec that was never negotiated is a black screen the contract has nothing to say
  // about. Deleting the `superRefine` on ViewerCapabilityPayloadSchema fails this line.
  assert.throws(() =>
    ViewerCapabilityPayloadSchema.parse({ ...capability, hardwareVideoCodecs: ['av1'] }),
  );
  assert.throws(() => ViewerCapabilityPayloadSchema.parse({ ...capability, transport: 'whep' }));
  assert.throws(() => ViewerCapabilityPayloadSchema.parse({ ...capability, videoCodecs: [] }));

  const policy = {
    machineIngressMode: 'public-mtls',
    aiHdDelivery: 'direct-tailnet',
    viewerMediaMode: 'connector-first',
    turnFallbackEnabled: true,
    legacyCloudFallbackEnabled: true,
  };
  assert.deepEqual(MediaPolicyConfigSchema.parse(policy), policy);

  const observation = {
    viewerRoute: 'turn-tls',
    viewerFallbackReason: 'direct_ice_failed',
    aiHdDelivery: 'direct-tailnet',
    aiHdRoute: 'derp',
  };
  assert.deepEqual(MediaRouteObservationSchema.parse(observation), observation);
  assert.throws(() => MediaRouteObservationSchema.parse({ ...observation, route: 'turn-tls' }));
  // The producer is a viewer. It knows the ICE pair it won and nothing about how HD frames reach
  // the AI pipeline, so `viewerRoute` alone must be a legal record — otherwise every producer
  // invents an `aiHdDelivery` and poisons the AI-HD line of the cost model. Restoring
  // `aiHdDelivery: AiHdDeliverySchema` (without `.optional()`) fails this line.
  assert.deepEqual(MediaRouteObservationSchema.parse({ viewerRoute: 'turn-tls' }), {
    viewerRoute: 'turn-tls',
  });
});

/* 2 - V2 connector accepted during migration. */
test('a V2 connector manifest is accepted until the migration window closes', () => {
  const v2 = {
    manifestVersion: 2,
    tenantId: 'kgf-studio',
    deviceId: 'connector-01',
    bootstrapEndpoint: 'https://hub.veyviz.com/connector-bootstrap/api/device/bootstrap-cert',
    publishTicketEndpoint: 'https://hubingest.veyviz.com/connector-api/api/device/publish-ticket',
    mqttUri: 'mqtts://veyviz-hub.tail4507f4.ts.net:8883',
  };
  const during = acceptConnectorManifest(v2, '2026-08-10T00:00:00.000Z');
  assert.equal(during.ok, true);
  assert.equal(during.version, 2);
  assert.equal(during.v2AcceptedUntil, CONNECTOR_MANIFEST_MIGRATION.v2AcceptedUntil);

  // Shipped V2 packages are unversioned; absent manifestVersion still reads as V2.
  const unversioned = acceptConnectorManifest(
    dropKey(v2, 'manifestVersion'),
    '2026-08-10T00:00:00.000Z',
  );
  assert.equal(unversioned.ok, true);
  assert.equal(unversioned.version, 2);

  // The window is bounded, and the bound is enforced rather than described.
  const after = acceptConnectorManifest(v2, '2027-01-01T00:00:00.000Z');
  assert.equal(after.ok, false);
  assert.match(after.reason, /migration window closed/);

  // V3 is unaffected by the V2 deadline.
  const v3After = acceptConnectorManifest(stagingManifest, '2027-01-01T00:00:00.000Z');
  assert.equal(v3After.ok, true);
  assert.equal(v3After.version, 3);

  assert.equal(acceptConnectorManifest({ ...v2, manifestVersion: 1 }).ok, false);
  assert.equal(acceptConnectorManifest('not-an-object').ok, false);

  // Shape beats label. Deleting one field must not downgrade a V3 package to the `.passthrough()`
  // V2 schema, which requires only tenantId and deviceId and would hand the caller `version: 2` —
  // the legacy guess-from-hostname path V3 exists to abolish. Deleting the `isV3Shape(root) ||`
  // term in acceptConnectorManifest fails these two lines.
  const unlabelledV3 = acceptConnectorManifest(
    dropKey(stagingManifest, 'manifestVersion'),
    '2026-08-10T00:00:00.000Z',
  );
  assert.equal(unlabelledV3.ok, false);
  assert.match(unlabelledV3.reason, /expected 3/);
  const mislabelledV3 = acceptConnectorManifest(
    { ...stagingManifest, manifestVersion: 2 },
    '2026-08-10T00:00:00.000Z',
  );
  assert.equal(mislabelledV3.ok, false);

  // Plaintext mqtt:// aimed at the public device-mTLS broker is a downgrade of that boundary; on a
  // tailnet host the transport is already a private mesh. Deleting the `mqttV2Endpoint` refine
  // makes the first of these two lines pass with `ok: true`.
  const withMqtt = (mqttUri) =>
    acceptConnectorManifest({ ...v2, mqttUri }, '2026-08-10T00:00:00.000Z');
  assert.equal(withMqtt('mqtt://mqtt-ingest.veyviz.com:1883').ok, false);
  assert.equal(withMqtt('mqtt://veyviz-hub.tail4507f4.ts.net:1883').ok, true);
});

/* 3 - V3 rejects missing media endpoints. */
test('V3 refuses a manifest that is missing its media endpoints', () => {
  assert.throws(() => ConnectorManifestV3Schema.parse(dropKey(stagingManifest, 'cloudMedia')));
  assert.throws(() => ConnectorManifestV3Schema.parse(dropKey(stagingManifest, 'viewerIce')));
  assert.throws(() =>
    ConnectorManifestV3Schema.parse({
      ...stagingManifest,
      cloudMedia: dropKey(stagingManifest.cloudMedia, 'rtspPublishUrl'),
    }),
  );
  assert.throws(() =>
    ConnectorManifestV3Schema.parse({
      ...stagingManifest,
      cloudMedia: dropKey(stagingManifest.cloudMedia, 'mqttUrl'),
    }),
  );
  assert.throws(() =>
    ConnectorManifestV3Schema.parse({
      ...stagingManifest,
      viewerIce: { ...stagingManifest.viewerIce, stunUrls: [] },
    }),
  );
  // Empty string is "missing" too, and an unencrypted scheme is not an RTSPS endpoint.
  assert.throws(() =>
    ConnectorManifestV3Schema.parse(withMedia(stagingManifest, { rtspPublishUrl: '' })),
  );
  assert.throws(() =>
    ConnectorManifestV3Schema.parse(
      withMedia(stagingManifest, {
        rtspPublishUrl: 'rtsp://stream-ingest-staging.veyviz.com:8554',
      }),
    ),
  );
  // direct-tailnet delivery with nowhere to deliver.
  assert.throws(() =>
    ConnectorManifestV3Schema.parse({
      ...stagingManifest,
      aiHd: { delivery: 'direct-tailnet' },
    }),
  );
});

/* 4 - staging/prod hostname cross-contamination rejected. */
test('a manifest mixing staging and production hostnames is refused, both directions', () => {
  assert.deepEqual(resolveMediaEnvironment(stagingManifest), { ok: true, environment: 'staging' });
  assert.deepEqual(resolveMediaEnvironment(productionManifest), {
    ok: true,
    environment: 'production',
  });

  // production package carrying a staging media name
  assert.throws(() =>
    ConnectorManifestV3Schema.parse(
      withMedia(productionManifest, {
        rtspPublishUrl: 'rtsps://stream-ingest-staging.veyviz.com:8555',
      }),
    ),
  );
  // staging package carrying a production media name
  assert.throws(() =>
    ConnectorManifestV3Schema.parse(
      withMedia(stagingManifest, { mqttUrl: 'mqtts://mqtt-ingest.veyviz.com:8883' }),
    ),
  );
  // production media, staging STUN
  assert.throws(() =>
    ConnectorManifestV3Schema.parse({
      ...productionManifest,
      viewerIce: {
        ...productionManifest.viewerIce,
        stunUrls: ['stun:turn-staging.veyviz.com:3478'],
      },
    }),
  );
  // production media, staging control plane
  assert.throws(() =>
    ConnectorManifestV3Schema.parse({
      ...productionManifest,
      controlPlane: {
        ...productionManifest.controlPlane,
        signalingUrl: 'wss://staging.veyviz.com/signaling/events',
      },
    }),
  );
  // staging media, production control plane
  assert.throws(() =>
    ConnectorManifestV3Schema.parse({
      ...stagingManifest,
      controlPlane: {
        ...stagingManifest.controlPlane,
        publishTicketUrl: 'https://hubingest.veyviz.com/connector-api/api/device/publish-ticket',
      },
    }),
  );
  // an unknown media hostname fails closed rather than being trusted
  assert.throws(() =>
    ConnectorManifestV3Schema.parse(
      withMedia(stagingManifest, { rtspPublishUrl: 'rtsps://media.example.com:8555' }),
    ),
  );

  // A MEDIA name sitting in a CONTROL-PLANE slot must vote, not abstain: it is exactly the
  // mispackaging this guard exists to catch. TURN is the only public media path, so a production
  // connector pointed at staging TURN is a silent total video outage for the tenant. Deleting the
  // `MEDIA_HOSTNAMES` arm of `lookupHost` leaves both of these refused for the WRONG reason
  // ("unrecognized hostname"), which is why the reason is read and not just the throw.
  assert.match(
    refusal({
      ...productionManifest,
      viewerIce: {
        ...productionManifest.viewerIce,
        turnCredentialEndpoint: 'https://turn-staging.veyviz.com/api/turn-credentials',
      },
    }),
    /mixed environments/,
  );
  assert.match(
    refusal(
      withControlPlane(productionManifest, {
        publishTicketUrl: 'https://mqtt-ingest-staging.veyviz.com/connector-api/p',
      }),
    ),
    /mixed environments/,
  );

  // A single trailing root dot names the same host on the wire. Deleting the trailing-dot strip in
  // `normalizeHostname` makes the first assertion refuse for "unrecognized hostname" instead of
  // "mixed environments", and turns the legitimate production manifest below into a refusal.
  assert.match(
    refusal(
      withControlPlane(stagingManifest, { publishTicketUrl: 'https://hubingest.veyviz.com./p' }),
    ),
    /mixed environments/,
  );
  assert.equal(
    ConnectorManifestV3Schema.safeParse(
      withMedia(productionManifest, { rtspPublishUrl: 'rtsps://stream-ingest.veyviz.com.:8555' }),
    ).success,
    true,
  );
  // Two or more trailing dots is malformed, not a synonym, and fails closed.
  assert.match(
    refusal(
      withMedia(productionManifest, { rtspPublishUrl: 'rtsps://stream-ingest.veyviz.com..:8555' }),
    ),
    /unparsable endpoint at cloudMedia\.rtspPublishUrl/,
  );

  // Codex 5.3 is a SUBSTRING rule: a production package must never CONTAIN a staging DNS name.
  // The authority is not the only place one hides, and the connector's parser is not in this tree.
  //
  // On a DECLARED V3 field the fragment and query forms are now refused one step earlier, by
  // `parseEndpointHost` - a query or fragment on a declared endpoint is where a credential rides,
  // so it never reaches the substring loop. Both are still refusals; only the reason moved.
  assert.match(
    refusal(
      withMedia(productionManifest, {
        rtspPublishUrl: 'rtsps://stream-ingest.veyviz.com:8555#stream-ingest-staging.veyviz.com',
      }),
    ),
    /unparsable endpoint at cloudMedia\.rtspPublishUrl/,
  );
  assert.match(
    refusal(
      withMedia(productionManifest, {
        rtspPublishUrl:
          'rtsps://stream-ingest.veyviz.com:8555?host=stream-ingest-staging.veyviz.com',
      }),
    ),
    /unparsable endpoint at cloudMedia\.rtspPublishUrl/,
  );
  // The path form has no earlier refusal - a path segment is indistinguishable from a legitimate
  // one - so this case, and this case alone, is what the substring loop is load-bearing for.
  // Deleting the `for (const host of ALL_HOSTNAMES)` loop in `resolveMediaEnvironment` makes it
  // parse as a clean production manifest with the staging name shipping verbatim.
  assert.match(
    refusal(
      withMedia(productionManifest, {
        rtspPublishUrl:
          'rtsps://stream-ingest.veyviz.com:8555/stream-ingest-staging.veyviz.com/live',
      }),
    ),
    /mixed environments/,
  );

  // V2 strings abstain rather than refuse, so all three shapes DO reach the substring loop there.
  // This keeps the mutation proof for the query and fragment forms that the V3 arm above lost.
  for (const rtspPublishUrl of [
    'rtsps://stream-ingest.veyviz.com:8555#stream-ingest-staging.veyviz.com',
    'rtsps://stream-ingest.veyviz.com:8555?host=stream-ingest-staging.veyviz.com',
    'rtsps://stream-ingest.veyviz.com:8555/stream-ingest-staging.veyviz.com/live',
  ]) {
    const result = resolveMediaEnvironment({
      manifestVersion: 2,
      tenantId: 'kgf-studio',
      deviceId: 'connector-01',
      bootstrapEndpoint: 'https://hubingest.veyviz.com/b',
      rtspPublishUrl,
    });
    assert.equal(result.ok, false, rtspPublishUrl);
    assert.match(result.reason, /mixed environments/, rtspPublishUrl);
  }

  // hub.veyviz.com is the production browser host in AGENTS.md and context/PROJECT.md; the ADR
  // says app.veyviz.com. Both are real, and a name missing from the table abstains instead of
  // voting. Deleting either entry from CONTROL_PLANE_HOSTNAMES fails the matching line below.
  assert.equal(CONTROL_PLANE_HOSTNAMES['hub.veyviz.com'], 'production');
  assert.equal(CONTROL_PLANE_HOSTNAMES['app.veyviz.com'], 'production');
  assert.equal(MEDIA_HOSTNAMES['turn-staging.veyviz.com'], 'staging');
  assert.match(
    refusal(
      withControlPlane(stagingManifest, { signalingUrl: 'wss://hub.veyviz.com/signaling/events' }),
    ),
    /mixed environments/,
  );

  // The environment is derived from the hostnames the package carries, never from a label. The
  // `.strict()` throw below only proves an unknown key is refused - it passes unchanged with the
  // whole `resolveMediaEnvironment` call deleted from the superRefine. The derivation assertion is
  // the one that fails if the label is ever consulted.
  assert.deepEqual(resolveMediaEnvironment({ ...productionManifest, environment: 'staging' }), {
    ok: true,
    environment: 'production',
  });
  assert.throws(() =>
    ConnectorManifestV3Schema.parse({ ...productionManifest, environment: 'staging' }),
  );

  // V2 packages are held to the no-mixing rule as well.
  const mixedV2 = acceptConnectorManifest(
    {
      manifestVersion: 2,
      tenantId: 'kgf-studio',
      deviceId: 'connector-01',
      bootstrapEndpoint: 'https://staging.veyviz.com/connector-bootstrap',
      publishTicketEndpoint: 'https://hubingest.veyviz.com/connector-api',
    },
    '2026-08-10T00:00:00.000Z',
  );
  assert.equal(mixedV2.ok, false);
  assert.match(mixedV2.reason, /mixed environments/);

  // Both directions across the control-plane/media split, which the V2 case above never crossed:
  // a staging bootstrap publishing to the PRODUCTION broker, and its mirror. Deleting the
  // `walkStrings(root, '', refs, 0)` call in `collectEndpoints` makes both return ok: true.
  const v2Mixed = (fields) =>
    acceptConnectorManifest(
      { manifestVersion: 2, tenantId: 'kgf-studio', deviceId: 'connector-01', ...fields },
      '2026-08-10T00:00:00.000Z',
    );
  for (const fields of [
    {
      bootstrapEndpoint: 'https://staging.veyviz.com/b',
      mqttUri: 'mqtts://mqtt-ingest.veyviz.com:8883',
    },
    {
      bootstrapEndpoint: 'https://hubingest.veyviz.com/b',
      mqttUri: 'mqtts://mqtt-ingest-staging.veyviz.com:8883',
    },
    // hub.veyviz.com specifically: a production bootstrap inside an otherwise staging package.
    {
      bootstrapEndpoint: 'https://hub.veyviz.com/connector-bootstrap/api/device/bootstrap-cert',
      publishTicketEndpoint:
        'https://ingest-staging.veyviz.com/connector-api/api/device/publish-ticket',
    },
    // A URL field nobody modelled. The V2 shape is owned by the connector repository, not here, so
    // any hand-written field list is guaranteed to be incomplete - these three production
    // endpoints sit in keys `ConnectorManifestV2Schema` does not declare.
    {
      bootstrapEndpoint: 'https://staging.veyviz.com/b',
      rtspPublishUrl: 'rtsps://stream-ingest.veyviz.com:8555',
      signalingUrl: 'wss://app.veyviz.com/signaling/events',
      stunUrls: ['stun:turn.veyviz.com:3478'],
    },
  ]) {
    const result = v2Mixed(fields);
    assert.equal(result.ok, false);
    assert.match(result.reason, /mixed environments/);
  }
});

/* 4a - the same rule on a package the SIZE of a real one. */
test('the no-mixing rule holds on a real-size V2 package, not just a four-field fixture', () => {
  // Every V2 fixture above carries three or four strings. That is not what a connector emits, and
  // a guarantee certified on a toy is not certified. Measured on the built module before this was
  // fixed: this exact package was REFUSED at 30 cameras and ACCEPTED at 31, because the walk was
  // capped at 64 strings and the production broker fell off the end of it. The cameras are not
  // decoration - they are the payload that used to defeat the check.
  const realSize = (cameraCount, extra) => ({
    manifestVersion: 2,
    tenantId: 'kgf-studio',
    deviceId: 'connector-01',
    bootstrapEndpoint: 'https://staging.veyviz.com/connector-bootstrap',
    cameras: Array.from({ length: cameraCount }, (_, index) => ({
      id: `cam-${index}`,
      name: `Camera ${index}`,
      url: `rtsp://192.168.1.${index % 250}/stream1`,
    })),
    ...extra,
  });

  // A clean staging package of realistic size is ACCEPTED - the bound must not manufacture
  // refusals for packages the product actually ships. 2000 cameras at three strings each is the
  // supported producer shape, and a 4096-string bound REFUSED it: measured, that package came back
  // "manifest too large or too deeply nested to verify". A refusal there is a total video outage
  // for the tenant, because TURN is the only public media path. This assertion is the reason the
  // bound is 65536 and not a number that merely looked generous.
  for (const cameraCount of [200, 2000]) {
    const clean = resolveMediaEnvironment(
      realSize(cameraCount, { mqttUri: 'mqtts://mqtt-ingest-staging.veyviz.com:8883' }),
    );
    assert.deepEqual(clean, { ok: true, environment: 'staging' }, `${cameraCount} cameras`);
  }

  // The same package with the PRODUCTION broker is refused at every size, including sizes past the
  // old cap. Restoring `refs.length >= 64` in `walkStrings` turns the last three back into
  // `{ ok: true, environment: 'staging' }` - a staging connector publishing to production, waved
  // through by the guard built to catch it.
  for (const cameraCount of [1, 30, 31, 64, 200, 1000]) {
    const mixed = resolveMediaEnvironment(
      realSize(cameraCount, { mqttUri: 'mqtts://mqtt-ingest.veyviz.com:8883' }),
    );
    assert.equal(mixed.ok, false, `expected refusal at ${cameraCount} cameras`);
    assert.match(mixed.reason, /mixed environments/, `at ${cameraCount} cameras`);
  }
});

/* 4e - a V3-SHAPED package still has to have its undeclared root keys read. */
test('a V3-shaped package cannot hide a hostname in an undeclared root key', () => {
  // `resolveMediaEnvironment` is exported from the barrel and runs on RAW input, before
  // `.strict()` has had any chance to refuse an unknown key - so `.strict()` is not standing
  // guard here. Measured before this was fixed: this exact object returned
  // `{ ok: true, environment: 'staging' }` - a staging package publishing to the PRODUCTION
  // broker AND the production RTSP ingest, waved through at any size, with no padding and no
  // relation to the walk bounds. Deleting the undeclared-root-key loop in `collectEndpoints`
  // restores that.
  const smuggled = resolveMediaEnvironment({
    manifestVersion: 2,
    tenantId: 'kgf-studio',
    deviceId: 'connector-01',
    cloudMedia: { mqttUrl: 'mqtts://mqtt-ingest-staging.veyviz.com:8883' },
    mqttUri: 'mqtts://mqtt-ingest.veyviz.com:8883',
    rtspPublishUrl: 'rtsps://stream-ingest.veyviz.com:8555',
  });
  assert.equal(smuggled.ok, false);
  assert.match(smuggled.reason, /mixed environments/);

  // A clean V3 manifest is unaffected: every root key it carries is declared, so the loop finds
  // nothing to add and the eight required endpoints still decide the verdict.
  assert.deepEqual(resolveMediaEnvironment(productionManifest), {
    ok: true,
    environment: 'production',
  });
});

/* 4f - the legacy V2 shape is not ours to tighten, and a refusal has to name its cause. */
test('V2 keeps its query strings; V3 refuses them and says why', () => {
  const v2 = (fields) =>
    acceptConnectorManifest(
      { manifestVersion: 2, tenantId: 'kgf-studio', deviceId: 'connector-01', ...fields },
      '2026-08-10T00:00:00.000Z',
    );

  // V2 packages are already installed in the field and this module cannot see what they carry.
  // Measured before the legacy split existed: both of these were ACCEPTED before the query ban
  // and refused after it - and refusing a connector's bootstrap URL is a total outage for that
  // tenant. Removing `{ legacy: true }` from the V2 endpoint helpers fails these two lines.
  assert.equal(
    v2({ bootstrapEndpoint: 'https://staging.veyviz.com/api/device/bootstrap-cert?tenant=kgf' }).ok,
    true,
  );
  assert.equal(
    v2({ mqttUri: 'mqtts://veyviz-hub.tail4507f4.ts.net:8883?clientId=connector-01' }).ok,
    true,
  );
  // Userinfo is refused on BOTH - that ban predates this contract and is not relaxed.
  const withUserinfo = v2({ bootstrapEndpoint: 'https://u:SUPERSECRET@staging.veyviz.com/b' });
  assert.equal(withUserinfo.ok, false);
  assert.doesNotMatch(withUserinfo.reason, /SUPERSECRET/);
  assert.match(withUserinfo.reason, /userinfo/);

  // The cause, not a substitute for it. This used to read `expected a wss endpoint` on a URL
  // that IS wss - the real failure rendered as a different, wrong one, which is the class-2
  // shape this program forbids. The message names a cause and never a value.
  const queryOnV3 = refusal(
    withControlPlane(productionManifest, {
      signalingUrl: 'wss://app.veyviz.com/signaling/events?tenantId=kgf-studio',
    }),
  );
  assert.match(queryOnV3, /query string/);
  assert.doesNotMatch(queryOnV3, /kgf-studio/);
});

/* 4g - a long string is read, not skipped and not refused. */
test('a certificate PEM in a V2 package neither hides a hostname nor refuses the package', () => {
  // `caCertificatePem` is measured at 1174-1200 chars for a 2048-bit CA, 1880 for 4096-bit and
  // 2348 for a root+intermediate chain - an ordinary operator choice. A 2048-char per-string
  // bound refused every enrollment package for such a tenant; skipping the string instead hid
  // whatever hostname it carried. It is now an ordinary abstaining ref: `new URL()` throws on a
  // PEM so it never votes as an endpoint, but it still reaches the substring scan.
  const pem = `-----BEGIN CERTIFICATE-----\n${'A'.repeat(2400)}\n-----END CERTIFICATE-----`;
  const shell = {
    manifestVersion: 2,
    tenantId: 'kgf-studio',
    deviceId: 'connector-01',
    bootstrapEndpoint: 'https://staging.veyviz.com/b',
    mqttUri: 'mqtts://mqtt-ingest-staging.veyviz.com:8883',
  };
  assert.deepEqual(resolveMediaEnvironment({ ...shell, caCertificatePem: pem }), {
    ok: true,
    environment: 'staging',
  });

  // And the substring scan still reads it: a production hostname hidden inside a long blob is
  // caught rather than skipped for being long.
  const smuggled = resolveMediaEnvironment({
    ...shell,
    caCertificatePem: `${pem}\n# issued for mqtt-ingest.veyviz.com`,
  });
  assert.equal(smuggled.ok, false);
  assert.match(smuggled.reason, /mixed environments/);
});

/* 4h - a value the walk cannot READ is not a value that is absent. */
test('a container the walk cannot enumerate is refused, not reported clean', () => {
  const shell = {
    manifestVersion: 2,
    tenantId: 'kgf-studio',
    deviceId: 'connector-01',
    bootstrapEndpoint: 'https://staging.veyviz.com/b',
  };
  const production = 'mqtts://mqtt-ingest.veyviz.com:8883';

  class HiddenField {
    constructor(value) {
      Object.defineProperty(this, 'mqtt', { value, enumerable: false });
    }
  }

  // Every one of these measured as `{ ok: true, environment: 'staging' }` before this test
  // existed - a confident verdict over a package carrying the PRODUCTION broker, which is the
  // failure-as-successful-result class by name. `Object.entries` sees into none of them.
  // JSON-parsed input never produces one, which is exactly why it stayed invisible, and
  // `resolveMediaEnvironment` is exported from the barrel and takes `unknown`.
  const unreadable = [
    ['Map', new Map([['mqtt', production]])],
    ['Set', new Set([production])],
    ['URL object', new URL('https://mqtt-ingest.veyviz.com/x')],
    ['boxed String', new String(production)],
    ['non-enumerable field', new HiddenField(production)],
    ['toJSON-only', { toJSON: () => production }],
  ];
  for (const [label, value] of unreadable) {
    const result = resolveMediaEnvironment({ ...shell, hidden: value });
    assert.equal(result.ok, false, `${label} was accepted`);
    assert.match(result.reason, /could not be fully read/, label);
  }

  // The ordinary shapes a real manifest is made of stay readable - the guard must not refuse
  // every package that contains an array or a nested object.
  assert.deepEqual(
    resolveMediaEnvironment({
      ...shell,
      mqttUri: 'mqtts://mqtt-ingest-staging.veyviz.com:8883',
      cameras: [{ id: 'c1', url: 'rtsp://192.168.1.10/s' }],
      nested: { a: { b: 'https://staging.veyviz.com/x' } },
    }),
    { ok: true, environment: 'staging' },
  );
});

/* 4i - the substring rule reads the percent-decoded form too. */
test('percent-encoding cannot hide a hostname from the substring rule', () => {
  const shell = {
    manifestVersion: 2,
    tenantId: 'kgf-studio',
    deviceId: 'connector-01',
    bootstrapEndpoint: 'https://staging.veyviz.com/b',
  };
  // WHATWG normalises `%2E` inside the AUTHORITY, so the encoded form was only invisible OUTSIDE
  // it - precisely where this substring rule is the only thing looking. Measured before the fix:
  // the path case below returned `{ ok: true, environment: 'staging' }` while the identical URL
  // with a literal dot was refused. Deleting `percentDecodedHaystack` restores that.
  for (const value of [
    'https://example.net/mqtt-ingest%2Eveyviz.com',
    'https://example.net/MQTT-INGEST%2Eveyviz.com',
    'https://mqtt-ingest%2Eveyviz.com/b',
  ]) {
    const result = resolveMediaEnvironment({ ...shell, note: value });
    assert.equal(result.ok, false, value);
    assert.match(result.reason, /mixed environments/, value);
  }
  // A malformed escape must not throw and must not lose the raw scan.
  const malformed = resolveMediaEnvironment({
    ...shell,
    note: 'https://example.net/%E0%A4%A-mqtt-ingest.veyviz.com',
  });
  assert.equal(malformed.ok, false);
  assert.match(malformed.reason, /mixed environments/);
});

/* 4c - a walk that stopped early must refuse, never report clean. */
test('a manifest too large or too deep to walk is refused, not reported clean', () => {
  const shell = {
    manifestVersion: 2,
    tenantId: 'kgf-studio',
    deviceId: 'connector-01',
    bootstrapEndpoint: 'https://staging.veyviz.com/connector-bootstrap',
  };
  const tooLarge = /could not be fully read/;

  // Past MAX_WALKED_STRINGS. Every one of these hides whatever sits after it.
  const wide = { ...shell, pad: Array.from({ length: 70000 }, (_, index) => `pad-${index}`) };
  assert.equal(resolveMediaEnvironment(wide).ok, false);
  assert.match(resolveMediaEnvironment(wide).reason, tooLarge);

  // Past MAX_WALK_DEPTH, with a PRODUCTION broker buried at the bottom: the exact package the
  // depth bound used to hide.
  let nested = 'mqtts://mqtt-ingest.veyviz.com:8883';
  for (let level = 0; level < 40; level += 1) nested = { child: nested };
  const deep = resolveMediaEnvironment({ ...shell, nested });
  assert.equal(deep.ok, false);
  assert.match(deep.reason, tooLarge);

  // PIN THE DEPTH, not just the far side of it. Nothing asserted where the bound sat, so
  // MAX_WALK_DEPTH could be dropped back to 6 - the value this file's own comment calls a hole -
  // with the whole suite still green. A hostname at depth 12 has to VOTE, not be refused.
  let midDepth = 'mqtts://mqtt-ingest.veyviz.com:8883';
  for (let level = 0; level < 12; level += 1) midDepth = { child: midDepth };
  const mid = resolveMediaEnvironment({ ...shell, midDepth });
  assert.equal(mid.ok, false);
  assert.match(mid.reason, /mixed environments/, 'depth 12 must be READ, not refused unread');

  // A LONG string is neither skipped nor refused - it is read like any other. There is no
  // per-string length bound; see test 4g for why (a legitimate certificate chain exceeded it).
  assert.deepEqual(resolveMediaEnvironment({ ...shell, blob: 'y'.repeat(9000) }), {
    ok: true,
    environment: 'staging',
  });

  // Mutation proof: replacing `state.truncated = true` with a bare `return` in `walkStrings`
  // makes both of the above report `{ ok: true, environment: 'staging' }`.
  const justUnderTheBound = resolveMediaEnvironment({
    ...shell,
    pad: Array.from({ length: 60000 }, (_, index) => `pad-${index}`),
  });
  assert.deepEqual(justUnderTheBound, { ok: true, environment: 'staging' });
});

/* 4d - the three places a credential rides inside an endpoint string, and the one that is not
   enforced. The module header claims exactly this and no more. */
test('a credential cannot ride in userinfo, a query string, or a fragment', () => {
  const publishUrl = (value) => withMedia(productionManifest, { rtspPublishUrl: value });

  for (const [label, value] of [
    ['userinfo', 'rtsps://user:SUPERSECRET@stream-ingest.veyviz.com:8555/publish'],
    ['query string', 'rtsps://stream-ingest.veyviz.com:8555/publish?token=SUPERSECRET'],
    ['fragment', 'rtsps://stream-ingest.veyviz.com:8555/publish#pw=SUPERSECRET'],
  ]) {
    const reason = refusal(publishUrl(value));
    assert.doesNotMatch(reason, /SUPERSECRET/, `${label} refusal echoed the secret`);
  }

  // NO declared endpoint carries a query, including a STUN URL. RFC 7064 gives `stun:` no query
  // component at all - only RFC 7065's `turn:` defines `?transport=`, and V3 declares no `turn:`
  // field anywhere. An earlier revision allowed `?transport=` here; the only thing that exception
  // could ever accept was a malformed STUN URI.
  const withStun = (stunUrl) => ({
    ...productionManifest,
    viewerIce: { ...productionManifest.viewerIce, stunUrls: [stunUrl] },
  });
  assert.equal(
    ConnectorManifestV3Schema.safeParse(withStun('stun:turn.veyviz.com:3478')).success,
    true,
  );
  for (const stunUrl of [
    'stun:turn.veyviz.com:3478?transport=udp',
    'stun:turn.veyviz.com:3478?transport=udp&pw=SUPERSECRET',
    'stun:turn.veyviz.com:3478?secret=SUPERSECRET',
    'stun:user:SUPERSECRET@turn.veyviz.com:3478',
  ]) {
    assert.equal(ConnectorManifestV3Schema.safeParse(withStun(stunUrl)).success, false, stunUrl);
  }

  // EMPTY components are still the delimiter. WHATWG reports `''` for the query of `host?`, the
  // fragment of `host#` and the username of `//@host`, so a truthiness test on url.search /
  // url.hash / url.username passes all three and the value round-trips verbatim. These three
  // assertions go red the moment the checks are moved back onto the parsed components.
  for (const value of [
    'rtsps://stream-ingest.veyviz.com:8555/publish?',
    'rtsps://stream-ingest.veyviz.com:8555/publish#',
    'rtsps://@stream-ingest.veyviz.com:8555/publish',
  ]) {
    assert.equal(parseEndpointHost(value), null, value);
    refusal(publishUrl(value));
  }

  // THE DISCLOSED LIMIT, pinned so it cannot quietly become a claim. A secret in a PATH SEGMENT is
  // NOT refused and round-trips verbatim. `parseEndpointHost` cannot tell it from a real path.
  // If this ever starts refusing, the module header's third bullet must be deleted in the same PR.
  const pathSecret = publishUrl('rtsps://stream-ingest.veyviz.com:8555/publish/SUPERSECRET');
  const accepted = ConnectorManifestV3Schema.safeParse(pathSecret);
  assert.equal(
    accepted.success,
    true,
    'path-segment secrets are a documented limit, not a refusal',
  );
  assert.equal(
    accepted.data.cloudMedia.rtspPublishUrl,
    'rtsps://stream-ingest.veyviz.com:8555/publish/SUPERSECRET',
  );
  assert.equal(parseEndpointHost('rtsps://h.example/p/SECRET')?.hostname, 'h.example');
});

/* 4b - every hostname-bearing field fails closed, and no refusal echoes an endpoint value. */
test('an unrecognized or credential-bearing endpoint is refused without echoing it', () => {
  // Device enrolment, certificate rotation, signalling and the TURN credential source. V3 is
  // `.strict()` over the fixed product DNS names, so "not in the table" is a mispackaged bundle,
  // not a per-deployment address. Deleting the `else if (ref.required)` refusal in
  // `resolveMediaEnvironment` - or flipping `required: true` off in the V3 arm of
  // `collectEndpoints` - makes every one of these five parse as a clean production manifest.
  const attacker = [
    [
      withControlPlane(productionManifest, { bootstrapUrl: 'https://attacker.example.net/x' }),
      'controlPlane.bootstrapUrl',
    ],
    [
      withControlPlane(productionManifest, {
        rotateCertificateUrl: 'https://attacker.example.net/x',
      }),
      'controlPlane.rotateCertificateUrl',
    ],
    [
      withControlPlane(productionManifest, { signalingUrl: 'wss://attacker.example.net/s' }),
      'controlPlane.signalingUrl',
    ],
    [
      {
        ...productionManifest,
        viewerIce: {
          ...productionManifest.viewerIce,
          turnCredentialEndpoint: 'https://attacker.example.net/turn',
        },
      },
      'viewerIce.turnCredentialEndpoint',
    ],
    [
      {
        ...productionManifest,
        viewerIce: {
          ...productionManifest.viewerIce,
          stunUrls: ['stun:attacker.example.net:3478'],
        },
      },
      'viewerIce.stunUrls[0]',
    ],
  ];
  for (const [manifest, path] of attacker) {
    assert.match(
      refusal(manifest),
      new RegExp(`unrecognized hostname at ${path.replace(/[.[\]]/g, '\\$&')}`),
    );
  }

  // `aiHd.tailnetDomain` decides where HD frames are sent for AI and carries no scheme, so
  // `collectEndpoints` cannot vote on it. Deleting the `.regex(/\.ts\.net$/i)` on `tailnetDomain`
  // makes this an unconstrained 253-character video exfiltration path.
  assert.match(
    refusal({
      ...productionManifest,
      aiHd: { delivery: 'cloud', tailnetDomain: 'attacker.example.net' },
    }),
    /\.ts\.net tailnet domain/,
  );

  // Credentials in URL userinfo. Two of the Codex 7.1 never-log entries - the RTSP publish ticket
  // password and the TURN password - ride exactly there, and the first thing anyone does with a
  // manifest is log it. Deleting `if (url.username || url.password) return null;` from
  // `parseEndpointHost` makes all three of these parse and round-trip the secret verbatim.
  assert.equal(
    parseEndpointHost('rtsps://publisher:t1ck3tp4ss@stream-ingest.veyviz.com:8555'),
    null,
  );
  assert.equal(
    ConnectorManifestV3Schema.safeParse(
      withMedia(productionManifest, {
        rtspPublishUrl: 'rtsps://publisher:t1ck3tp4ss@stream-ingest.veyviz.com:8555/live',
      }),
    ).success,
    false,
  );
  assert.equal(
    ConnectorManifestV3Schema.safeParse(
      withMedia(productionManifest, {
        mqttUrl: 'mqtts://dev:mqttsecret@mqtt-ingest.veyviz.com:8883',
      }),
    ).success,
    false,
  );

  // A refusal names the field path and at most a parsed hostname. Restoring the endpoint value to
  // that reason string (`unparsable endpoint: ${ref.url}`) fails the first of these two lines and
  // leaks the publish password into every caller's log.
  const leaky = resolveMediaEnvironment({
    cloudMedia: {
      rtspPublishUrl: 'rtsps://device01:S3cretPublishPassword@stream ingest.veyviz.com:8555/cam',
    },
  });
  assert.equal(leaky.ok, false);
  assert.doesNotMatch(leaky.reason, /S3cretPublishPassword/);
  assert.match(leaky.reason, /unparsable endpoint at cloudMedia\.rtspPublishUrl/);

  // Only STUN/TURN have the RFC 7064/7065 opaque form. Reading a hostname out of an opaque path on
  // rtsps/https/wss/mqtts checks a position no client parses. Deleting
  // `if (!OPAQUE_HOST_SCHEMES.has(scheme)) return null;` makes both of these parse.
  assert.equal(parseEndpointHost('rtsps:stream-ingest.veyviz.com:8555'), null);
  assert.equal(
    ConnectorManifestV3Schema.safeParse(
      withMedia(productionManifest, {
        rtspPublishUrl: 'rtsps:stream-ingest.veyviz.com:8555/../@attacker.example.net/x',
      }),
    ).success,
    false,
  );
  // ...and the opaque form still has to handle a legitimate bracketed IPv6 literal. Deleting the
  // `opaque.startsWith('[')` branch yields the host `[2001` instead.
  assert.deepEqual(parseEndpointHost('stun:[2001:db8::1]:3478'), {
    scheme: 'stun',
    hostname: '[2001:db8::1]',
  });

  // The allowlists are object literals, so a bare `table[host]` reaches Object.prototype and
  // `constructor` resolves truthy - walking straight past the fail-closed rule and handing the
  // caller the Object function as the "environment". Deleting the
  // `Object.prototype.hasOwnProperty` guards in `lookupHost` fails both of these.
  for (const host of ['constructor', '__proto__', 'toString']) {
    const resolved = resolveMediaEnvironment({
      cloudMedia: { rtspPublishUrl: `rtsps://${host}:8555` },
    });
    assert.equal(resolved.ok, false);
    assert.match(resolved.reason, /unrecognized hostname/);
  }

  // `ok: true` on garbage is the shape most likely to be misread as a pass by the next caller.
  // Deleting either early return in `resolveMediaEnvironment` fails the matching line.
  for (const garbage of [undefined, null, 42, 'not-an-object', []]) {
    assert.deepEqual(resolveMediaEnvironment(garbage), {
      ok: false,
      reason: 'manifest is not an object',
    });
  }
  for (const empty of [{}, { cloudMedia: {} }]) {
    assert.deepEqual(resolveMediaEnvironment(empty), {
      ok: false,
      reason: 'no endpoints found in manifest',
    });
  }
});

/* 5 - viewer route and AI route cannot overwrite each other.
   The compile-time half of this guarantee lives in media-endpoints-v3.ts as
   `MediaRouteBrandProofs` and is enforced by `tsc -p tsconfig.build.json`, which must run before
   this file can import ../dist. That build now sets `noEmitOnError: true`: without it tsc exited 2
   on a removed brand and STILL wrote dist, so this suite went 6/6 green over a build that had
   already failed. Removing a brand now leaves no dist for this file to import. */
test('viewer route and AI route cannot overwrite each other', () => {
  const viewerRoutes = [...VIEWER_MEDIA_ROUTES];
  const aiValues = [...AI_HD_ROUTES, ...AI_HD_DELIVERY_MODES];

  assert.deepEqual(viewerRoutes, [
    'direct-host',
    'direct-srflx',
    'turn-udp',
    'turn-tcp',
    'turn-tls',
    'legacy-cloud',
    'mqtt-jpeg',
  ]);
  // The two vocabularies are disjoint sets; merging them fails here.
  assert.deepEqual(
    viewerRoutes.filter((route) => aiValues.includes(route)),
    [],
  );

  for (const route of viewerRoutes) {
    assert.equal(ViewerMediaRouteSchema.parse(route), route);
    assert.throws(() => AiHdRouteSchema.parse(route));
    assert.throws(() => AiHdDeliverySchema.parse(route));
    assert.throws(() =>
      MediaRouteObservationSchema.parse({ viewerRoute: route, aiHdDelivery: route }),
    );
    assert.throws(() =>
      MediaRouteObservationSchema.parse({
        viewerRoute: 'direct-host',
        aiHdDelivery: 'cloud',
        aiHdRoute: route,
      }),
    );
  }

  for (const value of aiValues) {
    assert.throws(() => ViewerMediaRouteSchema.parse(value));
    assert.throws(() =>
      MediaRouteObservationSchema.parse({ viewerRoute: value, aiHdDelivery: 'cloud' }),
    );
  }

  for (const route of AI_HD_ROUTES) {
    assert.equal(AiHdRouteSchema.parse(route), route);
  }
  for (const mode of AI_HD_DELIVERY_MODES) {
    assert.equal(AiHdDeliverySchema.parse(mode), mode);
  }
});

/* Build-gate half of Codex 8.4: a viewer policy that can leave no path at all is refused. */
test('connector-first with every fallback disabled is refused', () => {
  const base = {
    machineIngressMode: 'tailscale',
    aiHdDelivery: 'cloud',
    viewerMediaMode: 'connector-first',
    turnFallbackEnabled: false,
    legacyCloudFallbackEnabled: false,
  };
  assert.throws(() => MediaPolicyConfigSchema.parse(base));
  assert.equal(
    MediaPolicyConfigSchema.safeParse({ ...base, turnFallbackEnabled: true }).success,
    true,
  );
  assert.equal(
    MediaPolicyConfigSchema.safeParse({ ...base, legacyCloudFallbackEnabled: true }).success,
    true,
  );
  // Under cloud-only the viewer's peer is the cloud SFU, which cannot advertise a direct candidate
  // to a phone behind carrier NAT, and coturn carries 100% of live video. TURN is not this mode's
  // fallback, it is its only path, so turning it off is a total outage rather than a degraded one.
  // Deleting the `viewerMediaMode === 'cloud-only' && !config.turnFallbackEnabled` issue in
  // MediaPolicyConfigSchema makes the first of these two lines pass with `success: true`.
  assert.equal(
    MediaPolicyConfigSchema.safeParse({ ...base, viewerMediaMode: 'cloud-only' }).success,
    false,
  );
  assert.equal(
    MediaPolicyConfigSchema.safeParse({
      ...base,
      viewerMediaMode: 'cloud-only',
      turnFallbackEnabled: true,
    }).success,
    true,
  );
  assert.equal(
    MediaPolicyConfigSchema.safeParse({ ...base, machineIngressMode: 'public-lb' }).success,
    false,
  );
});
