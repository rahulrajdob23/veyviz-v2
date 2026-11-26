import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { decodeJwt } from 'jose';
import { z } from 'zod';
import { ref } from '@veyviz/contracts/dist/response-policy-v1';
import { ruleEpisodeHash } from '@veyviz/contracts/dist/rule-episode-v1';
import {
  COMMAND_TOWER_READ_AUDIENCE_V3, COMMAND_TOWER_READ_PURPOSE_V3, CommandTowerCoreReadRequestV3Schema,
  CommandTowerReadAuthorityRequestV3Schema,
  CommandTowerReadResourceV3Schema, bindVerifiedCommandTowerReadClaimsV3, commandTowerReadResourceDigestV3,
  type CommandTowerReadAssertionVerifierV3, type CommandTowerReadAuthorityRequestV3,
} from '@veyviz/contracts/dist/ticket-command-tower-read-authority-v3';
import type { RequestUser } from '../../auth/types';
import type { PermissionsResolverService } from '../../auth/permissions-resolver.service';
import type { RevocationsResolverService } from '../../auth/revocations-resolver.service';
import { resolveTenantOperationsLedgerConfig } from '../../config/tenant-menu-config';
import { parseCommandTowerCoreReadResource } from './command-tower-private-issuer';

export const COMMAND_TOWER_LEDGER_CORE_READ_V3 = 'operations.ledger.command-tower.read.core.v3';
export const commandTowerLedgerCoreEnabled = () => process.env.VEYVIZ_COMMAND_TOWER_LEDGER_CORE_ENABLED === 'true';
const workloadTokenPath = '/run/command-tower-ledger-core/token';
const readPermission = 'operations.ledger.read';
const actorSchema = z.object({ tenantId: ref, subject: ref, issuer: z.string().max(512).url(), sid: ref.optional(), jti: ref.optional(),
  expiresAt: z.number().int().positive().safe() })
  .strict().refine(actor => actor.sid !== undefined || actor.jti !== undefined);
const cameraIdsSchema = z.array(ref).min(1).max(500).refine(ids => new Set(ids).size === ids.length);
const topologyScopeSchema = z.object({
  tenantId: ref,
  cameras: z.array(z.object({ registryId: ref, siteId: ref, siteActive: z.literal(true) }).strict()).min(1).max(500),
}).strict().refine(scope => new Set(scope.cameras.map(camera => camera.registryId)).size === scope.cameras.length);

type BrowserSession = { kind: 'sid' | 'jti'; id: string };
type ReadAuthorityIssuer = {
  trustedRealm(tenantId: string): { issuer: string; jwksUrl: string } | null;
  exchangeForBrowserSession(input: {
    tenantId: string; subject: string; session: BrowserSession; issuer: string; resourceDigest: string;
    audience: typeof COMMAND_TOWER_READ_AUDIENCE_V3; purpose: typeof COMMAND_TOWER_READ_PURPOSE_V3;
  }): Promise<string | null>;
  verifier: CommandTowerReadAssertionVerifierV3;
};

export type CommandTowerReadPreflightDependencies = {
  enabled?: boolean;
  issuer?: ReadAuthorityIssuer;
  permissions: Pick<PermissionsResolverService, 'resolveAllowedCameraIds'>;
  revocations: Pick<RevocationsResolverService, 'isRevoked'>;
  topology?: {
    readActiveCameraScope(input: { tenantId: string; allowedCameraIds: string[] }): Promise<unknown>;
  };
};

type ReadInput = {
  tenantId: string; user?: RequestUser; resource: unknown; sourceIp?: string;
};
type ScopedRead = Pick<CommandTowerReadAuthorityRequestV3, 'tenantId' | 'resource'>;

export type CommandTowerPreflightRefusal =
  | 'preflight-disabled' | 'actor-envelope' | 'browser-token' | 'issuer'
  | 'tenant-session' | 'camera-grant' | 'topology-scope' | 'workload-proof' | 'preflight-recheck';
type ReportRefusal = (reason: CommandTowerPreflightRefusal) => void;

