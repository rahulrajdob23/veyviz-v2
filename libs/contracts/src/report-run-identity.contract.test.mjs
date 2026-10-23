import test from 'node:test';
import assert from 'node:assert/strict';
import { parseApiGatewayCommandPayload } from '../dist/api-gateway-commands.js';

test('preview identity survives internal parsing and invalid keys are rejected', () => {
  for (const command of ['reports.template_data', 'reports.template_html']) {
    const input = { tenantId: 'tenant-a', internalToken: 'fixture-token', windowMs: 60_000,
      site: 'site-a', locale: 'en', idempotencyKey: 'preview-report-123' };
    assert.equal(parseApiGatewayCommandPayload(command, input).idempotencyKey, input.idempotencyKey);
    for (const key of ['short', 'a'.repeat(201)]) {
      assert.throws(() => parseApiGatewayCommandPayload(command, { ...input, idempotencyKey: key }));
    }
  }
});

test('chosen timezone survives paired preview and generation; invalid timezone never becomes a default', () => {
 for (const command of ['reports.template_data', 'reports.template_html', 'reports.run']) {
  const input = {tenantId:'tenant-a',internalToken:'fixture-token',timezone:' America/New_York '};
  assert.equal(parseApiGatewayCommandPayload(command,input).timezone,'America/New_York');
  for (const timezone of ['Invalid/Nowhere',['UTC'],'']) assert.throws(()=>parseApiGatewayCommandPayload(command,{...input,timezone}));
 }
});
