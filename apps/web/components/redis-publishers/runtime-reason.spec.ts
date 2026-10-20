import { runtimeReasonMessage } from './runtime-reason';

it('explains the actual reason and next action in both languages', () => {
  expect(runtimeReasonMessage('publisher_expired')).toMatch(/expired.*renew/);
  expect(runtimeReasonMessage('redis_acl_apply_failed')).toMatch(/could not be applied.*administrator/);
  expect(runtimeReasonMessage('redis_gateway_not_reachable', 'ar')).toMatch(/المسؤول/);
});

it('keeps unfamiliar service codes out of primary text', () => {
  const code = 'tenant_secret_internal_failure';
  expect(runtimeReasonMessage(code)).not.toContain(code);
  expect(runtimeReasonMessage(code)).toMatch(/contact support/);
  expect(runtimeReasonMessage(code, 'ar')).toMatch(/الدعم/);
});
