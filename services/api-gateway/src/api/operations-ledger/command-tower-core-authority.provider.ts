import { Injectable } from '@nestjs/common';
import { open } from 'node:fs/promises';
import { firstValueFrom, timeout } from 'rxjs';
import { z } from 'zod';
import { TOPOLOGY_IAM_REFERENCE_COMMAND } from '@veyviz/contracts';
import { ref } from '@veyviz/contracts/dist/response-policy-v1';
import { PermissionsResolverService } from '../../auth/permissions-resolver.service';
import { RevocationsResolverService } from '../../auth/revocations-resolver.service';
import { withInternalToken } from '../../common/internal-payload';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { requireOwnerInternalToken } from '../../common/owner-internal-token';
import { JwtAssertionVerifierService } from '../../security/jwt-assertion-verifier.service';
import { COMMAND_TOWER_CORE_HTTP_AUTHORITY_V3 } from './command-tower-core.controller';
import type { CommandTowerCorePreflightDependencies } from './command-tower-core-preflight';
import { createPinnedCommandTowerIssuerFetch } from './command-tower-issuer-tls';

const realmName = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const stagingIssuerBase = 'https://staging.veyviz.com/keycloak/realms/';
const issuerHostname = 'command-tower-issuer.veyviz-staging.svc.cluster.local';
const projectionFile = '/run/veyviz/command-tower-core/token';
const issuerPath = '/veyviz-command-tower-issuer/core-k8s-v3';
const maxProofBytes = 8192;
const siteRows = z.object({
  data: z.array(z.object({ id: ref, tenantId: ref, status: z.enum(['active', 'archived']).optional() })).max(5000),
});
const cameraRows = z.object({
  data: z.array(z.object({ id: ref, tenantId: ref, siteId: ref, agentId: ref, cameraId: ref,
    permitted: z.boolean(), siteArchived: z.boolean().optional() })).max(2),
  meta: z.object({ page: z.literal(1), limit: z.literal(2) }),
});
const scopeInput = z.object({ tenantId: ref, allowedCameraIds: z.array(ref).min(1).max(500) }).strict();
const canonicalReferences = z.object({ data: z.array(z.object({
  id: ref, cameraId: ref, siteId: ref, zoneId: ref.optional(),
}).strict()).max(5000) }).strict();
const canonicalGrants = z.object({ data: z.array(ref).max(500) }).strict();

@Injectable()
export class CommandTowerTopologyScope {
  private client?: ReturnType<typeof createInternalTcpClient>;
  private iam?: ReturnType<typeof createInternalTcpClient>;

  onModuleDestroy() { this.client?.close(); this.iam?.close(); }

  private topologyClient() {
    return this.client ??= createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
      defaultHost: 'topology-service',
      tlsRequired: true,
    });
  }

  async recheckCanonicalCameraGrants(input: {
    tenantId: string; subject: string; candidates: string[]; sourceIp?: string;
  }): Promise<string[]> {
    const { tenantId, subject, candidates, sourceIp } = input;
    const ids = z.array(ref).min(1).max(1000).safeParse(candidates);
    if (!ids.success || new Set(ids.data).size !== ids.data.length) return [];
    const candidatesSet = new Set(ids.data);
    const result = await firstValueFrom(this.topologyClient().send<unknown>(
      { cmd: TOPOLOGY_IAM_REFERENCE_COMMAND }, withInternalToken({ tenantId }),
    ).pipe(timeout(2000)));
    const { data: references } = canonicalReferences.parse(result);
    const referenceIds = new Set(references.map(row => row.id));
    if (referenceIds.size !== references.length || references.some(row =>
      row.cameraId !== row.id && candidatesSet.has(row.cameraId) && referenceIds.has(row.cameraId))) return [];
    const cameras = references.filter(row => candidatesSet.has(row.id)).map(({ id, siteId, zoneId }) =>
      ({ cameraId: id, siteId, ...(zoneId === undefined ? {} : { zoneId }) }));
    if (!cameras.length || cameras.length > 500) return [];

    // A local alias can expand to several registry IDs in the discovery reply. Evaluate each physical tuple again.
    const internalToken = requireOwnerInternalToken('IAM', 'IAM_INTERNAL_SERVICE_TOKEN', 'IAM_INTERNAL_SERVICE_TOKEN_FILE');
    const iam = this.iam ??= createInternalTcpClient({
      hostEnvKeys: ['IAM_SERVICE_HOST', 'IAM_HOST'],
      portEnvKeys: ['IAM_SERVICE_PORT', 'IAM_PORT'],
      defaultHost: 'iam-service',
      defaultPort: 7013,
      tlsRequired: true,
    });
    const raw = await firstValueFrom(iam.send<unknown>({ cmd: 'iam.allowed_cameras.resolve' }, {
      tenantId, internalToken, body: {
        principalType: 'user', principalIds: [subject], permissionId: 'operations.ledger.read', sourceIp, cameras,
      },
    }).pipe(timeout(2000)));
    const { data: allowed } = canonicalGrants.parse(raw);
    const canonicalIds = new Set(cameras.map(row => row.cameraId));
    return new Set(allowed).size === allowed.length && allowed.every(id => canonicalIds.has(id)) ? allowed : [];
  }

  async readActiveCameraScope(input: z.infer<typeof scopeInput>) {
    const { tenantId, allowedCameraIds } = scopeInput.parse(input);
    if (new Set(allowedCameraIds).size !== allowedCameraIds.length) return null;
    const deadline = Date.now() + 4000;
    const send = (command: 'sites.list' | 'cameras.list', query?: { cameraRef: string; limit: 2 }) => {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error('Topology scope expired');
      const payload = withInternalToken({ tenantId, ...(query ? { query } : {}) });
      return firstValueFrom(this.topologyClient().send<unknown>({ cmd: command }, payload).pipe(timeout(remaining)));
    };

    const sites = siteRows.parse(await send('sites.list')).data;
    if (sites.some(site => site.tenantId !== tenantId) || new Set(sites.map(site => site.id)).size !== sites.length) return null;
    const active = new Set(sites.filter(site => site.status !== 'archived').map(site => site.id));
    const cameras: { registryId: string; siteId: string; siteActive: true }[] = [];
    for (let offset = 0; offset < allowedCameraIds.length; offset += 16) {
      const batch = await Promise.all(allowedCameraIds.slice(offset, offset + 16).map(async registryId => {
        const { data } = cameraRows.parse(await send('cameras.list', { cameraRef: registryId, limit: 2 }));
        if (data.length === 0) return null;
        const [camera] = data;
        if (data.length !== 1 || camera.id !== registryId || camera.tenantId !== tenantId) {
          throw new Error('Topology camera scope is ambiguous');
        }
        return camera.permitted && !camera.siteArchived && active.has(camera.siteId)
          ? { registryId, siteId: camera.siteId, siteActive: true as const } : null;
      }));
      for (const camera of batch) if (camera) cameras.push(camera);
    }
    return Date.now() < deadline ? { tenantId, cameras } : null;
  }
}

