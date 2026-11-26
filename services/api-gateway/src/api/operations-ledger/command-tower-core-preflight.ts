import { isDeepStrictEqual } from 'node:util';
import type { Request } from 'express';
import { commandTowerReadResourceDigestV3 } from '@veyviz/contracts/dist/ticket-command-tower-read-authority-v3';
import {
  parseCommandTowerCoreReadResource, requestCommandTowerPrivateAssertion, type CommandTowerPrivateIssuerDependencies,
} from './command-tower-private-issuer';
import {
  prepareCommandTowerReadV3, type CommandTowerReadPreflightDependencies,
} from './command-tower-read-preflight';

type GuardedCoreRequest = Parameters<typeof requestCommandTowerPrivateAssertion>[0] & Pick<Request, 'ip'>;
type ProofAuthority = NonNullable<CommandTowerReadPreflightDependencies['issuer']>;

export type CommandTowerCorePreflightDependencies = Omit<CommandTowerReadPreflightDependencies, 'issuer'> & {
  authority?: Pick<ProofAuthority, 'trustedRealm' | 'verifier'>;
  sender?: Omit<CommandTowerPrivateIssuerDependencies, 'enabled' | 'tenantIssuer'>;
};

/** Composes the existing scoped read checks with the private sender, on the same guarded Core request. */
export async function prepareCommandTowerCoreReadV3(
  request: GuardedCoreRequest,
  resource: unknown,
  dependencies: CommandTowerCorePreflightDependencies,
) {
  const { enabled, authority, sender, permissions, revocations, topology } = dependencies;
  if (enabled !== true || !authority || !sender?.privateIssuerOrigin || !sender.proofSource || !request.user?.sid) {
    return null;
  }

  let browserAuthorization = request.headers.authorization;
  try {
    const selected = parseCommandTowerCoreReadResource(resource);
    if (!selected) return null;
    const guardedUser = request.user;
    // The sender compares this snapshot with claims from its own JWT JSON parser.
    const raw = JSON.parse(JSON.stringify(guardedUser.raw)) as typeof guardedUser.raw;
    if (!isDeepStrictEqual(raw, guardedUser.raw)) return null;
    const user = { ...guardedUser, raw };
    const digest = commandTowerReadResourceDigestV3({ tenantId: user.tenantId, resource: selected });
    return await prepareCommandTowerReadV3({
      tenantId: user.tenantId, user, resource: selected, sourceIp: request.ip,
    }, {
      get enabled() { return dependencies.enabled; },
      permissions, revocations, topology,
      issuer: {
        trustedRealm: tenantId => authority.trustedRealm(tenantId),
        verifier: authority.verifier,
        async exchangeForBrowserSession(expected) {
          const authorization = browserAuthorization;
          browserAuthorization = undefined;
          if (dependencies.enabled !== true || !authorization || expected.tenantId !== user.tenantId || expected.subject !== user.sub
              || expected.session.kind !== 'sid' || expected.session.id !== user.sid || expected.resourceDigest !== digest) {
            return null;
          }
          return requestCommandTowerPrivateAssertion({ headers: { authorization }, user }, selected, {
            ...sender, enabled: true, tenantIssuer: expected.issuer,
          });
        },
      },
    });
  } catch {
    return null;
  } finally {
    browserAuthorization = undefined;
  }
}
