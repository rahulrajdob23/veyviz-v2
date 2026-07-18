import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { RpcException } from '@nestjs/microservices';
import type {
  MobileV1PreferencesUpdateInput,
  MobileV1SelectedSiteUpdateInput,
} from '@veyviz/contracts';
import type { Model } from 'mongoose';
import { MobilePreferenceEntity } from '../models/mobile-preference.model';

type PreferenceScope = { tenantId: string; principalId: string };
type PreferenceRecord = MobilePreferenceEntity & { _id?: unknown };
type PreferencePatch = Partial<
  Pick<
    MobilePreferenceEntity,
    | 'selectedSiteId'
    | 'selectedFloorId'
    | 'criticalAlerts'
    | 'systemUpdates'
    | 'lnprHits'
    | 'backgroundPush'
    | 'defaultCameraQuality'
    | 'autoStartLive'
  >
>;

const MAX_OPTIMISTIC_ATTEMPTS = 8;

@Injectable()
export class MobilePreferencesService {
  constructor(
    @InjectModel(MobilePreferenceEntity.name)
    private readonly preferences: Model<MobilePreferenceEntity>,
  ) {}

  async get(scope: PreferenceScope) {
    const authority = normalizedScope(scope);
    const row = await exec<PreferenceRecord | null>(
      this.preferences.findOne(authority).lean(),
    );
    return project(row);
  }

  async allowsCriticalAlert(scope: PreferenceScope) {
    const preferences = await this.get(scope);
    return preferences.notificationPrefs.criticalAlerts;
  }

  update(scope: PreferenceScope, input: MobileV1PreferencesUpdateInput) {
    const prefs = input.notificationPrefs;
    return this.mutate(
      scope,
      input.mutationId,
      input.expectedRevision,
      {
        criticalAlerts: prefs.criticalAlerts,
        systemUpdates: prefs.systemUpdates,
        lnprHits: prefs.lnprHits,
        backgroundPush: prefs.backgroundPush,
        defaultCameraQuality: prefs.defaultCameraQuality,
        autoStartLive: prefs.autoStartLive,
      },
    );
  }

  selectSite(scope: PreferenceScope, input: MobileV1SelectedSiteUpdateInput) {
    return this.mutate(
      scope,
      input.mutationId,
      input.expectedRevision,
      { selectedSiteId: required(input.siteId, 'siteId') },
    );
  }

  private async mutate(
    scope: PreferenceScope,
    mutationId: string,
    expectedRevision: number | undefined,
    patch: PreferencePatch,
  ) {
    const authority = normalizedScope(scope);
    const id = required(mutationId, 'mutationId');
    const definedPatch = Object.fromEntries(
      Object.entries(patch).filter(([, value]) => value !== undefined),
    ) as PreferencePatch;

    for (let attempt = 0; attempt < MAX_OPTIMISTIC_ATTEMPTS; attempt += 1) {
      const current = await exec<PreferenceRecord | null>(
        this.preferences.findOne(authority).lean(),
      );
      if (current?.recentMutationIds?.includes(id)) return project(current);
      const revision = current?.revision ?? 0;
      if (expectedRevision !== undefined && expectedRevision !== revision) {
        throw conflict(revision);
      }
      const next = { ...defaults(), ...current, ...definedPatch };
      if (current && samePreferences(current, next)) {
        const remembered = await this.rememberMutation(authority, current, id);
        if (remembered) return project(remembered);
        continue;
      }

      try {
        const saved = await exec<PreferenceRecord | null>(
          this.preferences.findOneAndUpdate(
            current
              ? { ...authority, revision, recentMutationIds: { $ne: id } }
              : { ...authority, revision: { $exists: false } },
            {
              $set: {
                ...definedPatch,
                tenantId: authority.tenantId,
                principalId: authority.principalId,
                revision: revision + 1,
              },
              $push: { recentMutationIds: { $each: [id], $slice: -32 } },
            },
            { new: true, upsert: !current, setDefaultsOnInsert: true, lean: true },
          ),
        );
        if (saved) return project(saved);
      } catch (error) {
        if (!duplicateKey(error)) throw error;
      }
    }
    throw unavailable();
  }

  private async rememberMutation(
    authority: PreferenceScope,
    current: PreferenceRecord,
    mutationId: string,
  ) {
    return exec<PreferenceRecord | null>(
      this.preferences.findOneAndUpdate(
        { ...authority, revision: current.revision, recentMutationIds: { $ne: mutationId } },
        { $push: { recentMutationIds: { $each: [mutationId], $slice: -32 } } },
        { new: true, lean: true },
      ),
    );
  }
}

function defaults() {
  return {
    criticalAlerts: true,
    systemUpdates: true,
    lnprHits: true,
    backgroundPush: false,
    defaultCameraQuality: 'sd' as const,
    autoStartLive: false,
    revision: 0,
    recentMutationIds: [] as string[],
  };
}

function project(row: PreferenceRecord | null) {
  const value = { ...defaults(), ...(row ?? {}) };
  return {
    ...(value.selectedSiteId ? { selectedSiteId: value.selectedSiteId } : {}),
    ...(value.selectedFloorId ? { selectedFloorId: value.selectedFloorId } : {}),
    notificationPrefs: {
      criticalAlerts: value.criticalAlerts,
      systemUpdates: value.systemUpdates,
      lnprHits: value.lnprHits,
      backgroundPush: value.backgroundPush,
      defaultCameraQuality: value.defaultCameraQuality,
      autoStartLive: value.autoStartLive,
    },
    revision: value.revision,
    ...(value.updatedAt instanceof Date ? { updatedAt: value.updatedAt.toISOString() } : {}),
  };
}

function samePreferences(left: PreferenceRecord, right: Partial<PreferenceRecord>) {
  return [
    'selectedSiteId',
    'selectedFloorId',
    'criticalAlerts',
    'systemUpdates',
    'lnprHits',
    'backgroundPush',
    'defaultCameraQuality',
    'autoStartLive',
  ].every((key) => left[key as keyof PreferenceRecord] === right[key as keyof PreferenceRecord]);
}

function normalizedScope(scope: PreferenceScope): PreferenceScope {
  return {
    tenantId: required(scope.tenantId, 'tenantId'),
    principalId: required(scope.principalId, 'principalId'),
  };
}

function required(value: string, field: string) {
  const normalized = value?.trim();
  if (!normalized) throw new RpcException({ statusCode: 400, code: 'MOBILE_VALIDATION_FAILED', field });
  return normalized;
}

function conflict(currentRevision: number) {
  return new RpcException({
    statusCode: 409,
    code: 'MOBILE_PREFERENCE_REVISION_CONFLICT',
    currentRevision,
  });
}

function unavailable() {
  return new RpcException({ statusCode: 503, code: 'MOBILE_PREFERENCES_UNAVAILABLE' });
}

function duplicateKey(error: unknown) {
  return Boolean(error && typeof error === 'object' && 'code' in error && (error as { code?: unknown }).code === 11000);
}

async function exec<T>(value: unknown): Promise<T> {
  const candidate = value as { exec?: () => Promise<T> };
  return candidate?.exec ? candidate.exec() : (await value as T);
}
