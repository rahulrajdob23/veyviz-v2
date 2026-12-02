import { z } from 'zod';
import {
  COMMAND_TOWER_READ_AUDIENCE_V3, CommandTowerCoreReadRequestV3Schema,
  CommandTowerReadAuthorityRequestV3Schema, CommandTowerReadVerifiedClaimsV3Schema,
  bindVerifiedCommandTowerReadClaimsV3, type CommandTowerReadAssertionVerifierV3,
} from '@veyviz/contracts/dist/ticket-command-tower-read-authority-v3';
import { ref } from '@veyviz/contracts/dist/response-policy-v1';
import { ruleEpisodeHash } from '@veyviz/contracts/dist/rule-episode-v1';
import { commandTowerReadScopeV3, type CommandTowerReadScopeV3 } from './ticket-command-tower-read';
import type { OperationsLedgerDomainService } from './operations-ledger-domain.service';

export const COMMAND_TOWER_READ_AUTHORITY_V3 = Symbol('COMMAND_TOWER_READ_AUTHORITY_V3');
const permissionId = 'operations.ledger.read';
const wireSchema = z.object({
  tenantId: ref,
  internalToken: z.string().min(1).max(4096),
  body: CommandTowerReadAuthorityRequestV3Schema,
}).strict();
const signedClaimsProjection = CommandTowerReadVerifiedClaimsV3Schema.innerType().strip();
const actorScopeSchema = z.object({
  tenantId: ref, subject: ref, session: z.object({ kind: z.enum(['sid', 'jti']), id: ref }).strict(),
  permissionId: z.literal(permissionId), sessionActive: z.literal(true), scope: commandTowerReadScopeV3,
}).strict();

const browserActorSchema = actorScopeSchema.pick({ tenantId: true, subject: true, session: true }).extend({
  expiresAt: commandTowerReadScopeV3.innerType().shape.expiresAt,
});

type ReadActor = Readonly<{
  tenantId: string;
  subject: string;
  session: Readonly<{ kind: 'sid' | 'jti'; id: string }>;
  permissionId: typeof permissionId;
}>;
export type CommandTowerOwnerReadDependencies = {
  enabled?: boolean;
  idp?: {
    trustedRealm(tenantId: string): { issuer: string; jwksUrl: string } | null;
    verifier: CommandTowerReadAssertionVerifierV3;
  };
  currentAuthority?: {
    // Read the subject's current IAM/session decision and derive active site and area scope from owners.
    resolve(actor: ReadActor, siteId: string, assertionExpiresAt: number): Promise<unknown>;
  };
};

export type CommandTowerCoreOwnerReadDependencies = {
  enabled?: boolean;
  verifyCoreWorkload(rawCoreToken: string): Promise<boolean>;
  verifyBrowserAccess(tenantId: string, rawAccessToken: string): Promise<z.infer<typeof browserActorSchema> | null>;
  currentAuthority: NonNullable<CommandTowerOwnerReadDependencies['currentAuthority']>;
};

function isTrustedHttpsUrl(value: string) {
  try {
    const url = new URL(value);
    return value.trim() === value && url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash;
  } catch {
    return false;
  }
}

function scopeDigest(scope: CommandTowerReadScopeV3) {
  const sites = scope.sites.map(site => JSON.stringify([
    site.siteId, site.label, site.areas.map(area => JSON.stringify([area.areaId, [...area.registryIds].sort()])).sort(),
  ])).sort();
  return ruleEpisodeHash([scope.tenantId, sites]);
}