async function readProjectedProof(audience: string, expected: string, signal: AbortSignal) {
  if (signal.aborted || audience !== expected) return null;
  try {
    const file = await open(projectionFile, 'r');
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size < 1 || stat.size > maxProofBytes + 1) return null;
      const bytes = Buffer.alloc(maxProofBytes + 2);
      try {
        const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
        if (bytesRead !== stat.size || signal.aborted) return null;
        const proof = bytes.subarray(0, bytesRead).toString('utf8').trim();
        return proof.length <= maxProofBytes && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(proof)
          ? proof : null;
      } finally {
        bytes.fill(0);
      }
    } finally {
      await file.close();
    }
  } catch {
    return null;
  }
}

export function configureCommandTowerCoreAuthority(
  permissions: PermissionsResolverService,
  revocations: RevocationsResolverService,
  verifier: JwtAssertionVerifierService,
  topology: CommandTowerTopologyScope,
  env: NodeJS.ProcessEnv = process.env,
): CommandTowerCorePreflightDependencies {
  const base = { permissions, revocations, topology };
  const tenant = env.VEYVIZ_COMMAND_TOWER_CORE_TENANT;
  const origin = env.VEYVIZ_COMMAND_TOWER_CORE_ISSUER_ORIGIN;
  const caSha256 = env.VEYVIZ_COMMAND_TOWER_CORE_ISSUER_CA_SHA256;
  const primaryIssuer = env.KEYCLOAK_ISSUER ?? '';
  const direct = env.VEYVIZ_COMMAND_TOWER_LEDGER_CORE_ENABLED === 'true';
  const scoped: CommandTowerCorePreflightDependencies = {
    ...base,
    enabled: true,
    permissions: {
      async resolveAllowedCameraIds(tenantId, principalType, principals, permissionId, sourceIp) {
        if ((!direct && tenantId !== tenant) || principalType !== 'user' || principals.length !== 1 ||
            permissionId !== 'operations.ledger.read') return [];
        const candidates = await permissions.resolveAllowedCameraIds(tenantId, principalType, principals, permissionId, sourceIp);
        return topology.recheckCanonicalCameraGrants({ tenantId, subject: principals[0], candidates, sourceIp });
      },
    },
  };
  if (direct) return scoped;
  if (env.VEYVIZ_COMMAND_TOWER_CORE_ENABLED !== 'true' || !tenant || !realmName.test(tenant) ||
      !primaryIssuer.startsWith(stagingIssuerBase) || !realmName.test(primaryIssuer.slice(stagingIssuerBase.length)) ||
      (primaryIssuer !== stagingIssuerBase + tenant &&
        !env.KEYCLOAK_ALLOWED_TENANTS?.split(',').map(value => value.trim()).includes(tenant)) ||
      !origin || !caSha256 || !/^[a-f0-9]{64}$/.test(caSha256)) return base;
  try {
    const url = new URL(origin);
    if (url.protocol !== 'https:' || url.origin !== origin || url.hostname !== issuerHostname || url.port !== '9443') return base;
  } catch {
    return base;
  }
  const issuer = stagingIssuerBase + tenant;
  const jwksUrl = issuer + '/protocol/openid-connect/certs';
  return {
    ...scoped,
    authority: { verifier, trustedRealm: realm => realm === tenant ? { issuer, jwksUrl } : null },
    sender: {
      privateIssuerOrigin: origin,
      fetch: createPinnedCommandTowerIssuerFetch(origin + new URL(issuer).pathname + issuerPath, caSha256),
      proofSource: { readCoreProjectedProof: (audience, signal) => readProjectedProof(audience, issuer + issuerPath, signal) },
    },
  };
}

export const commandTowerCoreAuthorityProvider = {
  provide: COMMAND_TOWER_CORE_HTTP_AUTHORITY_V3,
  useFactory: configureCommandTowerCoreAuthority,
  inject: [PermissionsResolverService, RevocationsResolverService, JwtAssertionVerifierService, CommandTowerTopologyScope],
};
