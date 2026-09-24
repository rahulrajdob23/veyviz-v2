import { BadRequestException, Injectable, OnModuleInit } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection, mongo } from 'mongoose';

export type AreaHistoryRequest = {
  tenantId: string;
  siteId: string;
  allowedCameraIds?: string[];
  from: string;
  to: string;
  limit: number;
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
};

const HISTORY_INDEX = {
  tenantId: 1,
  siteId: 1,
  aiRuleIntent: 1,
  ts: 1,
  _id: 1,
} as const;

@Injectable()
export class DashboardHistoryReader implements OnModuleInit {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  async onModuleInit() {
    await this.connection.db!.collection('perimeter_events').createIndex(HISTORY_INDEX, {
      name: 'dashboard_area_history_v1',
    });
  }

  async read(input: AreaHistoryRequest) {
    const validId = (value: unknown) =>
      typeof value === 'string' &&
      value.length > 0 &&
      value === value.trim() &&
      Buffer.byteLength(value, 'utf8') <= 256;
    const from = Date.parse(input?.from);
    const to = Date.parse(input?.to);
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

    const rows = await this.connection
      .db!.collection<AreaHistoryRow>('perimeter_events')
      .find(
        {
          tenantId: input.tenantId,
          siteId: input.siteId,
          aiRuleIntent: 'count_zone',
          ...(input.allowedCameraIds ? { cameraId: { $in: input.allowedCameraIds } } : {}),
          ts: { $gte: from, $lt: to },
        },
        { readConcern: { level: 'majority' }, maxTimeMS: 3000, hint: 'dashboard_area_history_v1' },
      )
      .sort({ ts: 1, _id: 1 })
      .limit(input.limit + 1)
      .toArray();
    const sameInstant = new Map<string, number>();
    const conflicts = new Set<string>();
    for (const row of rows) {
      const key = `${row.perimeterId}\0${row.ts}`;
      if (sameInstant.has(key) && sameInstant.get(key) !== row.count) conflicts.add(key);
      else sameInstant.set(key, row.count);
    }
    return {
      readAt: new Date().toISOString(),
      truncated: rows.length > input.limit,
      points: rows.slice(0, input.limit).map((row) => ({
        changeId: row._id.toString(),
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
