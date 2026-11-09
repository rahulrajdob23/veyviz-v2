// Unit boundary only: this does not claim a Mongo transaction or an Alerts-owner fence.
// The real owner, transaction and cross-owner races are covered by the dedicated Mongo suite.
export function cameraScopeUnitBoundary() {
  const session = { inTransaction: () => true };
  const commands = {
    canonical: jest.fn(async (_session: typeof session, tenantId: string, registryId: string) => ({ tenantId, registryId, canonicalScope: null, enabled: false })),
    reserve: jest.fn(async (input: Record<string, unknown>, cohort: (current: typeof session) => Promise<unknown>) => { await cohort(session); return { ...input, commandId: 'fixture-command' }; }),
    block: jest.fn(async () => undefined),
    apply: jest.fn(async (_block: unknown, authorize: () => Promise<boolean>, cohort: (current: typeof session) => Promise<unknown>, mutation: (current: typeof session) => Promise<unknown>) => {
      if (!await authorize()) throw new Error('fixture_authorization_denied');
      await cohort(session);
      await mutation(session);
    }),
    cancel: jest.fn(async () => undefined),
    deliver: jest.fn(async () => undefined),
  };
  return { session, commands, remote: {} };
}
export const fixtureAuthority = { principalType: 'user' as const, actorId: 'fixture-actor', authorize: async () => true };
