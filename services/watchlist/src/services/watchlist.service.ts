import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { resolveAiServiceDeploymentMode } from '@veyviz/contracts';
import type {
  WatchlistAlertPolicy,
  WatchlistAttachment,
  WatchlistPerson,
  WatchlistSyncChangesResponse,
  WatchlistSyncSnapshot,
  WatchlistSyncWebhookConfig,
} from '@veyviz/shared';
import type {
  WatchlistCreateInput,
  WatchlistListResponse,
  WatchlistUpdateInput,
} from '../dto/watchlist.dto';
import { StorageService } from './storage.service';
import { validateUploadDataUrl } from './upload-security';
import {
  WatchlistStore,
  type StoredSyncConfig,
  type WatchlistAlertMatchIngest,
} from './watchlist.store';

/**
 * Watchlist photos written by older versions of this service put the object key
 * in different places. Every one of these shapes still exists in stored records,
 * so the signing path has to probe all of them.
 */
type StoredAttachment = WatchlistAttachment & {
  storageKey?: string;
  meta?: {
    storageKey?: string;
    key?: string;
    objectKey?: string;
    storageBucket?: string;
  };
};

/** Raw bucket path prefix this service wrote into `attachment.url` at upload time. */
const GCS_PUBLIC_URL_PREFIX = 'https://storage.googleapis.com/';

@Injectable()
export class WatchlistService {
  private readonly logger = new Logger(WatchlistService.name);

  constructor(
    private readonly store: WatchlistStore,
    private readonly storage: StorageService,
  ) {}

  async list(tenantId: string, cameraKeys?: string[], personId?: string): Promise<WatchlistListResponse> {
    const [rawPeople, tenantMatches, whatsapp, scopedMatches] = await Promise.all([
      this.store.listPeople(tenantId),
      this.store.listMatches(tenantId, 100),
      this.store.listSubscribers(tenantId),
      personId ? this.store.listMatches(tenantId, 100, cameraKeys, personId)
        : Array.isArray(cameraKeys) ? this.store.listMatches(tenantId, 100, cameraKeys) : Promise.resolve(undefined),
    ]);
    const people = await this.withSignedAttachments(rawPeople, tenantId);
    const summary = this.store.computeSummary(people, tenantMatches);
    return {
      data: people,
      matches: scopedMatches ?? tenantMatches,
      whatsapp,
      summary,
    };
  }

  async create(tenantId: string, input: WatchlistCreateInput) {
    const personId = input.id ?? randomUUID();
    const faces = await this.uploadFaces(input.faces, tenantId, personId);
    const created = await this.store.createPerson(tenantId, {
      ...input,
      id: personId,
      faces,
    });
    const [person] = await this.withSignedAttachments([created.person], tenantId);
    return { data: person };
  }

  async getById(tenantId: string, id: string) {
    const person = await this.store.getPerson(tenantId, id);
    if (!person) {
      throw new NotFoundException(`Watchlist person ${id} not found`);
    }
    const [enriched] = await this.withSignedAttachments([person], tenantId);
    return { data: enriched };
  }

  async delete(tenantId: string, id: string) {
    const change = await this.store.deletePerson(tenantId, id);
    if (!change) {
      throw new NotFoundException(`Watchlist person ${id} not found`);
    }
    return { deleted: true };
  }

  async update(tenantId: string, id: string, input: WatchlistUpdateInput) {
    const facesToAdd = input.facesToAdd
      ? await this.uploadFaces(input.facesToAdd, tenantId, id)
      : undefined;
    const updated = await this.store.updatePerson(tenantId, id, {
      ...input,
      facesToAdd,
    });
    if (!updated) {
      throw new NotFoundException(`Watchlist person ${id} not found`);
    }
    const [person] = await this.withSignedAttachments([updated.person], tenantId);
    return { data: person };
  }

  async resolveAlertMatchThreshold(tenantId: string, personId: string) {
    return this.store.resolveAlertMatchThreshold(tenantId, personId);
  }

  async listAlertMatchIds(tenantId: string, limit = 500) {
    const alertIds = await this.store.listProjectedAlertIds(tenantId, limit);
    return { alertIds };
  }

  async summarizeReportScope(
    tenantId: string,
    scope: { siteId: string; cameraIds: string[]; from: number; to: number; cameraKeys?: string[] },
  ) {
    return this.store.summarizeReportScope(tenantId, scope);
  }

  readMatchReceipt(tenantId:string,request:import('../dto/watchlist-match-receipt.dto').WatchlistMatchReceiptRequest){
    return this.store.readMatchReceipt(tenantId,request);
  }

