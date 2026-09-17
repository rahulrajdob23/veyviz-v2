import assert from 'node:assert/strict';
import test from 'node:test';
import { LegalCommandController } from './legal-command.controller';

function createController() {
  process.env.INTERNAL_SERVICE_TOKEN = 'expected-token';
  const calls: Array<{ method: string; input: unknown; locale?: string }> = [];
  const service = {
    getCurrentRequiredDocuments: async (locale?: string) => {
      calls.push({ method: 'getCurrentRequiredDocuments', input: undefined, locale });
      return { data: [{ documentType: 'terms_and_conditions' }] };
    },
    getUserAcceptanceStatus: async (input: unknown, locale?: string) => {
      calls.push({ method: 'getUserAcceptanceStatus', input, locale });
      return { productAccessAllowed: true };
    },
    acceptRequiredDocuments: async (input: unknown, locale?: string) => {
      calls.push({ method: 'acceptRequiredDocuments', input, locale });
      return { productAccessAllowed: true };
    },
    listAcceptanceAudit: async (input: unknown) => {
      calls.push({ method: 'listAcceptanceAudit', input });
      return { data: [] };
    },
    purgeTenant: async (tenantId: string) => {
      calls.push({ method: 'purgeTenant', input: tenantId });
      return { ok: true, deleted: { legalDocuments: 0, legalAcceptances: 3 } };
    },
  };
  return {
    controller: new LegalCommandController(
      service as unknown as ConstructorParameters<typeof LegalCommandController>[0],
    ),
    calls,
  };
}

test('legal command controller handles current document lookup through legal-service', async () => {
  const { controller, calls } = createController();

  const result = await controller.legalDocumentsCurrent({
    internalToken: 'expected-token',
    locale: 'en',
  });

  assert.deepEqual(result, { data: [{ documentType: 'terms_and_conditions' }] });
  assert.deepEqual(calls, [
    { method: 'getCurrentRequiredDocuments', input: undefined, locale: 'en' },
  ]);
});

test('legal command controller preserves acceptance status payload semantics', async () => {
  const { controller, calls } = createController();

  await controller.legalAcceptanceStatus({
    internalToken: 'expected-token',
    tenantId: 'tenant-a',
    principalType: 'user',
    principalId: 'user-a',
    email: 'user@example.test',
    locale: 'en',
    requestId: 'request-1',
  });

  assert.deepEqual(calls, [
    {
      method: 'getUserAcceptanceStatus',
      locale: 'en',
      input: {
        tenantId: 'tenant-a',
        principalType: 'user',
        principalId: 'user-a',
        email: 'user@example.test',
      },
    },
  ]);
});

test('legal command controller preserves acceptance audit query semantics', async () => {
  const { controller, calls } = createController();

  await controller.legalAcceptanceAuditList({
    internalToken: 'expected-token',
    tenantId: 'tenant-a',
    query: {
      principalId: 'user-a',
      documentType: 'privacy_policy',
      documentVersion: '2026-05-03',
      limit: 25,
    },
  });

  assert.deepEqual(calls, [
    {
      method: 'listAcceptanceAudit',
      input: {
        tenantId: 'tenant-a',
        principalId: 'user-a',
        documentType: 'privacy_policy',
        documentVersion: '2026-05-03',
        limit: 25,
      },
    },
  ]);
});

test('legal command controller delegates legal.tenant.purge to the service, keyed on the slug', async () => {
  const { controller, calls } = createController();

  const result = await controller.legalTenantPurge({
    internalToken: 'expected-token',
    tenantId: 'tenant-a',
  });

  assert.deepEqual(result, { ok: true, deleted: { legalDocuments: 0, legalAcceptances: 3 } });
  assert.deepEqual(calls, [{ method: 'purgeTenant', input: 'tenant-a' }]);
});

test('legal command controller refuses legal.tenant.purge without a valid internal token', async () => {
  const { controller, calls } = createController();

  await assert.rejects(() =>
    controller.legalTenantPurge({ internalToken: 'wrong-token', tenantId: 'tenant-a' }),
  );
  assert.deepEqual(calls, []);
});
