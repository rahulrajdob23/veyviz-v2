import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AiObservedIntervalSchema, AiRouteIdSchema } from '@veyviz/contracts';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import {
  ForensicsAssignmentValidationRequestSchema,
  ForensicsAssignmentValidationReplySchema,
} from '@veyviz/contracts/dist/forensics-assignment-validation-v1';
import { ForensicsDependencyClient } from '../dependencies/forensics-dependency.client';
import { ForensicsDbService } from '../persistence/forensics-db.service';
import { lockAiInboxTenant } from './ai-inbox.store';
import { forensicsFaceSearchSourceEpoch } from './forensics-ai-source';
import { forensicsAiInboxEnabled } from '../common/ai-service-deployment-mode';
import type {
  ForensicsAiFaceSearchConfiguration,
  ForensicsAiFaceSearchConfigurationQuery,
  ForensicsAiFaceSearchConfigurationReader,
} from '../domains/forensics/forensics.service';

const reference = AiRouteIdSchema;

export const ForensicsAiExecutionConfigInputSchema = z
  .object({
    state: z.enum(['active', 'disabled']),
    mode: z.enum(['live', 'mock']),
    recipeRef: reference,
    providerRef: reference,
    modelRef: reference,
    photoSubjectEnabled: z.boolean().default(false),
    photoMaxRuntimeMs: z.number().int().min(1).max(3_600_000).optional(),
  })
  .strict().refine(value => !value.photoSubjectEnabled || value.photoMaxRuntimeMs !== undefined,
    'Photo search requires an explicit runtime budget');

export type ForensicsAiExecutionConfigInput = z.infer<typeof ForensicsAiExecutionConfigInputSchema>;

type ConfigRevisionInput = Omit<ForensicsAiExecutionConfigInput, 'state'> & {
  state: 'active' | 'disabled' | 'revoked';
};

export type ForensicsAiExecutionConfig = Omit<ForensicsAiExecutionConfigInput, 'state'> & {
  state: 'active' | 'disabled' | 'revoked';
  tenantId: string;
  serviceClientId: string;
  revision: number;
  updatedAt: string;
  updatedBy: string;
  liveReady: boolean;
};

type ConfigRow = {
  tenant_id: string;
  service_client_id: string;
  revision: string | number;
  state: 'active' | 'disabled' | 'revoked';
  mode: 'live' | 'mock';
  recipe_ref: string;
  provider_ref: string;
  model_ref: string;
  photo_subject_enabled: boolean;
  photo_max_runtime_ms: number | null;
  actor_sub: string;
  created_at: Date | string;
};

@Injectable()
export class ForensicsAiExecutionConfigService implements ForensicsAiFaceSearchConfigurationReader {
  constructor(
    private readonly db: ForensicsDbService,
    private readonly dependencies: ForensicsDependencyClient,
  ) {}

  async getCurrent(tenantId: string, serviceClientId: string) {
    const result = await this.db.query<ConfigRow>(
      `SELECT * FROM forensics_ai_execution_configurations
       WHERE tenant_id=$1 AND service_client_id=$2 ORDER BY revision DESC LIMIT 1`,
      [tenantId, serviceClientId],
    );
    return result.rows[0] ? toConfig(result.rows[0]) : null;
  }

  async validateAssignmentProfile(raw: unknown) {
    const request = ForensicsAssignmentValidationRequestSchema.parse(raw);
    const capabilities = Object.keys(request.requestedCapabilityVersions);
    const capability = capabilities[0];
    if (capabilities.length !== 1 ||
      !['forensics.face_search.v1', 'forensics.photo_subject_search.v1'].includes(capability) ||
      request.requestedCapabilityVersions[capability] !== '1' ||
      request.kinds.length !== 1 || request.kinds[0] !== 'read_investigation')
      throw new BadRequestException('Unsupported Forensics assignment profile');
    if (!forensicsAiInboxEnabled())
      throw new ServiceUnavailableException('Forensics AI job intake is unavailable');
    const config = await this.currentActive(request.tenantId, request.serviceClientId);
    if (capability === 'forensics.photo_subject_search.v1' && (!config.photoSubjectEnabled || !config.photoMaxRuntimeMs))
      throw new ServiceUnavailableException('Photo subject search is not configured');
    return ForensicsAssignmentValidationReplySchema.parse({
      validationRevision: capability === 'forensics.face_search.v1'
        ? `forensics-face-search-v1-config-${config.revision}` : `forensics-photo-search-v1-config-${config.revision}`,
      capabilityVersions: { [capability]: '1' },
      // ponytail: new server policy allows one active request; raise after throughput evidence.
      capabilityLimits: { [capability]: 1 },
      kinds: ['read_investigation'],
    });
  }

