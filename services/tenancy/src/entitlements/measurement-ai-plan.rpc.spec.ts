import assert from 'node:assert/strict';
import test from 'node:test';
import { BadRequestException, ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { MeasurementAIPlanRpc } from './measurement-ai-plan.rpc';
import type { MeasurementAIPlanService } from './measurement-ai-plan.service';
import type { MeasurementPlanIntentService } from './measurement-plan-intent.service';

const tenantId = 'ai-plan-rpc-fixture';
const token = 'synthetic-cloud-unit-token';
const eligible = { version: 1, tenantId, planId: 'ai-test-plan', planRevision: 7, entitlementRevision: 9,
  status: 'eligible', reason: 'plan_includes_ai' };
function fixture(response: unknown = eligible) {
  const requests: unknown[] = [];
  const owner = { readCurrent: async (request: unknown) => {
    requests.push(request);
    if (response instanceof Error) throw response;
    return structuredClone(response);
  } } as unknown as MeasurementAIPlanService;
  return { requests, rpc: new MeasurementAIPlanRpc(owner) };
}
async function authenticated(run: () => Promise<void>) {
  const previous = process.env.INTERNAL_SERVICE_TOKEN;
  const previousFile = process.env.INTERNAL_SERVICE_TOKEN_FILE;
  process.env.INTERNAL_SERVICE_TOKEN = token;
  delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
  try { await run(); }
  finally {
    if (previous === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
    else process.env.INTERNAL_SERVICE_TOKEN = previous;
    if (previousFile === undefined) delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    else process.env.INTERNAL_SERVICE_TOKEN_FILE = previousFile;
  }
}

test('current intent read authenticates, rejects extra authority, and sanitizes owner failures', async () => {
  await authenticated(async () => {
    const calls: unknown[] = [];
    const install = { version: 1, authorityEventId: 'intent-a', expectedGeneration: 0, payloadHash: 'a'.repeat(64),
      fence: { tenantId, planGeneration: 1, state: 'enabled', sourceOperationId: 'operation-a', actorId: 'operator-a', decision: eligible } };
    let reply: unknown = { data: install };
    const owner = { readIntent: async (request: unknown) => {
      calls.push(request); if (reply instanceof Error) throw reply; return reply;
    } } as unknown as MeasurementPlanIntentService;
    const rpc = new MeasurementAIPlanRpc({} as MeasurementAIPlanService, owner);
    await assert.rejects(rpc.readIntent({ tenantId, authorityEventId: 'intent-a' }), ForbiddenException);
    await assert.rejects(rpc.readIntent({ tenantId, authorityEventId: 'intent-a', eligible: true, internalToken: token }), BadRequestException);
    assert.equal(calls.length, 0);
    assert.deepEqual(await rpc.readIntent({ tenantId, authorityEventId: 'intent-a', internalToken: token }), { data: install });
    assert.deepEqual(calls.pop(), { tenantId, authorityEventId: 'intent-a' });
    reply = new Error('private persistence detail');
    await assert.rejects(rpc.readIntent({ tenantId, authorityEventId: 'intent-a', internalToken: token }),
      (error: unknown) => error instanceof ServiceUnavailableException && !error.message.includes('private persistence'));
    reply = { data: { ...install, authorityEventId: 'different' } };
    await assert.rejects(rpc.readIntent({ tenantId, authorityEventId: 'intent-a', internalToken: token }), ServiceUnavailableException);
  });
});

test('private current-plan read authenticates then forwards only the strict owner pointer', async () => {
  await authenticated(async () => {
    const f = fixture();
    assert.deepEqual(await f.rpc.readCurrent({ tenantId, internalToken: token }), eligible);
    assert.deepEqual(f.requests, [{ tenantId }]);
  });
});

test('missing or wrong internal credentials refuse even malformed requests before any owner query', async () => {
  await authenticated(async () => {
    const f = fixture();
    for (const input of [undefined, null, [], {}, { tenantId }, { tenantId, internalToken: '' },
      { tenantId, internalToken: 1 }, { tenantId, internalToken: 'wrong' },
      { tenantId: ' platform ', internalToken: 'wrong', planId: 'forged' }]) {
      await assert.rejects(f.rpc.readCurrent(input), ForbiddenException);
    }
    assert.equal(f.requests.length, 0);
  });
});

test('absent configured internal credentials fail closed before the owner query', async () => {
  await authenticated(async () => {
    delete process.env.INTERNAL_SERVICE_TOKEN;
    const f = fixture();
    await assert.rejects(f.rpc.readCurrent({ tenantId, internalToken: token }), /INTERNAL_SERVICE_TOKEN is required/);
    assert.equal(f.requests.length, 0);
  });
});

test('each read rechecks current internal credentials rather than retaining a prior authenticated result', async () => {
  await authenticated(async () => {
    const f = fixture();
    await f.rpc.readCurrent({ tenantId, internalToken: token });
    process.env.INTERNAL_SERVICE_TOKEN = 'rotated-synthetic-token';
    await assert.rejects(f.rpc.readCurrent({ tenantId, internalToken: token }), ForbiddenException);
    await f.rpc.readCurrent({ tenantId, internalToken: 'rotated-synthetic-token' });
    assert.equal(f.requests.length, 2);
  });
});

test('private customer read preserves the existing platform-scope refusal', async () => {
  await authenticated(async () => {
    const f = fixture();
    for (const named of ['platform', ' platform ', 'PLATFORM']) {
      await assert.rejects(f.rpc.readCurrent({ tenantId: named, internalToken: token }), ForbiddenException);
    }
    assert.equal(f.requests.length, 0);
  });
});

test('authenticated caller cannot select a plan, entitlement, lifecycle, grant or supplied proof', async () => {
  await authenticated(async () => {
    const f = fixture();
    const forbidden = { planId: 'forged-plan', planRevision: 99, entitlementRevision: 99, aiIncluded: true,
      status: 'eligible', proof: eligible, measurementEntitled: true, lifecycleState: 'ACTIVE',
      workGeneration: 99, grantId: 'forged', version: 2 };
    for (const [key, value] of Object.entries(forbidden)) {
      await assert.rejects(f.rpc.readCurrent({ tenantId, internalToken: token, [key]: value }), BadRequestException);
    }
    for (const named of ['', tenantId.toUpperCase(), tenantId + ' ', 'x'.repeat(64)]) {
      await assert.rejects(f.rpc.readCurrent({ tenantId: named, internalToken: token }), BadRequestException);
    }
    assert.equal(f.requests.length, 0);
  });
});

test('valid excluded and unavailable proofs are returned without promoting either to eligible', async () => {
  await authenticated(async () => {
    for (const proof of [
      { ...eligible, status: 'ineligible', reason: 'plan_excludes_ai' },
      { ...eligible, status: 'unavailable', reason: 'tenant_not_active' },
      { version: 1, tenantId, planId: null, planRevision: null, entitlementRevision: null,
        status: 'unavailable', reason: 'owner_unavailable' },
    ]) {
      const f = fixture(proof);
      assert.deepEqual(await f.rpc.readCurrent({ tenantId, internalToken: token }), proof);
      assert.equal(f.requests.length, 1);
    }
  });
});

test('strict response validation refuses wrong tenant, unknown fields, invalid revisions and invented authority', async () => {
  await authenticated(async () => {
    for (const proof of [null, { data: eligible }, { ...eligible, tenantId: 'foreign-tenant' },
      { ...eligible, version: 2 }, { ...eligible, planRevision: 0 }, { ...eligible, entitlementRevision: 0 },
      { ...eligible, entitlementRevision: Number.MAX_SAFE_INTEGER + 1 }, { ...eligible, planId: null },
      { ...eligible, reason: 'tenant_not_active' }, { ...eligible, expiresAt: '2099-01-01T00:00:00Z' },
      { ...eligible, workGeneration: 1 }, { ...eligible, internalToken: 'must-not-escape' },
      { ...eligible, status: 'unavailable', reason: 'private-driver-error' }]) {
      const f = fixture(proof);
      await assert.rejects(f.rpc.readCurrent({ tenantId, internalToken: token }), (error: unknown) => {
        assert.ok(error instanceof ServiceUnavailableException);
        assert.equal(error.message, 'Current AI plan proof is unavailable');
        return true;
      });
      assert.equal(f.requests.length, 1);
    }
  });
});

test('unexpected owner errors do not disclose private connection data or turn into eligibility', async () => {
  await authenticated(async () => {
    const f = fixture(new Error('private owner connection and catalogue detail'));
    await assert.rejects(f.rpc.readCurrent({ tenantId, internalToken: token }), (error: unknown) => {
      assert.ok(error instanceof ServiceUnavailableException);
      assert.equal(error.message, 'Current AI plan proof is unavailable');
      assert.equal(JSON.stringify(error.getResponse()).includes('private'), false);
      return true;
    });
    assert.equal(f.requests.length, 1);
  });
});