async function prepareScopedRead<T, Trust>(
  input: ReadInput,
  dependencies: Omit<CommandTowerReadPreflightDependencies, 'issuer'>,
  verifyIssuer: (tenantId: string, issuer: string) => Trust | null,
  prepareWire: (read: ScopedRead, actor: {
    subject: string; session: BrowserSession; trust: Trust; nowSeconds: () => number;
  }) => Promise<{ request: T; expiresAt?: number } | null>,
  reportRefusal?: ReportRefusal,
) {
  const refuse = (reason: CommandTowerPreflightRefusal) => {
    reportRefusal?.(reason);
    return null;
  };
  const { topology, permissions, revocations } = dependencies;
  if (dependencies.enabled !== true || !topology) return refuse('preflight-disabled');
  const user = input.user;
  if (!user?.raw || user.principalType !== 'user' || user.authnMethod !== 'bearer' || user.tenantId !== input.tenantId ||
      user.raw.sub !== user.sub || user.raw.sid !== user.sid || user.raw.jti !== user.jti) return refuse('actor-envelope');
  const actor = actorSchema.safeParse({
    tenantId: input.tenantId, subject: user.sub, issuer: user.raw.iss, sid: user.sid, jti: user.jti, expiresAt: user.raw.exp,
  });
  const resource = CommandTowerReadResourceV3Schema.safeParse(input.resource);
  if (!actor.success || !resource.success) return refuse('actor-envelope');
  const { tenantId, subject, sid, jti } = actor.data;
  const session: BrowserSession | null = sid ? { kind: 'sid', id: sid } : jti ? { kind: 'jti', id: jti } : null;
  if (!session) return refuse('actor-envelope');
  const requested = resource.data.kind === 'ticket' ? resource.data.selection : resource.data.query;
  const registryId = resource.data.kind === 'ticket' ? resource.data.selection.registryId : undefined;
  const nowSeconds = () => Math.floor(Date.now() / 1000);
  const browserExpiresAt = actor.data.expiresAt;

  let stage: CommandTowerPreflightRefusal = 'issuer';
  async function currentScope() {
    stage = 'tenant-session';
    if (nowSeconds() >= browserExpiresAt || dependencies.enabled !== true ||
        !resolveTenantOperationsLedgerConfig(process.env, tenantId).topLevelEnabled ||
        await revocations.isRevoked(tenantId, sid, jti) !== false) return null;
    // Omit cache identity and token roles. Current IAM evaluates this exact permission for the verified subject.
    stage = 'camera-grant';
    const cameraIds = cameraIdsSchema.safeParse(await permissions.resolveAllowedCameraIds(
      tenantId, 'user', [subject], readPermission, input.sourceIp,
    ));
    if (!cameraIds.success || !topology) return null;
    const allowedCameraIds = [...cameraIds.data].sort();
    stage = 'topology-scope';
    const current = topologyScopeSchema.safeParse(await topology.readActiveCameraScope({ tenantId, allowedCameraIds }));
    if (!current.success || current.data.tenantId !== tenantId ||
        current.data.cameras.some(camera => !allowedCameraIds.includes(camera.registryId)) ||
        (requested.siteId && !current.data.cameras.some(camera =>
          camera.siteId === requested.siteId && (registryId === undefined || registryId === camera.registryId)))) return null;
    return {
      digest: ruleEpisodeHash([allowedCameraIds, current.data.cameras.map(camera =>
        JSON.stringify([camera.registryId, camera.siteId])).sort()]),
      siteCameraIds: current.data.cameras.filter(camera => camera.siteId === requested.siteId).map(camera => camera.registryId),
    };
  }

  try {
    const trust = verifyIssuer(tenantId, actor.data.issuer);
    if (!trust) return refuse('issuer');
    const firstScope = await currentScope();
    if (!firstScope) return refuse(stage);
    const scopeDigest = firstScope.digest;
    stage = 'workload-proof';
    const prepared = await prepareWire({ tenantId, resource: resource.data }, { subject, session, trust, nowSeconds });
    if (!prepared) return refuse('workload-proof');
    const expiresAt = Math.min(prepared.expiresAt ?? browserExpiresAt, browserExpiresAt);
    async function recheckBeforeReadout() {
      if (nowSeconds() >= expiresAt) return false;
      try {
        const scope = await currentScope();
        return scope?.digest === scopeDigest && nowSeconds() < expiresAt;
      } catch {
        return false;
      }
    }
    if (!await recheckBeforeReadout()) return refuse('preflight-recheck');
    return { request: prepared.request, recheckBeforeReadout, siteCameraIds: firstScope.siteCameraIds };
  } catch {
    return refuse(stage);
  }
}

