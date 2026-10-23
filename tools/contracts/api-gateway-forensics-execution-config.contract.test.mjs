import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const contracts = require('../../libs/contracts/dist/api-gateway-commands.js');
const {
  API_GATEWAY_INTERNAL_COMMANDS,
  ForensicsSiteSummaryReplySchema,
  parseApiGatewayCommandPayload,
} = contracts;
const configCommands = API_GATEWAY_INTERNAL_COMMANDS.forensics.executionConfig;
const siteSummaryCommand = API_GATEWAY_INTERNAL_COMMANDS.forensics.siteSummary;

test('forensics execution-config owner commands accept their strict payload contracts', () => {
  const envelope = {
    tenantId: 'tenant-a',
    serviceClientId: 'ai-worker-a',
    internalToken: 'unit-test-token',
  };
  assert.deepEqual(parseApiGatewayCommandPayload(configCommands.currentGet, envelope), envelope);
  assert.deepEqual(parseApiGatewayCommandPayload(configCommands.revoke, envelope), envelope);

  const revise = {
    ...envelope,
    body: {
      state: 'active',
      mode: 'mock',
      recipeRef: 'mock-recipe-v1',
      providerRef: 'mock-provider-v1',
      modelRef: 'mock-model-v1',
    },
  };
  assert.deepEqual(parseApiGatewayCommandPayload(configCommands.revise, revise), revise);
});

test('forensics execution-config commands reject caller identity and extra fields in payloads', () => {
  const envelope = {
    tenantId: 'tenant-a',
    serviceClientId: 'ai-worker-a',
    internalToken: 'unit-test-token',
  };
  assert.throws(() =>
    parseApiGatewayCommandPayload(configCommands.currentGet, {
      ...envelope,
      requestedBy: 'user-a',
    }),
  );
  assert.throws(() =>
    parseApiGatewayCommandPayload(configCommands.revise, {
      ...envelope,
      body: {
        state: 'active',
        mode: 'mock',
        recipeRef: 'mock-recipe-v1',
        providerRef: 'mock-provider-v1',
        modelRef: 'mock-model-v1',
        actorId: 'user-a',
      },
    }),
  );
  assert.throws(() =>
    parseApiGatewayCommandPayload(configCommands.revise, {
      ...envelope,
      body: {
        state: 'revoked',
        mode: 'live',
        recipeRef: 'recipe-v1',
        providerRef: 'provider-v1',
        modelRef: 'model-v1',
      },
    }),
  );
});

test('forensics site summary accepts a strict exact camera-list scope and verified aggregate reply', () => {
  const request = {
    tenantId: 'tenant-a',
    siteRef: 'site-a',
    cameraRefs: ['camera-a', 'camera-b'],
    from: '2026-09-01T00:00:00Z',
    to: '2026-09-02T00:00:00+00:00',
    internalToken: 'unit-test-token',
  };
  assert.deepEqual(parseApiGatewayCommandPayload(siteSummaryCommand, request), request);

  const emptyExactScope = { ...request, cameraRefs: [] };
  assert.deepEqual(
    parseApiGatewayCommandPayload(siteSummaryCommand, emptyExactScope),
    emptyExactScope,
  );

  const reply = {
    tenantId: 'tenant-a',
    siteRef: 'site-a',
    cameraRefs: ['camera-a', 'camera-b'],
    interval: { from: request.from, to: request.to },
    capturedAt: '2026-09-02T00:01:00Z',
    retainedCoverage: {
      earliestEventAt: '2026-08-01T00:00:00Z',
      latestEventAt: '2026-09-02T00:00:00Z',
      basis: 'retained_search_rows',
      complete: false,
    },
    searches: { total: 3, queued: 1, running: 0, completed: 1, failed: 1 },
    personTasks: {
      total: 3,
      pending: 1,
      completed: 1,
      failed: 1,
      completedWithResults: 1,
      completedWithoutResults: 0,
    },
    resultCount: 2,
  };
  assert.deepEqual(ForensicsSiteSummaryReplySchema.parse(reply), reply);
});

test('forensics site summary rejects invalid scope, time window, totals, and extra response data', () => {
  const request = {
    tenantId: 'tenant-a',
    siteRef: 'site-a',
    cameraRefs: ['camera-a'],
    from: '2026-09-01T00:00:00Z',
    to: '2026-09-02T00:00:00Z',
    internalToken: 'unit-test-token',
  };
  assert.throws(() =>
    parseApiGatewayCommandPayload(siteSummaryCommand, { ...request, extra: true }),
  );
  assert.throws(() =>
    parseApiGatewayCommandPayload(siteSummaryCommand, {
      ...request,
      cameraRefs: ['camera-a', 'camera-a'],
    }),
  );
  assert.throws(() =>
    parseApiGatewayCommandPayload(siteSummaryCommand, {
      ...request,
      from: '2026-09-02T00:00:00Z',
      to: '2026-09-01T00:00:00Z',
    }),
  );
  assert.throws(() =>
    parseApiGatewayCommandPayload(siteSummaryCommand, {
      ...request,
      to: '2027-09-03T00:00:00Z',
    }),
  );

  assert.throws(() =>
    ForensicsSiteSummaryReplySchema.parse({
      tenantId: 'tenant-a',
      siteRef: 'site-a',
      cameraRefs: [],
      interval: { from: request.from, to: request.to },
      capturedAt: '2026-09-02T00:01:00Z',
      retainedCoverage: {
        earliestEventAt: null,
        latestEventAt: null,
        basis: 'retained_search_rows',
        complete: false,
      },
      searches: { total: 1, queued: 1, running: 0, completed: 0, failed: 0 },
      personTasks: {
        total: 0,
        pending: 0,
        completed: 0,
        failed: 0,
        completedWithResults: 0,
        completedWithoutResults: 0,
      },
      resultCount: 0,
      evidenceUrl: 'https://example.invalid/evidence',
    }),
  );
});