/** Called after OperationsLedgerService's existing workload admission. Browser authority comes from the signed proof and owners. */
export async function readAuthorizedCommandTowerV3(
  domain: Pick<OperationsLedgerDomainService, 'listCommandTowerSiteTicketsV3' | 'readCommandTowerTicketV3'>,
  raw: unknown,
  dependencies?: CommandTowerOwnerReadDependencies,
) {
  if (dependencies?.enabled !== true || !dependencies.idp || !dependencies.currentAuthority) return null;
  const { idp, currentAuthority } = dependencies;
  const wire = wireSchema.safeParse(raw);
  if (!wire.success || wire.data.body.tenantId !== wire.data.tenantId) return null;
  const request = wire.data.body;
  const { tenantId, resource } = request;
  if (resource.kind === 'drilldown' && !['site', 'tickets'].includes(resource.query.level)) return null;
  const selectedSite = resource.kind === 'ticket' ? resource.selection.siteId : resource.query.siteId;
  if (!selectedSite) return null;
  const selectedCamera = resource.kind === 'ticket' ? resource.selection.registryId : undefined;
  const nowSeconds = () => Math.floor(Date.now() / 1000);

  try {
    const target = idp.trustedRealm(tenantId);
    if (!target || !isTrustedHttpsUrl(target.issuer) || !isTrustedHttpsUrl(target.jwksUrl)) return null;
    const verified = await idp.verifier.verifyAssertion({
      token: request.assertion, issuer: target.issuer, jwksUrl: target.jwksUrl,
      audience: COMMAND_TOWER_READ_AUDIENCE_V3, allowedAlgorithms: ['RS256'], expectedTokenUse: 'access',
    });
    if (!verified.ok) return null;
    const projection = signedClaimsProjection.safeParse(verified.payload);
    if (!projection.success) return null;
    const signed = projection.data;
    const bound = bindVerifiedCommandTowerReadClaimsV3(signed, request, {
      issuer: target.issuer, tenantId, subject: signed.sub, session: signed.session, nowSeconds: nowSeconds(),
    });
    if (!bound) return null;
    const actor = Object.freeze({
      tenantId, subject: bound.sub, session: Object.freeze({ ...bound.session }), permissionId,
    });
    const assertionExpiresAt = bound.exp * 1000;
    const resolve = async () => {
      if (dependencies.enabled !== true || Date.now() >= assertionExpiresAt) return null;
      const current = actorScopeSchema.safeParse(await currentAuthority.resolve(actor, selectedSite, assertionExpiresAt));
      if (dependencies.enabled !== true || !current.success || current.data.scope.tenantId !== tenantId) return null;
      const { scope, subject, session } = current.data;
      if (!bindVerifiedCommandTowerReadClaimsV3(signed, request, {
        issuer: target.issuer, tenantId: current.data.tenantId, subject, session, nowSeconds: nowSeconds(),
      })) return null;
      const site = scope.sites.find(item => item.siteId === selectedSite);
      if (!site || (selectedCamera !== undefined && !site.areas.some(area => area.registryIds.includes(selectedCamera)))) return null;
      const expiresAt = Math.min(scope.expiresAt, assertionExpiresAt);
      return expiresAt > Date.now() ? { ...scope, expiresAt } : null;
    };

    const scope = await resolve();
    if (!scope) return null;
    const result = resource.kind === 'ticket'
      ? await domain.readCommandTowerTicketV3(scope, { tenantId, ...resource.selection })
      : await domain.listCommandTowerSiteTicketsV3(scope, resource.query);
    if (!result || scope.expiresAt <= Date.now()) return null;
    const current = await resolve();
    return current && scope.expiresAt > Date.now() && current.expiresAt > Date.now() &&
      scopeDigest(current) === scopeDigest(scope) ? result : null;
  } catch {
    return null;
  }
}

type CommandTowerCoreReadPhase =
  'configuration' | 'request' | 'workload' | 'session' | 'scope' | 'ledger-read' | 'scope-recheck';

export async function readAuthorizedCommandTowerCoreV3(
  domain: Pick<OperationsLedgerDomainService, 'listCommandTowerSiteTicketsV3' | 'readCommandTowerTicketV3'>,
  raw: unknown,
  dependencies?: CommandTowerCoreOwnerReadDependencies,
  reportRefusal?: (phase: CommandTowerCoreReadPhase) => void,
) {
  let phase: CommandTowerCoreReadPhase = 'configuration';
  const refuse = () => {
    reportRefusal?.(phase);
    return null;
  };
  if (dependencies?.enabled !== true) return refuse();
  phase = 'request';
  const request = CommandTowerCoreReadRequestV3Schema.safeParse(raw);
  if (!request.success) return refuse();
  const { tenantId, resource, coreWorkloadToken, browserAccessToken } = request.data;
  if (resource.kind === 'drilldown' && !['site', 'tickets'].includes(resource.query.level)) return refuse();
  const siteId = resource.kind === 'ticket' ? resource.selection.siteId : resource.query.siteId;
  if (!siteId) return refuse();
  const registryId = resource.kind === 'ticket' ? resource.selection.registryId : undefined;

  try {
    phase = 'workload';
    if (await dependencies.verifyCoreWorkload(coreWorkloadToken) !== true) return refuse();
    phase = 'session';
    const browser = browserActorSchema.safeParse(await dependencies.verifyBrowserAccess(tenantId, browserAccessToken));
    if (!browser.success || browser.data.tenantId !== tenantId) return refuse();
    const { subject, session, expiresAt } = browser.data;
    const actor = Object.freeze({ tenantId, subject, session: Object.freeze(session), permissionId });

    const resolve = async () => {
      if (dependencies.enabled !== true || expiresAt <= Date.now()) return null;
      const current = actorScopeSchema.safeParse(await dependencies.currentAuthority.resolve(actor, siteId, expiresAt));
      if (dependencies.enabled !== true || !current.success) return null;
      const { scope } = current.data;
      if (current.data.tenantId !== tenantId || scope.tenantId !== tenantId || current.data.subject !== subject ||
          current.data.session.kind !== session.kind || current.data.session.id !== session.id) return null;
      const site = scope.sites.find(item => item.siteId === siteId);
      if (!site || (registryId !== undefined && !site.areas.some(area => area.registryIds.includes(registryId)))) return null;
      const scopeExpiresAt = Math.min(scope.expiresAt, expiresAt);
      return scopeExpiresAt > Date.now() ? { ...scope, expiresAt: scopeExpiresAt } : null;
    };

    phase = 'scope';
    const scope = await resolve();
    if (!scope) return refuse();
    phase = 'ledger-read';
    const result = resource.kind === 'ticket'
      ? await domain.readCommandTowerTicketV3(scope, { tenantId, ...resource.selection })
      : await domain.listCommandTowerSiteTicketsV3(scope, resource.query);
    if (!result || scope.expiresAt <= Date.now()) return refuse();
    phase = 'scope-recheck';
    const current = await resolve();
    return current && scope.expiresAt > Date.now() && current.expiresAt > Date.now() &&
      scopeDigest(current) === scopeDigest(scope) ? result : refuse();
  } catch {
    return refuse();
  }
}
