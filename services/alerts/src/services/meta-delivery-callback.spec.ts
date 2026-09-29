import { createHmac } from 'node:crypto';
import {
  verifyMetaChallenge,
  verifyMetaStatuses,
} from './meta-delivery-callback';

const env = {
  META_WEBHOOK_ENABLED: 'true',
  META_APP_SECRET: 'test-app-secret',
  META_WEBHOOK_VERIFY_TOKEN: 'test-verify-token',
  META_PHONE_NUMBER_ID: '12345',
};
const now = Date.parse('2026-09-29T10:00:00Z');
function envelope(overrides: Record<string, unknown> = {}, phone = '12345') {
  const body = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: phone },
              statuses: [
                {
                  id: 'wamid-1',
                  recipient_id: '919876543210',
                  status: 'delivered',
                  timestamp: String(now / 1000),
                  ...overrides,
                },
              ],
            },
          },
        ],
      },
    ],
  });
  return {
    rawBodyBase64: Buffer.from(body).toString('base64'),
    signature: `sha256=${createHmac('sha256', env.META_APP_SECRET).update(body).digest('hex')}`,
  };
}

it('verifies challenge tokens and exact signed bytes before parsing statuses', () => {
  expect(
    verifyMetaChallenge(
      { mode: 'subscribe', token: 'test-verify-token', challenge: '987' },
      env,
    ),
  ).toEqual({ challenge: '987' });
  expect(() =>
    verifyMetaChallenge(
      { mode: 'subscribe', token: 'wrong', challenge: '987' },
      env,
    ),
  ).toThrow('verification failed');
  expect(verifyMetaStatuses(envelope(), env, now)).toEqual([
    {
      providerMessageId: 'wamid-1',
      recipientId: '919876543210',
      state: 'delivered',
      occurredAt: new Date(now),
      errorCode: undefined,
    },
  ]);
  const signed = envelope();
  expect(() =>
    verifyMetaStatuses(
      {
        ...signed,
        rawBodyBase64: Buffer.from(
          ' ' + Buffer.from(signed.rawBodyBase64, 'base64').toString(),
        ).toString('base64'),
      },
      env,
      now,
    ),
  ).toThrow('signature');
  expect(() =>
    verifyMetaStatuses({ ...signed, signature: ['duplicate'] }, env, now),
  ).toThrow('signature');
});

it('enforces phone scope, bounded bodies and valid timestamps while accepting delayed provider receipts', () => {
  expect(() =>
    verifyMetaStatuses(envelope({}, 'other-phone'), env, now),
  ).toThrow('phone scope');
  expect(() =>
    verifyMetaStatuses(
      envelope({ timestamp: String(now / 1000 + 301) }),
      env,
      now,
    ),
  ).toThrow('timestamp');
  expect(
    verifyMetaStatuses(
      envelope({
        timestamp: String(now / 1000 - 86400),
        status: 'failed',
        errors: [{ code: 131026 }],
      }),
      env,
      now,
    )[0],
  ).toMatchObject({ state: 'failed', errorCode: 131026 });
  expect(
    verifyMetaStatuses(envelope({ status: 'sent' }), env, now)[0].state,
  ).toBe('accepted');
  expect(() =>
    verifyMetaStatuses(
      { ...envelope(), rawBodyBase64: 'a'.repeat(90001) },
      env,
      now,
    ),
  ).toThrow('body');
  expect(() =>
    verifyMetaStatuses(
      envelope(),
      { ...env, META_WEBHOOK_ENABLED: 'false' },
      now,
    ),
  ).toThrow('disabled');
});
