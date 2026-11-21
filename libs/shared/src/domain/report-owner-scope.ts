type Request = {
  tenantId: string; siteId: string; cameraIds: string[]; allowedCameraIds: string[];
  from: number; to: number;
};
type Lookup = (command: 'sites.list' | 'cameras.list', payload: Record<string, unknown>) => Promise<unknown>;
const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid topology reply');
  return value as Record<string, unknown>;
};
const identifier = (value: unknown): string => {
  if (typeof value !== 'string' || !value.trim() || value !== value.trim()) throw new Error('Invalid topology identifier');
  return value;
};

/** Membership proof only: the authenticated caller must provide the actual permission subset. */
async function listReportCameras(request: Pick<Request, 'tenantId' | 'siteId'>, lookup: Lookup, tenantWide = false, allowEmptyTenant = false) {
  const sites = record(await lookup('sites.list', { tenantId: request.tenantId }));
  if (!Array.isArray(sites.data) || sites.data.length > 10_000) throw new Error('Invalid/bounded site inventory');
  let siteFound = false;
  const siteIds = new Set<string>();
  for (const raw of sites.data) {
    const site = record(raw);
    const siteId = identifier(site.id);
    if (identifier(site.tenantId) !== request.tenantId || siteIds.has(siteId)) throw new Error('Foreign/duplicate site');
    // Archived sites retain readable history; activity admission remains with each write owner.
    if (tenantWide && (siteId === 'all' || (site.status !== undefined && site.status !== 'active' && site.status !== 'archived'))) throw new Error('Aggregate reports require valid owner sites');
    siteIds.add(siteId);
    if (siteId === request.siteId) siteFound = true;
  }
  if (!tenantWide ? !siteFound : !allowEmptyTenant && !siteIds.size) throw new Error('Site is not in tenant scope');
  const aliases = new Map<string, string>();
  const keys = new Map<string, string[]>();
  const cameraSites = new Map<string, string>();
  const cameras = new Map<string, {id: string; name?: string; agentId?: string; zoneId?: string}>();
  const seenIds = new Set<string>();
  {
    let exhausted = false;
    // ponytail: bounded enumeration; add a direct owner resolver if sites exceed 800 cameras.
    for (let page = 1; page <= 4; page++) {
      const reply = record(await lookup('cameras.list', {
        tenantId: request.tenantId, query: { page, limit: 200 },
      }));
      const meta = record(reply.meta);
      if (meta.page !== page || meta.limit !== 200 || !Array.isArray(reply.data) || reply.data.length > 200) {
        throw new Error('Invalid topology pagination');
      }
      for (const raw of reply.data) {
        const camera = record(raw);
        const canonicalId = identifier(camera.id);
        const localId = identifier(camera.cameraId);
        const cameraSite = identifier(camera.siteId);
        if (identifier(camera.tenantId) !== request.tenantId || !siteIds.has(cameraSite) || seenIds.has(canonicalId)) {
          throw new Error('Foreign/duplicate camera');
        }
        seenIds.add(canonicalId);
        cameraSites.set(canonicalId, cameraSite);
        cameras.set(canonicalId, {id: canonicalId,
          name: typeof camera.name === 'string' ? camera.name : undefined,
          agentId: typeof camera.agentId === 'string' ? camera.agentId : undefined,
          zoneId: typeof camera.zoneId === 'string' ? camera.zoneId : undefined});
        const cameraKeys = [...new Set([canonicalId, localId])];
        for (const key of cameraKeys) {
          if (aliases.has(key) && aliases.get(key) !== canonicalId) throw new Error('Ambiguous camera alias');
          aliases.set(key, canonicalId);
        }
        if (tenantWide || cameraSite === request.siteId) keys.set(canonicalId, cameraKeys);
      }
      if (reply.data.length < 200) { exhausted = true; break; }
    }
    if (!exhausted) throw new Error('Topology camera enumeration truncated');
  }
  return { aliases: new Map([...aliases].filter(([, id]) => keys.has(id))), keys,
    siteIds: [...siteIds].sort(), cameraSites, cameras };
}

export async function listReportSiteCameras(request: Pick<Request, 'tenantId' | 'siteId'>, lookup: Lookup) {
  const { aliases, keys } = await listReportCameras(request, lookup);
  return { aliases, keys };
}

export async function listReportTenantCameras(tenantId: string, lookup: Lookup, allowEmpty = false) {
  const inventory = await listReportCameras({tenantId, siteId: 'all'}, lookup, true, allowEmpty);
  if ((!allowEmpty && !inventory.keys.size) || inventory.keys.size > 500) throw new Error('Aggregate camera scope must contain 1 to 500 cameras');
  return inventory;
}

export async function resolveReportOwnerScope(request: Request, lookup: Lookup) {
  const { aliases, keys, cameraSites } = request.siteId === 'all'
    ? await listReportTenantCameras(request.tenantId, lookup)
    : await listReportCameras(request, lookup);
  const canonical = (values: string[]) => [...new Set(values.map((id) => {
    const resolved = aliases.get(id);
    if (!resolved) throw new Error('Camera is not in tenant/site scope');
    return resolved;
  }))].sort();
  const cameraIds = canonical(request.cameraIds);
  const allowed = new Set(canonical(request.allowedCameraIds));
  if (cameraIds.length > 500 || cameraIds.some((id) => !allowed.has(id))) throw new Error('Camera is outside permission scope');
  const siteKeys = new Map<string, string[]>();
  for (const id of cameraIds) {
    const siteId = cameraSites.get(id)!;
    siteKeys.set(siteId, [...(siteKeys.get(siteId) ?? []), ...keys.get(id)!]);
  }
  return {
    scope: { tenantId: request.tenantId, siteId: request.siteId, cameraIds, from: request.from, to: request.to },
    cameraKeys: cameraIds.flatMap((id) => keys.get(id) ?? []),
    canonicalByKey: Object.fromEntries([...aliases].filter(([, id]) => cameraIds.includes(id))),
    siteCameraKeys: [...siteKeys].map(([siteId, cameraKeys]) => ({ siteId, cameraKeys })),
  };
}
