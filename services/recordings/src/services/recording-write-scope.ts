import { BadRequestException, ForbiddenException } from '@nestjs/common';

type Lookup = (command: 'cameras.list' | 'sites.list', payload: Record<string, unknown>) => Promise<unknown>;
const row = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new BadRequestException('Invalid topology owner reply');
  return value as Record<string, unknown>;
};
const id = (value: unknown): string => {
  if (typeof value !== 'string' || !value.trim() || value !== value.trim()) throw new BadRequestException('Invalid topology owner identity');
  return value;
};

/** New writes resolve the actual owner; historical membership reads do not use this guard. */
export async function resolveRecordingWriteCamera(tenantId: string, cameraRef: string | undefined, siteId: string | undefined, lookup: Lookup) {
  const reference = id(cameraRef);
  const cameras = row(await lookup('cameras.list', { tenantId, query: { cameraRef: reference, page: 1, limit: 2 } }));
  const meta = row(cameras.meta);
  if (meta.page !== 1 || meta.limit !== 2 || !Array.isArray(cameras.data) || cameras.data.length !== 1) {
    throw new BadRequestException('Recording camera owner is missing or ambiguous');
  }
  const camera = row(cameras.data[0]);
  const cameraId = id(camera.id);
  const actualSiteId = id(camera.siteId);
  if (id(camera.tenantId) !== tenantId || (reference !== cameraId && reference !== id(camera.cameraId)) ||
    (siteId !== undefined && id(siteId) !== actualSiteId)) throw new BadRequestException('Recording camera does not belong to supplied tenant/site');
  const sites = row(await lookup('sites.list', { tenantId }));
  if (!Array.isArray(sites.data) || sites.data.length > 10_000) throw new BadRequestException('Invalid topology site inventory');
  const matching = sites.data.map(row).filter((site) => site.id === actualSiteId);
  if (matching.length !== 1 || id(matching[0].tenantId) !== tenantId) throw new BadRequestException('Recording site owner is missing or ambiguous');
  const status = matching[0].status;
  if (status === 'archived') throw new ForbiddenException('Site is archived; new recording activity is disabled');
  if (status !== undefined && status !== 'active') throw new BadRequestException('Invalid recording site lifecycle');
  return { cameraId, siteId: actualSiteId };
}
