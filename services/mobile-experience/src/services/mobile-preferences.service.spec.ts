import { MobilePreferencesService } from './mobile-preferences.service';

describe('MobilePreferencesService', () => {
  it('returns stable production defaults without creating a row', async () => {
    const model = new InMemoryPreferenceModel();
    const service = new MobilePreferencesService(model as never);

    await expect(service.get({ tenantId: 'kgf-studio', principalId: 'admin-1' })).resolves.toEqual({
      notificationPrefs: {
        criticalAlerts: true,
        systemUpdates: true,
        lnprHits: true,
        backgroundPush: false,
        defaultCameraQuality: 'sd',
        autoStartLive: false,
      },
      revision: 0,
    });
    expect(model.size).toBe(0);
  });

  it('isolates KGF and Pukalakkatt preferences by tenant and principal', async () => {
    const model = new InMemoryPreferenceModel();
    const service = new MobilePreferencesService(model as never);

    await service.update(scope('kgf-studio', 'admin-1'), update('kgf-critical-0001', {
      criticalAlerts: false,
    }));
    await service.update(scope('pukalakkatt-builders', 'admin-1'), update('puk-system-00001', {
      systemUpdates: false,
    }));
    await service.update(scope('kgf-studio', 'viewer-1'), update('kgf-viewer-lnpr-1', {
      lnprHits: false,
    }));

    const kgfAdmin = await service.get(scope('kgf-studio', 'admin-1'));
    const pukAdmin = await service.get(scope('pukalakkatt-builders', 'admin-1'));
    const kgfViewer = await service.get(scope('kgf-studio', 'viewer-1'));

    expect(kgfAdmin.notificationPrefs).toMatchObject({ criticalAlerts: false, systemUpdates: true });
    expect(pukAdmin.notificationPrefs).toMatchObject({ criticalAlerts: true, systemUpdates: false });
    expect(kgfViewer.notificationPrefs).toMatchObject({ criticalAlerts: true, lnprHits: false });
  });

  it('replays a mutation without changing state and rejects a stale revision', async () => {
    const model = new InMemoryPreferenceModel();
    const service = new MobilePreferencesService(model as never);
    const authority = scope('kgf-studio', 'admin-1');

    const first = await service.update(authority, update('stable-mutation-0001', {
      autoStartLive: true,
    }));
    const replay = await service.update(authority, update('stable-mutation-0001', {
      autoStartLive: false,
    }));

    expect(first).toEqual(replay);
    expect(replay).toMatchObject({ revision: 1, notificationPrefs: { autoStartLive: true } });
    await expect(
      service.update(authority, {
        ...update('stale-mutation-0002', { lnprHits: false }),
        expectedRevision: 0,
      }),
    ).rejects.toMatchObject({
      error: expect.objectContaining({
        statusCode: 409,
        code: 'MOBILE_PREFERENCE_REVISION_CONFLICT',
        currentRevision: 1,
      }),
    });
  });

  it('persists selected site through the same replay-safe owner record', async () => {
    const model = new InMemoryPreferenceModel();
    const service = new MobilePreferencesService(model as never);
    const authority = scope('pukalakkatt-builders', 'admin-1');

    const selected = await service.selectSite(authority, {
      mutationId: 'select-site-mutation-01',
      siteId: 'pukalakkatt-edappally',
    });
    const replay = await service.selectSite(authority, {
      mutationId: 'select-site-mutation-01',
      siteId: 'some-other-site',
    });

    expect(selected).toEqual(replay);
    expect(replay).toMatchObject({ selectedSiteId: 'pukalakkatt-edappally', revision: 1 });
  });
});

function scope(tenantId: string, principalId: string) {
  return { tenantId, principalId };
}

function update(mutationId: string, notificationPrefs: Record<string, boolean>) {
  return { mutationId, notificationPrefs };
}

type Row = Record<string, unknown> & {
  tenantId: string;
  principalId: string;
  revision: number;
  recentMutationIds: string[];
};

class InMemoryPreferenceModel {
  private readonly rows = new Map<string, Row>();

  get size() {
    return this.rows.size;
  }

  findOne(filter: Record<string, unknown>) {
    const row = this.rows.get(keyFor(filter));
    return { lean: () => Promise.resolve(row ? { ...row } : null) };
  }

  findOneAndUpdate(
    filter: Record<string, unknown>,
    update: Record<string, Record<string, unknown>>,
    options: { upsert?: boolean },
  ) {
    const key = keyFor(filter);
    const current = this.rows.get(key);
    if (!matches(current, filter)) {
      if (!current && options.upsert) return Promise.resolve(this.insert(key, filter, update));
      return Promise.resolve(null);
    }
    const row = applyUpdate(current as Row, update);
    this.rows.set(key, row);
    return Promise.resolve({ ...row });
  }

  private insert(
    key: string,
    filter: Record<string, unknown>,
    update: Record<string, Record<string, unknown>>,
  ) {
    const row = applyUpdate(
      {
        tenantId: String(filter.tenantId),
        principalId: String(filter.principalId),
        revision: 0,
        recentMutationIds: [],
        criticalAlerts: true,
        systemUpdates: true,
        lnprHits: true,
        backgroundPush: false,
        defaultCameraQuality: 'sd',
        autoStartLive: false,
      },
      update,
    );
    this.rows.set(key, row);
    return { ...row };
  }
}

function keyFor(value: Record<string, unknown>) {
  return `${String(value.tenantId)}::${String(value.principalId)}`;
}

function matches(row: Row | undefined, filter: Record<string, unknown>) {
  if (!row) return false;
  const revision = filter.revision as number | { $exists?: boolean } | undefined;
  if (typeof revision === 'number' && row.revision !== revision) return false;
  if (revision && typeof revision === 'object' && revision.$exists === false) return false;
  const mutation = (filter.recentMutationIds as { $ne?: string } | undefined)?.$ne;
  return !mutation || !row.recentMutationIds.includes(mutation);
}

function applyUpdate(row: Row, update: Record<string, Record<string, unknown>>): Row {
  const pushed = update.$push?.recentMutationIds as
    | { $each?: string[]; $slice?: number }
    | undefined;
  let recentMutationIds = [...row.recentMutationIds];
  if (pushed?.$each) recentMutationIds.push(...pushed.$each);
  if (typeof pushed?.$slice === 'number' && pushed.$slice < 0) {
    recentMutationIds = recentMutationIds.slice(pushed.$slice);
  }
  return {
    ...row,
    ...(update.$set ?? {}),
    recentMutationIds,
    updatedAt: new Date('2026-07-17T10:00:00.000Z'),
  } as Row;
}