  async ingestAlertMatch(tenantId: string, params: WatchlistAlertMatchIngest) {
    const projectionStatus = await this.store.ingestAlertMatch(tenantId, params);
    if (
      projectionStatus === 'target_unavailable' ||
      projectionStatus === 'projection_in_progress'
    ) {
      return {
        accepted: false as const,
        reasonCode:
          projectionStatus === 'projection_in_progress'
            ? ('watchlist_projection_in_progress' as const)
            : ('watchlist_projection_target_unavailable' as const),
      };
    }
    if (projectionStatus === 'below_threshold') {
      return {
        accepted: true as const,
        projectionStatus,
        sourceAlertId: params.alertId,
      };
    }
    if (projectionStatus === 'indeterminate')
      return {
        accepted: false as const,
        reasonCode: 'watchlist_historical_threshold_unavailable' as const,
        projectionStatus,
        sourceAlertId: params.alertId,
      };
    return { accepted: true as const, projectionStatus, sourceAlertId: params.alertId };
  }

  async getSnapshot(tenantId: string): Promise<{ data: WatchlistSyncSnapshot }> {
    const snapshot = await this.store.getSnapshot(tenantId);
    return {
      data: {
        ...snapshot,
        people: await this.withSignedAttachments(snapshot.people, tenantId),
        nextCursor: snapshot.nextCursor,
      },
    };
  }

  async listChanges(
    tenantId: string,
    after?: string,
    limit?: number,
  ): Promise<{ data: WatchlistSyncChangesResponse }> {
    const response = await this.store.listChanges(tenantId, after, limit);
    const changes = await Promise.all(
      response.changes.map(async (change) => ({
        ...change,
        person: change.person
          ? (await this.withSignedAttachments([change.person], tenantId))[0]
          : undefined,
      })),
    );
    return {
      data: {
        changes,
        nextCursor: response.nextCursor,
      },
    };
  }

  async recordPolicyChange(
    tenantId: string,
    policy: WatchlistAlertPolicy,
  ): Promise<{ data: WatchlistSyncChangesResponse['changes'][number] }> {
    const change = await this.store.upsertPolicy(tenantId, policy);
    return { data: change };
  }

  async getSyncConfig(
    tenantId: string,
    clientId: string,
  ): Promise<{ data: WatchlistSyncWebhookConfig | null }> {
    const config = await this.store.getSyncConfig(tenantId, clientId);
    return { data: config ? this.toPublicSyncConfig(config) : null };
  }

  async upsertSyncConfig(
    tenantId: string,
    clientId: string,
    input: Record<string, unknown>,
  ): Promise<{ data: WatchlistSyncWebhookConfig }> {
    const existing = await this.store.getSyncConfig(tenantId, clientId);
    const enabled =
      typeof input.enabled === 'boolean' ? input.enabled : (existing?.enabled ?? true);
    const webhookUrl = typeof input.webhookUrl === 'string' ? input.webhookUrl.trim() : undefined;
    const signingSecret =
      typeof input.signingSecret === 'string' ? input.signingSecret.trim() : undefined;
    const replayWindowSeconds =
      typeof input.replayWindowSeconds === 'number' && Number.isFinite(input.replayWindowSeconds)
        ? Math.max(30, Math.min(Math.trunc(input.replayWindowSeconds), 3600))
        : undefined;
    const subscribedEvents = Array.isArray(input.subscribedEvents)
      ? input.subscribedEvents
          .map((value) => (typeof value === 'string' ? value.trim() : ''))
          .filter(
            (
              value,
            ): value is
              | 'watchlist.person.upsert'
              | 'watchlist.person.delete'
              | 'watchlist.policy.upsert' =>
              value === 'watchlist.person.upsert' ||
              value === 'watchlist.person.delete' ||
              value === 'watchlist.policy.upsert',
          )
      : undefined;

    const resolvedWebhookUrl = webhookUrl ?? existing?.webhookUrl;
    if (enabled && !resolvedWebhookUrl && resolveAiServiceDeploymentMode(process.env.AI_SERVICE_DEPLOYMENT_MODE) === 'cloud') {
      throw new BadRequestException('webhookUrl is required when enabling watchlist sync');
    }
    if (resolvedWebhookUrl) {
      this.assertAllowedWebhookTarget(resolvedWebhookUrl);
    }

    const config = await this.store.upsertSyncConfig(tenantId, clientId, {
      clientId,
      enabled,
      webhookUrl: resolvedWebhookUrl,
      signingSecret: signingSecret && signingSecret.length >= 16 ? signingSecret : undefined,
      replayWindowSeconds,
      subscribedEvents,
    });
    return { data: this.toPublicSyncConfig(config) };
  }