  async revise(tenantId: string, serviceClientId: string, raw: unknown, actorSub: string) {
    const input = ForensicsAiExecutionConfigInputSchema.parse(raw);
    if (input.mode === 'live' && hasSyntheticReference(input)) {
      throw new BadRequestException('Synthetic references are allowed only in mock mode');
    }
    return this.append(tenantId, serviceClientId, input, actorSub);
  }

  async revoke(tenantId: string, serviceClientId: string, actorSub: string) {
    return this.db.transaction(async (client) => {
      const tenant = requireTenant(tenantId);
      const clientId = reference.parse(serviceClientId);
      const tenantHash = await lockAiInboxTenant(client, tenant);
      await this.assertNotPurged(client, tenantHash);
      const current = await client.query<ConfigRow>(
        `SELECT * FROM forensics_ai_execution_configurations
         WHERE tenant_id=$1 AND service_client_id=$2 ORDER BY revision DESC LIMIT 1`,
        [tenant, clientId],
      );
      const previous = current.rows[0];
      if (!previous) throw new NotFoundException('Forensics AI configuration not found');
      if (previous.state === 'revoked') return toConfig(previous);
      return this.insertRevision(
        client,
        tenant,
        clientId,
        {
          state: 'revoked',
          mode: previous.mode,
          recipeRef: previous.recipe_ref,
          providerRef: previous.provider_ref,
          modelRef: previous.model_ref,
          photoSubjectEnabled: previous.photo_subject_enabled,
          photoMaxRuntimeMs: previous.photo_max_runtime_ms ?? undefined,
        },
        actorSub,
      );
    });
  }

  async readCommitted(query: ForensicsAiFaceSearchConfigurationQuery) {
    const row = await this.currentActive(query.tenantId, query.serviceClientId);
    return this.buildCommittedConfiguration(query, row);
  }

  async readCurrentPhotoCapability(tenantId: string, serviceClientId: string, expectedRevision?: string) {
    const config = await this.currentActive(tenantId, serviceClientId);
    if (!config.photoSubjectEnabled || !config.photoMaxRuntimeMs || (expectedRevision !== undefined && String(config.revision) !== expectedRevision)) {
      throw new ServiceUnavailableException('Current photo subject capability is unavailable');
    }
    return config;
  }

  async readCurrentPhotoCapabilityTx(client: PoolClient, tenantId: string, serviceClientId: string, expectedRevision: string) {
    const result = await client.query<ConfigRow>(`SELECT * FROM forensics_ai_execution_configurations
      WHERE tenant_id=$1 AND service_client_id=$2 ORDER BY revision DESC LIMIT 1`, [tenantId, serviceClientId]);
    const row = result.rows[0], config = row ? toConfig(row) : null;
    if (!config || config.state !== 'active' || !config.photoSubjectEnabled || !config.photoMaxRuntimeMs ||
        String(config.revision) !== expectedRevision) throw new ServiceUnavailableException('Current photo subject capability is unavailable');
    return config;
  }

