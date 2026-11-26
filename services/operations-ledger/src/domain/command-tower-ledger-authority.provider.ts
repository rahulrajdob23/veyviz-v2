import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { readFileSync } from 'node:fs';
import { firstValueFrom, timeout } from 'rxjs';
import { z } from 'zod';
import { ref } from '@veyviz/contracts/dist/response-policy-v1';
import type { CommandTowerReadAssertionVerifierV3 } from '@veyviz/contracts/dist/ticket-command-tower-read-authority-v3';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { OperationsAreaEntity } from '../models/operations-area.model';
import { OperationsAreaCameraMappingEntity } from '../models/operations-area-camera-mapping.model';
import { OperationsLedgerSettingsEntity } from '../models/operations-ledger-settings.model';
import { COMMAND_TOWER_READ_AUTHORITY_V3, type CommandTowerOwnerReadDependencies } from './command-tower-authorized-read';
import { isOperationsLedgerEnabledForSite } from './operations-ledger-module-gate';
import { commandTowerReadScopeV3 } from './ticket-command-tower-read';
import { CommandTowerLedgerAssertionVerifier, configuredCommandTowerLedgerRealm } from './command-tower-ledger-assertion-verifier';

export const COMMAND_TOWER_LEDGER_ASSERTION_VERIFIER = Symbol('COMMAND_TOWER_LEDGER_ASSERTION_VERIFIER');
const siteRows = z.object({ data: z.array(z.object({
  id: ref, tenantId: ref, name: ref, status: z.enum(['active', 'archived']).optional(),
})).max(5000) });
const cameraRows = z.object({ data: z.array(z.object({
  id: ref, tenantId: ref, siteId: ref, permitted: z.boolean(), siteArchived: z.boolean().optional(), zoneId: ref.optional(),
})).max(2), meta: z.object({ page: z.literal(1), limit: z.literal(2) }) });
const mappings = z.array(z.object({ areaId: ref, cameraId: ref })).max(500);
const iamScope = z.object({ data: z.array(ref).max(500) }).strict();
const commandTowerIamScope = z.object({ revoked: z.boolean(), allowedCameraIds: z.array(ref).max(500) }).strict();
const commandTowerIamScopeCommand = 'iam.command-tower.scope.resolve.v1';

type CurrentAuthority = NonNullable<CommandTowerOwnerReadDependencies['currentAuthority']>;
type Owner = 'iam' | 'topology';

@Injectable()
export class CommandTowerLedgerScope implements CurrentAuthority {
  private readonly clients: Partial<Record<Owner, ReturnType<typeof createInternalTcpClient>>> = {};

  constructor(
    @InjectModel(OperationsLedgerSettingsEntity.name) private readonly settings: Model<OperationsLedgerSettingsEntity>,
    @InjectModel(OperationsAreaEntity.name) private readonly areas: Model<OperationsAreaEntity>,
    @InjectModel(OperationsAreaCameraMappingEntity.name) private readonly mapping: Model<OperationsAreaCameraMappingEntity>,
  ) {}

  onModuleDestroy() { for (const client of Object.values(this.clients)) client?.close(); }

  resolveCore(actor: Parameters<CurrentAuthority['resolve']>[0], siteId: string, expiresAt: number) {
    return this.resolve(actor, siteId, expiresAt, 'core');
  }