  async getAlertPolicy(tenantId: string): Promise<{ data: WatchlistAlertPolicy }> {
    const list = await this.list(tenantId);
    return {
      data: {
        key: 'watchlist_match',
        label: 'Watchlist match',
        category: 'suspicious',
        enabled: true,
        defaultSeverity: 'high',
        description: 'Alert routing policy for live watchlist matches.',
        notifications: {
          whatsapp: Array.from(
            new Set(
              (list.whatsapp ?? [])
                .filter((entry) => entry.active)
                .map((entry) => entry.phoneNumber),
            ),
          ),
          email: [],
        },
        legacyWhatsappSubscribers: list.whatsapp,
      },
    };
  }

  private async uploadFaces(
    faces: WatchlistCreateInput['faces'],
    tenantId: string,
    personId?: string,
  ) {
    for (const face of faces) {
      if (!/^data:/i.test(face.dataUrl)) continue;
      try {
        validateUploadDataUrl(face.dataUrl, undefined, {
          allowedTypes: ['image/jpeg', 'image/png', 'image/webp'],
        });
      } catch (error) {
        throw new BadRequestException(
          error instanceof Error ? error.message : 'Invalid watchlist photo',
        );
      }
    }
    const bucket = process.env.GCS_WATCHLIST_BUCKET?.trim();
    if (!bucket || !this.storage.isEnabled()) {
      return faces.map((face) => this.stripClientStorageReference(face));
    }
    const tasks = faces.map(async (face, index) => {
      if (!face.dataUrl?.startsWith('data:')) {
        return this.trustStorageReference(face, tenantId, personId, bucket);
      }
      const prefix = this.buildObjectPrefix(tenantId, personId);
      const originalName =
        face.label && face.label.trim()
          ? face.label.trim()
          : face.id && face.id.trim()
            ? face.id.trim()
            : `face-${Date.now()}-${index + 1}`;
      const { url, key } = await this.storage.uploadDataUrl(
        bucket,
        prefix,
        face.dataUrl,
        originalName,
        face.id ?? `${Date.now()}-${index + 1}`,
      );
      return { ...face, dataUrl: url, storageKey: key, storageBucket: bucket };
    });
    return Promise.all(tasks);
  }

  private trustStorageReference(
    face: WatchlistCreateInput['faces'][number],
    tenantId: string,
    personId: string | undefined,
    bucket: string,
  ) {
    const storageKey = face.storageKey?.trim();
    const storageBucket = face.storageBucket?.trim() || bucket;
    if (
      !storageKey ||
      storageBucket !== bucket ||
      !this.isAllowedWatchlistObjectKey(storageKey, tenantId, personId)
    ) {
      return this.stripClientStorageReference(face);
    }
    return { ...face, storageKey, storageBucket };
  }

  private stripClientStorageReference<T extends { storageKey?: string; storageBucket?: string }>(
    face: T,
  ): T {
    const { storageKey: _storageKey, storageBucket: _storageBucket, ...safeFace } = face;
    return safeFace as T;
  }

  private buildObjectPrefix(tenantId: string, personId?: string) {
    const tenantSegment = encodeURIComponent(tenantId.trim() || 'unknown');
    const personSegment = encodeURIComponent(personId?.trim() || 'pending');
    return `tenant/${tenantSegment}/watchlist/${personSegment}`;
  }

  private isAllowedWatchlistObjectKey(objectKey: string, tenantId: string, personId?: string) {
    const tenantSegment = encodeURIComponent(tenantId.trim() || 'unknown');
    const basePrefix = `tenant/${tenantSegment}/watchlist/`;
    if (!objectKey.startsWith(basePrefix)) {
      return false;
    }
    if (!personId?.trim()) {
      return true;
    }
    return objectKey.startsWith(`${basePrefix}${encodeURIComponent(personId.trim())}/`);
  }