export async function prepareCommandTowerReadV3(input: ReadInput, dependencies: CommandTowerReadPreflightDependencies) {
  const { issuer } = dependencies;
  if (!issuer) return null;
  return prepareScopedRead(input, dependencies, (tenantId, actorIssuer) => {
    const realm = issuer.trustedRealm(tenantId);
    return realm?.issuer === actorIssuer && realm.jwksUrl.startsWith('https://') ? realm : null;
  }, async (requestResource, actor) => {
    const { tenantId } = requestResource;
    const { trust: realm, subject, session, nowSeconds } = actor;
    const assertion = await issuer.exchangeForBrowserSession({
      tenantId, subject, session, issuer: realm.issuer, resourceDigest: commandTowerReadResourceDigestV3(requestResource),
      audience: COMMAND_TOWER_READ_AUDIENCE_V3, purpose: COMMAND_TOWER_READ_PURPOSE_V3,
    });
    const wire = CommandTowerReadAuthorityRequestV3Schema.safeParse({ version: 3, ...requestResource, assertion });
    if (!wire.success) return null;
    const verified = await issuer.verifier.verifyAssertion({
      token: wire.data.assertion, issuer: realm.issuer, jwksUrl: realm.jwksUrl,
      audience: COMMAND_TOWER_READ_AUDIENCE_V3, allowedAlgorithms: ['RS256'], expectedTokenUse: 'access',
    });
    if (!verified.ok || !verified.payload || typeof verified.payload !== 'object' || Array.isArray(verified.payload)) return null;
    const { iss, aud, purpose, principalType, sub, tenantId: claimTenantId, session: claimedSession,
      resourceDigest, iat, exp } = verified.payload as Record<string, unknown>;
    const claims = bindVerifiedCommandTowerReadClaimsV3({
      iss, aud, purpose, principalType, sub, tenantId: claimTenantId, session: claimedSession, resourceDigest, iat, exp,
    }, wire.data, { issuer: realm.issuer, tenantId, subject, session, nowSeconds: nowSeconds() });
    return claims ? { request: wire.data, expiresAt: claims.exp } : null;
  });
}

export async function prepareCommandTowerLedgerCoreReadV3(
  input: ReadInput & { authorization?: string },
  dependencies: Omit<CommandTowerReadPreflightDependencies, 'issuer'>,
  reportRefusal?: ReportRefusal,
) {
  const refuse = (reason: CommandTowerPreflightRefusal) => {
    reportRefusal?.(reason);
    return null;
  };
  const { permissions, revocations, topology } = dependencies;
  if (!commandTowerLedgerCoreEnabled() || dependencies.enabled !== true) return refuse('preflight-disabled');
  const resource = parseCommandTowerCoreReadResource(input.resource);
  const { user, authorization } = input;
  if (!resource || user?.principalType !== 'user' || user.authnMethod !== 'bearer' ||
      user.tenantId !== input.tenantId || user.raw?.azp !== 'hub-web' || !user.sid ||
      typeof authorization !== 'string' || !authorization.startsWith('Bearer ')) return refuse('actor-envelope');
  const browserAccessToken = authorization.slice(7);
  try {
    if (browserAccessToken.length > 8192 || browserAccessToken !== browserAccessToken.trim() ||
        !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(browserAccessToken) ||
        !isDeepStrictEqual(decodeJwt(browserAccessToken), user.raw)) return refuse('browser-token');
  } catch {
    return refuse('browser-token');
  }
  return prepareScopedRead({ ...input, resource }, {
    get enabled() { return commandTowerLedgerCoreEnabled() && dependencies.enabled === true; },
    permissions, revocations, topology,
  }, (_tenantId, actorIssuer) => user.verifiedOidcIssuer === actorIssuer ? true : null, async requestResource => {
    const coreWorkloadToken = (await readFile(workloadTokenPath, 'utf8')).trim();
    const wire = CommandTowerCoreReadRequestV3Schema.safeParse({
      version: 3, ...requestResource, browserAccessToken, coreWorkloadToken,
    });
    return wire.success ? { request: wire.data } : null;
  }, reportRefusal);
}