  async readRevision(
    query: ForensicsAiFaceSearchConfigurationQuery,
    configurationRevision: string,
  ): Promise<ForensicsAiFaceSearchConfiguration> {
    const revision = parseRevision(configurationRevision);
    const result = await this.db.query<ConfigRow>(
      `SELECT * FROM forensics_ai_execution_configurations
       WHERE tenant_id=$1 AND service_client_id=$2 AND revision=$3`,
      [query.tenantId, query.serviceClientId, revision],
    );
    const row = result.rows[0];
    if (!row || row.state !== 'active') {
      throw new ConflictException('Pinned Forensics AI configuration is no longer active');
    }
    const revoked = await this.db.query(
      `SELECT 1 FROM forensics_ai_execution_configurations
       WHERE tenant_id=$1 AND service_client_id=$2 AND revision>$3 AND state='revoked' LIMIT 1`,
      [query.tenantId, query.serviceClientId, revision],
    );
    if (revoked.rows.length) {
      throw new ConflictException('Pinned Forensics AI configuration was revoked');
    }
    return this.buildCommittedConfiguration(query, toConfig(row));
  }

  private async append(
    tenantId: string,
    serviceClientId: string,
    config: ForensicsAiExecutionConfigInput,
    actorSub: string,
  ) {
    return this.db.transaction(async (client) => {
      const tenant = requireTenant(tenantId);
      const clientId = reference.parse(serviceClientId);
      const tenantHash = await lockAiInboxTenant(client, tenant);
      await this.assertNotPurged(client, tenantHash);
      return this.insertRevision(client, tenant, clientId, config, actorSub);
    });
  }

