import { BadRequestException, Injectable, OnModuleInit, Optional } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { mongo, type Connection } from 'mongoose';
import { MeasurementV2Service } from '../services/measurement-v2.service';

export type AreaHistoryRequest = {
  tenantId: string;
  siteId: string;
  allowedCameraIds?: string[];
  from: string;
  to: string;
  limit: number;
  after?: string;
};

type AreaHistoryRow = {
  _id: mongo.ObjectId;
  perimeterId: string;
  cameraId: string;
  siteId: string;
  sourceEventId?: string;
  count: number;
  ts: number;
  calibrationVersion?: number;
  objectClass?: string;
  observationConflict?: boolean;
  canonical?: boolean;
};

const HISTORY_INDEX = {
  tenantId: 1,
  siteId: 1,
  aiRuleIntent: 1,
  objectClass: 1,
  ts: 1,
  _id: 1,
} as const;

@Injectable()
export class DashboardHistoryReader implements OnModuleInit {
  constructor(@InjectConnection() private readonly connection: Connection, @Optional() private readonly measurements?: MeasurementV2Service) {}

  async onModuleInit() {
    await this.connection.db!.collection('perimeter_events').createIndex(HISTORY_INDEX, {
      name: 'dashboard_area_history_v2',
    });
    if (this.measurements) await this.connection.db!.collection('measurement_history').createIndex(
      {tenantId:1,siteId:1,occurredAt:-1,_id:-1},{name:'measurement_history_site_page'},
    );
  }

  async read(input: AreaHistoryRequest) {
    const validId = (value: unknown) =>
      typeof value === 'string' &&
      value.length > 0 &&
      value === value.trim() &&
      Buffer.byteLength(value, 'utf8') <= 256;
    const from = Date.parse(input?.from);
    const to = Date.parse(input?.to);
    let after: { ts: number; id: mongo.ObjectId; source: 'legacy' | 'canonical' } | undefined;
    if (input?.after !== undefined) {
      try {
        const parsed = JSON.parse(Buffer.from(input.after, 'base64url').toString('utf8'));
        if (
          !Array.isArray(parsed) ||
          (parsed.length !== 2 && parsed.length !== 3) ||
          (parsed.length === 3 && parsed[2] !== 'legacy' && parsed[2] !== 'canonical') ||
          !Number.isSafeInteger(parsed[0]) ||
          parsed[0] < from ||
          parsed[0] >= to ||
          typeof parsed[1] !== 'string' ||
          !/^[0-9a-f]{24}$/i.test(parsed[1])
        )
          throw new Error('bad cursor');
        after = { ts: parsed[0], id: new mongo.ObjectId(parsed[1]), source: parsed[2] ?? 'legacy' };
      } catch {
        throw new BadRequestException('Invalid area history cursor');
      }
    }
    if (
      !validId(input?.tenantId) ||
      !validId(input?.siteId) ||
      !Number.isSafeInteger(input?.limit) ||
      input.limit < 1 ||
      input.limit > 500 ||
      !Number.isFinite(from) ||
      !Number.isFinite(to) ||
      new Date(from).toISOString() !== input.from ||
      new Date(to).toISOString() !== input.to ||
      from >= to ||
      to - from > 24 * 60 * 60 * 1000 ||
      (input.allowedCameraIds !== undefined &&
        (!Array.isArray(input.allowedCameraIds) ||
          input.allowedCameraIds.length > 256 ||
          new Set(input.allowedCameraIds).size !== input.allowedCameraIds.length ||
          !input.allowedCameraIds.every(validId)))
    )
      throw new BadRequestException('Invalid area history request');

    const legacyRows = await this.connection
      .db!.collection<AreaHistoryRow>('perimeter_events')
      .find(
        {
          tenantId: input.tenantId,
          siteId: input.siteId,
          aiRuleIntent: 'count_zone',
          objectClass: 'person',
          ...(input.allowedCameraIds ? { cameraId: { $in: input.allowedCameraIds } } : {}),
          ts: { $gte: from, $lt: to },
          ...(after
            ? { $or: [{ ts: { $lt: after.ts } }, { ts: after.ts, _id: { [after.source === 'canonical' ? '$lte' : '$lt']: after.id } }] }
            : {}),
        },
        { readConcern: { level: 'majority' }, maxTimeMS: 3000, hint: 'dashboard_area_history_v2' },
      )
      .sort({ ts: -1, _id: -1 })
      .limit(input.limit + 1)
      .toArray();
    const canonicalRows: AreaHistoryRow[] = [];
    if (this.measurements) {
      const registryIds = input.allowedCameraIds ?? await this.connection.db!.collection('measurement_history').distinct('registryId',
        {tenantId:input.tenantId,siteId:input.siteId},{maxTimeMS:3000});
      if (registryIds.length > 256 || !registryIds.every(validId)) throw new BadRequestException('Invalid canonical history camera scope');
      for await (const row of this.measurements.readAnalyticsHistory(input.tenantId,registryIds,from,to-1,undefined,{
        siteId:input.siteId,limit:input.limit+1,...(after?{after:{occurredAt:after.ts,id:after.id.toHexString()}}:{}),
      })) {
        if (!row.historyId || row.siteId !== input.siteId || !registryIds.includes(row.registryId) || row.measurementKind !== 'occupancy' || row.objectClass !== 'person') continue;
        canonicalRows.push({_id:new mongo.ObjectId(row.historyId),perimeterId:row.id,cameraId:row.registryId,siteId:row.siteId,
          sourceEventId:row.eventId,count:row.value,ts:row.occurredAt,objectClass:row.objectClass,calibrationVersion:row.calibrationVersion,canonical:true});
      }
    }
    const rows = [...legacyRows,...canonicalRows].sort((a,b)=>b.ts-a.ts || b._id.toString().localeCompare(a._id.toString()) || Number(Boolean(b.canonical))-Number(Boolean(a.canonical)));
    const sameInstant = new Map<string, number>();
    const conflicts = new Set<string>();
    for (const row of rows) {
      const key = `${row.perimeterId}\0${row.ts}`;
      if (sameInstant.has(key) && sameInstant.get(key) !== row.count) conflicts.add(key);
      else sameInstant.set(key, row.count);
    }
    const page = rows.slice(0, input.limit);
    const tail = page.at(-1);
    return {
      readAt: new Date().toISOString(),
      truncated: rows.length > input.limit,
      nextCursor:
        rows.length > input.limit && tail
          ? Buffer.from(JSON.stringify([tail.ts, tail._id.toString(), tail.canonical ? 'canonical' : 'legacy'])).toString('base64url')
          : null,
      points: page.reverse().map((row) => ({
        changeId: `${row.canonical ? 'measurement-v2:' : ''}${row._id.toString()}`,
        perimeterId: row.perimeterId,
        cameraId: row.cameraId,
        siteId: row.siteId,
        sourceEventId: row.sourceEventId,
        observedAt: new Date(row.ts).toISOString(),
        count: row.count,
        calibrationVersion: row.calibrationVersion,
        objectClass: row.objectClass,
        observationConflict:
          row.observationConflict === true || conflicts.has(`${row.perimeterId}\0${row.ts}`),
      })),
    };
  }
}
