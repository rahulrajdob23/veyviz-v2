import { deviceReasonMessage } from './device-reason';

it('shows a correction for known connector failures and a safe fallback for new reasons', () => {
  expect(deviceReasonMessage('unknown_device')).toMatch(/enrollment/);
  expect(deviceReasonMessage('ambiguous_device_id', 'ar')).toMatch(/المسؤول/);
  expect(deviceReasonMessage('internal_new_failure')).not.toContain('internal_new_failure');
  expect(deviceReasonMessage(undefined, 'ar')).toMatch(/تعيينات الكاميرا/);
});