  private async insertRevision(
    client: PoolClient,
    tenantId: string,
    serviceClientId: string,
    config: ConfigRevisionInput,
    actorSub: string,
  ) {
    const latest = await client.query<{ revision: string }>(
      `SELECT COALESCE(MAX(revision),0)::text AS revision
       FROM forensics_ai_execution_configurations WHERE tenant_id=$1 AND service_client_id=$2`,
      [tenantId, serviceClientId],
    );
    const previous = Number(latest.rows[0]?.revision ?? 0);
    if (!Number.isSafeInteger(previous) || previous >= Number.MAX_SAFE_INTEGER) {
      throw new ConflictException('Forensics AI configuration revision limit reached');
    }
    const revision = previous + 1;
    const inserted = await client.query<ConfigRow>(
      `INSERT INTO forensics_ai_execution_configurations
       (tenant_id,service_client_id,revision,state,mode,recipe_ref,provider_ref,model_ref,actor_sub,photo_subject_enabled,photo_max_runtime_ms)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [
        tenantId,
        serviceClientId,
        revision,
        config.state,
        config.mode,
        config.recipeRef,
        config.providerRef,
        config.modelRef,
        requireActor(actorSub),
        config.photoSubjectEnabled,
        config.photoMaxRuntimeMs ?? null,
      ],
    );
    return toConfig(inserted.rows[0]);
  }

  private async assertNotPurged(client: PoolClient, tenantHash: string) {
    const fenced = await client.query(
      'SELECT 1 FROM forensics_ai_tenant_fences WHERE tenant_hash=$1',
      [tenantHash],
    );
    if (fenced.rows.length) throw new ConflictException('Forensics tenant is permanently fenced');
  }

  private async currentActive(tenantId: string, serviceClientId: string) {
    const config = await this.getCurrent(tenantId, serviceClientId);
    if (!config || config.state !== 'active') {
      throw new ServiceUnavailableException(
        'Active Forensics AI execution configuration is required',
      );
    }
    return config;
  }

  private async buildCommittedConfiguration(
    query: ForensicsAiFaceSearchConfigurationQuery,
    config: ForensicsAiExecutionConfig,
  ): Promise<ForensicsAiFaceSearchConfiguration> {
    if (config.tenantId !== query.tenantId || config.serviceClientId !== query.serviceClientId) {
      throw new ConflictException('Forensics AI configuration belongs to a different assignment');
    }
    const [recordingReply, personReply] = await Promise.all([
      this.dependencies.send<{ data?: Record<string, unknown> }>('recordings.get', {
        tenantId: query.tenantId,
        id: query.recordingId,
        allowedCameraIds: [query.cameraRef],
      }),
      this.dependencies.send<{ data?: Record<string, unknown> }>('watchlist.get', {
        tenantId: query.tenantId,
        id: query.subjectRef,
      }),
    ]);
    const recording = recordingReply.data;
    const person = personReply.data;
    if (
      !recording ||
      recording.tenantId !== query.tenantId ||
      recording.id !== query.recordingId ||
      recording.cameraId !== query.cameraRef ||
      recording.hasMedia !== true ||
      typeof recording.vaultKey !== 'string' ||
      !recording.vaultKey.trim()
    ) {
      throw new NotFoundException('Registered recording is unavailable');
    }
    const scopeRef = query.scopeKind === 'site' ? recording.siteId : recording.zoneId;
    if (scopeRef !== query.scopeRef) {
      throw new ConflictException('Recording scope no longer matches this AI assignment');
    }
    const attachments = Array.isArray(person?.attachments)
      ? person.attachments.filter(isRecord)
      : [];
    if (
      !attachments.some((item) => item.id === query.faceAttachmentId && item.url === query.faceUrl)
    ) {
      throw new ConflictException('Watchlist face attachment changed after the search was queued');
    }
    const from = timestamp(recording.tStart);
    const to = timestamp(recording.tEnd);
    if (from === undefined || to === undefined || from <= 0 || from >= to) {
      throw new ServiceUnavailableException('Registered recording interval is unavailable');
    }
    return {
      tenantId: query.tenantId,
      serviceClientId: query.serviceClientId,
      recordingId: query.recordingId,
      cameraRef: query.cameraRef,
      scopeKind: query.scopeKind,
      scopeRef: query.scopeRef,
      subjectRef: query.subjectRef,
      sourceEpoch: forensicsFaceSearchSourceEpoch(recording, query.faceAttachmentId),
      configurationRevision: String(config.revision),
      recipeVersion: config.recipeRef,
      providerVersion: config.providerRef,
      modelGeneration: config.modelRef,
      executionMode: config.mode,
      requestedInterval: AiObservedIntervalSchema.parse({
        from: new Date(from).toISOString(),
        to: new Date(to).toISOString(),
      }),
    };
  }
}

function toConfig(row: ConfigRow): ForensicsAiExecutionConfig {
  const revision = Number(row.revision);
  if (!Number.isSafeInteger(revision) || revision <= 0) {
    throw new ConflictException('Stored Forensics AI configuration revision is invalid');
  }
  const state = row.state;
  if (
    row.mode === 'live' &&
    hasSyntheticReference({
      recipeRef: row.recipe_ref,
      providerRef: row.provider_ref,
      modelRef: row.model_ref,
    })
  ) {
    throw new ConflictException('Synthetic references cannot be used by live Forensics AI');
  }
  return {
    tenantId: row.tenant_id,
    serviceClientId: row.service_client_id,
    revision,
    state,
    mode: row.mode,
    recipeRef: row.recipe_ref,
    providerRef: row.provider_ref,
    modelRef: row.model_ref,
    photoSubjectEnabled: row.photo_subject_enabled === true,
    photoMaxRuntimeMs: row.photo_max_runtime_ms ?? undefined,
    updatedAt: new Date(row.created_at).toISOString(),
    updatedBy: row.actor_sub,
    liveReady: state === 'active' && row.mode === 'live',
  };
}

function parseRevision(value: string): number {
  const revision = Number(value);
  if (!Number.isSafeInteger(revision) || revision <= 0) {
    throw new BadRequestException('configurationRevision must be a positive integer');
  }
  return revision;
}

function requireTenant(value: string): string {
  const tenantId = value?.trim();
  if (!tenantId) throw new BadRequestException('tenantId is required');
  return tenantId;
}

function requireActor(value: string): string {
  const actor = value?.trim();
  if (!actor) throw new BadRequestException('requestedBy.sub is required');
  return actor;
}

function hasSyntheticReference(
  config: Pick<ForensicsAiExecutionConfigInput, 'recipeRef' | 'providerRef' | 'modelRef'>,
): boolean {
  return [config.recipeRef, config.providerRef, config.modelRef].some((value) =>
    /^(mock|synthetic)(?:[_-]|$)/i.test(value),
  );
}

function timestamp(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