  async resolve(actor: Parameters<CurrentAuthority['resolve']>[0], siteId: string, expiresAt: number, purpose: 'core' | 'assertion' = 'assertion') {
    const { tenantId, subject, session, permissionId } = actor;
    if (session.kind !== 'sid' || permissionId !== 'operations.ledger.read' || expiresAt <= Date.now()) return null;
    const deadline = Math.min(expiresAt, Date.now() + 4000);
    const send = (owner: Owner, cmd: string, data: object) =>
      this.send(owner, cmd, { tenantId, ...data }, deadline);

    if (purpose === 'assertion') {
      const revocation = z.object({ revoked: z.literal(false) }).strict()
        .safeParse(await send('iam', 'iam.revocations.check', { body: { sid: session.id } }));
      if (!revocation.success) return null;
    }

    const settings = await this.settings.findOne({ tenantId }).select({ enabled: 1, enabledSiteIds: 1 })
      .maxTimeMS(1500).lean().exec();
    if (!settings || !Array.isArray(settings.enabledSiteIds) || !isOperationsLedgerEnabledForSite(settings, siteId)) return null;
    const areas = await this.areas.find({ tenantId, siteId, enabled: true }).select({ _id: 0, id: 1 })
      .limit(65).maxTimeMS(1500).lean().exec();
    const areaIds = z.array(ref).min(1).max(64).parse(areas.map(area => area.id));
    if (new Set(areaIds).size !== areaIds.length) return null;
    const mapped = await this.mapping.aggregate([
      { $match: { tenantId, siteId, enabled: true, areaId: { $in: areaIds } } },
      { $group: { _id: { areaId: '$areaId', cameraId: '$cameraId' } } },
      { $replaceWith: '$_id' },
      { $limit: 501 },
    ]).option({ maxTimeMS: 1500 }).exec();
    const pairs = mappings.parse(mapped);
    const registryIds = [...new Set(pairs.map(pair => pair.cameraId))];
    if (registryIds.length === 0) return null;

    const sites = siteRows.parse(await send('topology', 'sites.list', {})).data;
    const site = sites.filter(row => row.id === siteId);
    if (sites.some(row => row.tenantId !== tenantId) || site.length !== 1 || site[0].status === 'archived') return null;
    const candidates: { cameraId: string; siteId: string; zoneId?: string }[] = [];
    for (let offset = 0; offset < registryIds.length; offset += 16) {
      const batch = await Promise.all(registryIds.slice(offset, offset + 16).map(async registryId => {
        const { data } = cameraRows.parse(await send('topology', 'cameras.list', { query: { cameraRef: registryId, limit: 2 } }));
        if (!data.length) return null;
        const [camera] = data;
        if (data.length !== 1 || camera.id !== registryId || camera.tenantId !== tenantId) {
          throw new Error('Topology camera identity is unavailable');
        }
        return camera.siteId === siteId && camera.permitted && !camera.siteArchived
          ? { cameraId: registryId, siteId, ...(camera.zoneId && { zoneId: camera.zoneId }) } : null;
      }));
      for (const camera of batch) if (camera) candidates.push(camera);
    }
    if (!candidates.length) return null;

    // The proof carries no source IP. IAM denies grants that require one.
    let allowed: string[];
    if (purpose === 'core') {
      const decision = commandTowerIamScope.safeParse(await send('iam', commandTowerIamScopeCommand, {
        body: { subject, sid: session.id, siteId, cameras: candidates },
      }));
      if (!decision.success || decision.data.revoked) return null;
      allowed = decision.data.allowedCameraIds;
    } else {
      allowed = iamScope.parse(await send('iam', 'iam.allowed_cameras.resolve', {
        body: { principalType: 'user', principalIds: [subject], permissionId, cameras: candidates },
      })).data;
    }
    if (new Set(allowed).size !== allowed.length || allowed.some(id => !candidates.some(row => row.cameraId === id))) return null;
    const permitted = new Set(allowed);
    const enabledAreas = areaIds.flatMap(areaId => {
      const registryIds = pairs.filter(pair => pair.areaId === areaId && permitted.has(pair.cameraId)).map(pair => pair.cameraId);
      return registryIds.length ? [{ areaId, registryIds }] : [];
    });
    const scope = commandTowerReadScopeV3.safeParse({
      tenantId, expiresAt, sites: [{ siteId, label: site[0].name, areas: enabledAreas }],
    });
    return Date.now() < deadline && scope.success
      ? { tenantId, subject, session, permissionId, sessionActive: true, scope: scope.data } : null;
  }

  private async send(owner: Owner, cmd: string, payload: object, deadline: number) {
    const prefix = owner === 'iam' ? 'IAM' : 'TOPOLOGY';
    const tls = prefix + '_SERVICE_TLS_ENABLED';
    const remaining = deadline - Date.now();
    if (remaining <= 0 || process.env[tls] !== 'true') throw new Error('Command Tower owner TLS is unavailable');
    const tokenFileEnv = owner === 'iam'
      ? (cmd === commandTowerIamScopeCommand ? 'COMMAND_TOWER_LEDGER_IAM_TOKEN_FILE' : 'IAM_INTERNAL_SERVICE_TOKEN_FILE')
      : 'INTERNAL_SERVICE_TOKEN_FILE';
    const tokenFile = process.env[tokenFileEnv]?.trim();
    const internalToken = tokenFile ? readFileSync(tokenFile, 'utf8').trim()
      : owner === 'topology' ? process.env.INTERNAL_SERVICE_TOKEN?.trim() : undefined;
    if (!internalToken) throw new Error('Command Tower owner workload token is unavailable');
    const client = this.clients[owner] ??= createInternalTcpClient({
      hostEnvKeys: [prefix + '_SERVICE_HOST'],
      portEnvKeys: [prefix + '_SERVICE_PORT'],
      defaultHost: owner + '-service',
      defaultPort: owner === 'iam' ? 7013 : 7001,
      tlsEnabledEnvKeys: [tls],
    });
    return firstValueFrom(client.send<unknown>({ cmd }, { ...payload, internalToken }).pipe(timeout(remaining)));
  }
}

export function configureCommandTowerLedgerAuthority(
  scope: CommandTowerLedgerScope,
  verifier?: CommandTowerReadAssertionVerifierV3,
  env: NodeJS.ProcessEnv = process.env,
): CommandTowerOwnerReadDependencies {
  const target = configuredCommandTowerLedgerRealm(env);
  if (!verifier || !target) return {};
  const { tenant, issuer, jwksUrl } = target;
  return {
    enabled: true,
    idp: { verifier, trustedRealm: candidate => candidate === tenant ? { issuer, jwksUrl } : null },
    currentAuthority: scope,
  };
}

export const commandTowerLedgerAssertionVerifierProvider = {
  provide: COMMAND_TOWER_LEDGER_ASSERTION_VERIFIER,
  useFactory: () => {
    const target = configuredCommandTowerLedgerRealm(process.env);
    return target ? new CommandTowerLedgerAssertionVerifier(target) : undefined;
  },
};

export const commandTowerLedgerAuthorityProvider = {
  provide: COMMAND_TOWER_READ_AUTHORITY_V3,
  useFactory: configureCommandTowerLedgerAuthority,
  inject: [CommandTowerLedgerScope, { token: COMMAND_TOWER_LEDGER_ASSERTION_VERIFIER, optional: true }],
};
