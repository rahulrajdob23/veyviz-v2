import { authenticatedScope } from './authenticated-scope';

const session = { tenant: 'tenant-a', subject: 'user-a', sessionHandle: 'login-a' };

it('requires complete authenticated authority', () => {
  for (const status of ['loading', 'unauthenticated']) {
    expect(authenticatedScope(session, status)).toBeNull();
  }
  for (const missing of ['tenant', 'subject', 'sessionHandle'] as const) {
    expect(authenticatedScope({ ...session, [missing]: '' }, 'authenticated')).toBeNull();
  }
  expect(authenticatedScope({ ...session, error: 'Expired' }, 'authenticated')).toBeNull();
});

it('separates tenants, actors and reauthentication without depending on token refresh', () => {
  const initial = authenticatedScope(session, 'authenticated');
  expect(initial).not.toBeNull();
  for (const field of ['tenant', 'subject', 'sessionHandle'] as const) {
    expect(authenticatedScope({ ...session, [field]: 'another' }, 'authenticated')).not.toBe(initial);
  }
  expect(authenticatedScope({ ...session }, 'authenticated')).toBe(initial);
  expect(authenticatedScope({ tenant: 'a,b', subject: 'c', sessionHandle: 'd' }, 'authenticated'))
    .not.toBe(authenticatedScope({ tenant: 'a', subject: 'b,c', sessionHandle: 'd' }, 'authenticated'));
});
