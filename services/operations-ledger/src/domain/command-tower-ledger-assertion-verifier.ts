import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import {
  COMMAND_TOWER_READ_AUDIENCE_V3, COMMAND_TOWER_READ_MAX_TTL_SECONDS_V3,
  type CommandTowerReadAssertionVerifierV3,
} from '@veyviz/contracts/dist/ticket-command-tower-read-authority-v3';

const realmName = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export function configuredCommandTowerLedgerRealm(env: NodeJS.ProcessEnv) {
  const tenant = env.VEYVIZ_COMMAND_TOWER_LEDGER_TENANT;
  if (env.VEYVIZ_COMMAND_TOWER_LEDGER_ENABLED !== 'true' || !tenant || !realmName.test(tenant)) return null;
  const issuer = 'https://staging.veyviz.com/keycloak/realms/' + tenant;
  return { tenant, issuer, jwksUrl: issuer + '/protocol/openid-connect/certs' };
}

type Realm = NonNullable<ReturnType<typeof configuredCommandTowerLedgerRealm>>;

export class CommandTowerLedgerAssertionVerifier implements CommandTowerReadAssertionVerifierV3 {
  constructor(
    private readonly target: Realm,
    private readonly keys: JWTVerifyGetKey = createRemoteJWKSet(new URL(target.jwksUrl), { timeoutDuration: 2000 }),
  ) {}

  async verifyAssertion(input: Parameters<CommandTowerReadAssertionVerifierV3['verifyAssertion']>[0]) {
    if (input.issuer !== this.target.issuer || input.jwksUrl !== this.target.jwksUrl ||
        input.audience !== COMMAND_TOWER_READ_AUDIENCE_V3 || input.expectedTokenUse !== 'access' ||
        input.allowedAlgorithms.length !== 1 || input.allowedAlgorithms[0] !== 'RS256' ||
        !input.token || input.token.length > 4096) return { ok: false as const };

    try {
      const { payload, protectedHeader } = await jwtVerify(input.token, this.keys, {
        algorithms: ['RS256'],
        issuer: this.target.issuer,
        audience: COMMAND_TOWER_READ_AUDIENCE_V3,
        requiredClaims: ['iss', 'aud', 'sub', 'iat', 'exp'],
        maxTokenAge: COMMAND_TOWER_READ_MAX_TTL_SECONDS_V3,
      });
      if (!protectedHeader.kid || payload.aud !== COMMAND_TOWER_READ_AUDIENCE_V3 || payload.typ !== 'Bearer') {
        return { ok: false as const };
      }
      return { ok: true as const, payload };
    } catch {
      return { ok: false as const };
    }
  }
}