  private async withSignedAttachments(
    people: WatchlistPerson[],
    tenantId: string,
  ): Promise<WatchlistPerson[]> {
    const bucket = process.env.GCS_WATCHLIST_BUCKET;
    // Signing is what turns a stored object into a photo the browser can show.
    // When it is switched off this method used to return every person untouched,
    // which handed back the raw unsigned bucket path — a URL that 403s, renders
    // as a broken image, and on the avatar screens falls through to initials. So
    // the "cannot sign" case is answered the same way as a failed signature:
    // marked unavailable, never left looking like a person with no photo.
    const canSign = Boolean(bucket) && this.storage.isEnabled();
    const enriched = await Promise.all(
      people.map(async (person) => {
        if (!person.attachments?.length) return person;
        const stored = person.attachments as StoredAttachment[];
        const attachments = await Promise.all(
          stored.map(async (att) => {
            let key =
              att.storage?.objectKey ||
              att.meta?.storageKey ||
              att.storageKey ||
              att.meta?.key ||
              att.meta?.objectKey;
            const signingBucket = att.storage?.bucket || att.meta?.storageBucket || bucket;
            const isObjectStoreUrl =
              typeof att.url === 'string' && att.url.startsWith(GCS_PUBLIC_URL_PREFIX);
            if (!key && bucket && isObjectStoreUrl) {
              const prefix = `${GCS_PUBLIC_URL_PREFIX}${bucket}/`;
              if (att.url.startsWith(prefix)) {
                key = att.url.slice(prefix.length);
              }
            }
            const personId = typeof person.id === 'string' ? person.id : undefined;
            // The stored `url` is the raw bucket path this service wrote at upload
            // time. It is never safe to hand back: it is unsigned (so it 403s in the
            // browser and renders as a broken photo) and it discloses the object
            // layout. So it is dropped — but dropping it alone would turn a signing
            // outage into a valid-looking absence, so the attachment is marked
            // unavailable rather than silently arriving without a photo.
            const unavailable = (): WatchlistAttachment => {
              const { url: _url, ...safeAttachment } = att;
              return { ...safeAttachment, url: '', availability: 'unavailable' };
            };
            if (!key && !isObjectStoreUrl) {
              // Nothing was ever written to the object store for this face. The url
              // is the inline `data:` image the client uploaded — which is what is
              // kept when object storage is off — or an externally hosted photo.
              // Both render on their own, and there is nothing to sign.
              return att;
            }
            if (
              !canSign ||
              !key ||
              !signingBucket ||
              signingBucket !== bucket ||
              !this.isAllowedWatchlistObjectKey(key, tenantId, personId)
            ) {
              return unavailable();
            }
            try {
              const signed = await this.storage.signObject(signingBucket, key);
              return { ...att, url: signed.url };
            } catch (error) {
              this.logger.warn(
                `Failed to sign watchlist attachment for tenant=${tenantId} person=${
                  personId ?? 'unknown'
                }: ${error instanceof Error ? error.message : String(error)}`,
              );
              return unavailable();
            }
          }),
        );
        return { ...person, attachments };
      }),
    );
    return enriched;
  }

  private toPublicSyncConfig(config: StoredSyncConfig): WatchlistSyncWebhookConfig {
    return {
      clientId: config.clientId,
      enabled: config.enabled,
      webhookUrl: config.webhookUrl,
      subscribedEvents: config.subscribedEvents,
      replayWindowSeconds: config.replayWindowSeconds,
      updatedAt: config.updatedAt,
      lastDeliveredAt: config.lastDeliveredAt,
      signingKeyPreview: this.previewSecret(config.signingSecret),
    };
  }

  private previewSecret(secret?: string) {
    if (!secret) {
      return undefined;
    }
    if (secret.length <= 8) {
      return '********';
    }
    return `${secret.slice(0, 4)}...${secret.slice(-4)}`;
  }

  private assertAllowedWebhookTarget(targetUrl: string) {
    let parsed: URL;
    try {
      parsed = new URL(targetUrl);
    } catch {
      throw new BadRequestException('webhookUrl must be a valid absolute URL');
    }
    if (parsed.protocol !== 'https:') {
      throw new BadRequestException('watchlist sync webhooks must use HTTPS');
    }
    if (parsed.username || parsed.password) {
      throw new BadRequestException('watchlist sync webhook URL must not contain credentials');
    }

    const allowedBaseUrls = (process.env.WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS ?? '')
      .split(',')
      .map((value) => value.trim().replace(/\/+$/, ''))
      .filter(Boolean);
    if (!allowedBaseUrls.length) {
      throw new BadRequestException(
        'WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS must be configured before enabling watchlist webhook delivery',
      );
    }

    const normalizedTarget = parsed.toString().replace(/\/+$/, '');
    const allowed = allowedBaseUrls.some((base) => {
      return normalizedTarget === base || normalizedTarget.startsWith(`${base}/`);
    });
    if (!allowed) {
      throw new BadRequestException(
        `watchlist sync webhook target "${parsed.origin}" is not in WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS`,
      );
    }
  }
}
