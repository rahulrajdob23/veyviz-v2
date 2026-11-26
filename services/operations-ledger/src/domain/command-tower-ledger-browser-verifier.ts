import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';

export interface CommandTowerLedgerBrowserConfig {
  tenantId: string;
  issuer: string;
  jwksUrl: string;
  audience: string;
  clientId: string;
}

const realmName = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const maxTokenLength = 16 * 1024;
const veyvizRealmBase = 'https://staging.veyviz.com/keycloak/realms/';
const maxCachedRealms = 64;

function exactText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value === value.trim();
}

function isServiceAccount(value: unknown) {
  return typeof value === 'string' && value.trim().toLowerCase().startsWith('service-account-');
}

export function createVeyvizCommandTowerLedgerBrowserVerifier(
  audience: string,
  clientId: string,
  createVerifier = (config: CommandTowerLedgerBrowserConfig) => new CommandTowerLedgerBrowserVerifier(config),
) {
  const cache = new Map<string, CommandTowerLedgerBrowserVerifier>();
  return async (tenantId: string, rawAccessToken: string) => {
    if (!exactText(tenantId) || !realmName.test(tenantId)) return null;
    let verifier = cache.get(tenantId);
    if (!verifier) {
      const issuer = veyvizRealmBase + tenantId;
      verifier = createVerifier({ tenantId, issuer, jwksUrl: issuer + '/protocol/openid-connect/certs', audience, clientId });
      if (cache.size >= maxCachedRealms) {
        const oldest = cache.keys().next();
        if (!oldest.done) cache.delete(oldest.value);
      }
      cache.set(tenantId, verifier);
    }
    return verifier.verify(tenantId, rawAccessToken);
  };
}

export class CommandTowerLedgerBrowserVerifier {
  private readonly target: Readonly<CommandTowerLedgerBrowserConfig>;
  private readonly keys: JWTVerifyGetKey | undefined;

  constructor(target: CommandTowerLedgerBrowserConfig, keys?: JWTVerifyGetKey) {
    this.target = { ...target };
    try {
      const issuer = new URL(target.issuer);
      if (issuer.protocol === 'https:' && target.issuer === issuer.origin + issuer.pathname &&
          realmName.test(target.tenantId) && issuer.pathname.endsWith(`/realms/${target.tenantId}`) &&
          target.jwksUrl === `${target.issuer}/protocol/openid-connect/certs` &&
          exactText(target.audience) && exactText(target.clientId)) {
        this.keys = keys ?? createRemoteJWKSet(new URL(target.jwksUrl), { timeoutDuration: 2000 });
      }
    } catch {
      // Missing or invalid trust configuration leaves this verifier closed.
    }
  }

  async verify(tenantId: string, rawAccessToken: string) {
    if (!this.keys || tenantId !== this.target.tenantId ||
        !exactText(rawAccessToken) || rawAccessToken.length > maxTokenLength) return null;

    try {
      const { payload, protectedHeader } = await jwtVerify(rawAccessToken, this.keys, {
        algorithms: ['RS256'],
        issuer: this.target.issuer,
        audience: this.target.audience,
        requiredClaims: ['sub', 'iat', 'exp', 'sid', 'typ', 'azp'],
      });
      const { iat, exp } = payload;
      if (!exactText(protectedHeader.kid) || payload.typ !== 'Bearer' || payload.azp !== this.target.clientId ||
          !exactText(payload.sub) || !exactText(payload.sid) ||
          isServiceAccount(payload.sub) || isServiceAccount(payload.preferred_username) ||
          (payload.tenant_id !== undefined && payload.tenant_id !== tenantId) ||
          typeof iat !== 'number' || typeof exp !== 'number' || !Number.isSafeInteger(iat) ||
          iat <= 0 || iat > Math.floor(Date.now() / 1000) || exp <= iat ||
          !Number.isSafeInteger(exp) || !Number.isSafeInteger(exp * 1000)) return null;

      return { tenantId, subject: payload.sub, session: { kind: 'sid' as const, id: payload.sid }, expiresAt: exp * 1000 };
    } catch {
      return null;
    }
  }
}
