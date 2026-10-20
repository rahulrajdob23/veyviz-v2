import { deviceReasonMessage } from './device-reason';

it('shows a correction for known connector failures and a safe fallback for new reasons', () => {
  expect(deviceReasonMessage('unknown_device')).toMatch(/enrollment/);
  expect(deviceReasonMessage('ambiguous_device_id', 'en')).toMatch(/administrator/);
  expect(deviceReasonMessage('internal_new_failure')).not.toContain('internal_new_failure');
  expect(deviceReasonMessage(undefined, 'en')).toMatch(/camera/i);
});
