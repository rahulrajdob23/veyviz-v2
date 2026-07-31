import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { RpcException } from '@nestjs/microservices';
import type { MobileNotificationSourceEvent } from '@veyviz/contracts';
import { createHash, randomUUID } from 'node:crypto';
import type { Model, PipelineStage } from 'mongoose';
import { MobileNotificationEntity } from '../models/mobile-notification.model';
import { MobileNotificationReceiptEntity } from '../models/mobile-notification-receipt.model';

type NotificationRecord = MobileNotificationEntity & { _id?: unknown };

export type NotificationPrincipalScope = {
  tenantId: string;
  principalId: string;
  allowedCameraIds: string[];
};

export type NotificationListQuery = {
  cursor?: string;
  limit: number;
  unreadOnly: boolean;
};

@Injectable()
export class MobileNotificationInboxService {
  constructor(
    @InjectModel(MobileNotificationEntity.name)
    private readonly notifications: Model<MobileNotificationEntity>,
    @InjectModel(MobileNotificationReceiptEntity.name)
    private readonly receipts: Model<MobileNotificationReceiptEntity>,
  ) {}

  async ingest(tenantId: string, event: MobileNotificationSourceEvent, now = new Date()) {
    const normalizedTenant = required(tenantId, 'tenantId');
    const occurredAt = validDate(event.occurredAt, 'occurredAt');
    const expiresAt = new Date(occurredAt.getTime() + retentionMs());
    const row = {
      notificationId: randomUUID(),
      tenantId: normalizedTenant,
      sourceEventId: event.eventId,
      sourceEventType: event.eventType,
      sourceDomain: event.sourceDomain,
      resourceType: event.resourceType,
      resourceId: event.resourceId,
      ...('cameraId' in event
        ? {
            cameraId: event.cameraId,
            siteId: event.siteId,
            floorId: event.floorId,
            zoneId: event.zoneId,
            alertType: event.alertType,
            category: event.category,
          }
        : { requesterHash: event.requesterHash }),
      severity: event.severity,
      occurredAt,
      expiresAt,
      createdAt: now,
      updatedAt: now,
    };
    const persisted = await exec<NotificationRecord | null>(
      this.notifications.findOneAndUpdate(
        { tenantId: normalizedTenant, sourceEventId: event.eventId },
        { $setOnInsert: row },
        { new: true, upsert: true, setDefaultsOnInsert: true, lean: true },
      ),
    );
    if (!persisted) throw unavailable();
    return {
      notificationId: persisted.notificationId,
      sourceEventId: persisted.sourceEventId,
      accepted: true,
    };
  }

  async list(scope: NotificationPrincipalScope, query: NotificationListQuery, now = new Date()) {
    const cameras = cameraScope(scope.allowedCameraIds);
    const requesterHash = hashPrincipal(scope.principalId);
    const cursor = decodeCursor(query.cursor);
    const pipeline: PipelineStage[] = [
      {
        $match: {
          tenantId: required(scope.tenantId, 'tenantId'),
          $or: [...(cameras.length ? [{ cameraId: { $in: cameras } }] : []), { requesterHash }],
          expiresAt: { $gt: now },
          ...(cursor ? cursorMatch(cursor) : {}),
        },
      },
      {
        $lookup: {
          from: 'mobile_notification_receipts',
          let: { notification: '$notificationId', tenant: '$tenantId' },
          pipeline: [
            {
              $match: {
                $expr: {
                  $and: [
                    { $eq: ['$tenantId', '$$tenant'] },
                    { $eq: ['$notificationId', '$$notification'] },
                    { $eq: ['$principalId', required(scope.principalId, 'principalId')] },
                  ],
                },
              },
            },
            { $project: { _id: 0, readAt: 1 } },
          ],
          as: 'principalReceipts',
        },
      },
      { $addFields: { readAt: { $arrayElemAt: ['$principalReceipts.readAt', 0] } } },
      ...(query.unreadOnly ? [{ $match: { readAt: { $exists: false } } }] : []),
      { $sort: { occurredAt: -1, notificationId: -1 } },
      { $limit: query.limit + 1 },
      {
        $project: {
          _id: 0,
          principalReceipts: 0,
          sourceEventId: 0,
          sourceEventType: 0,
          sourceDomain: 0,
          createdAt: 0,
          updatedAt: 0,
        },
      },
    ];
    const values = await exec<NotificationRecord[]>(this.notifications.aggregate(pipeline));
    const hasMore = values.length > query.limit;
    const page = values.slice(0, query.limit);
    return {
      rows: page.map(projectNotification),
      nextCursor: hasMore && page.length ? encodeCursor(page[page.length - 1]) : null,
    };
  }

  async markRead(scope: NotificationPrincipalScope, notificationIds: string[], now = new Date()) {
    const cameras = cameraScope(scope.allowedCameraIds);
    const ids = [...new Set(notificationIds.map((value) => value.trim()).filter(Boolean))];
    if (ids.length === 0) {
      return { notificationIds: [], modifiedCount: 0, readCount: 0 };
    }
    const authorized = await exec<NotificationRecord[]>(
      this.notifications
        .find({
          tenantId: required(scope.tenantId, 'tenantId'),
          notificationId: { $in: ids },
          $or: [
            ...(cameras.length ? [{ cameraId: { $in: cameras } }] : []),
            { requesterHash: hashPrincipal(scope.principalId) },
          ],
          expiresAt: { $gt: now },
        })
        .select({ _id: 0, notificationId: 1, expiresAt: 1 })
        .lean(),
    );
    if (authorized.length === 0) {
      return { notificationIds: [], modifiedCount: 0, readCount: 0 };
    }
    const result = await this.receipts.bulkWrite(
      authorized.map((notification) => ({
        updateOne: {
          filter: {
            tenantId: scope.tenantId,
            principalId: required(scope.principalId, 'principalId'),
            notificationId: notification.notificationId,
          },
          update: {
            $setOnInsert: {
              tenantId: scope.tenantId,
              principalId: scope.principalId,
              notificationId: notification.notificationId,
              readAt: now,
              expiresAt: notification.expiresAt,
            },
          },
          upsert: true,
        },
      })),
      { ordered: false },
    );
    return {
      notificationIds: authorized.map((row) => row.notificationId),
      modifiedCount: Number(result.upsertedCount ?? 0) + Number(result.modifiedCount ?? 0),
      readCount: authorized.length,
    };
  }

  async markAllRead(scope: NotificationPrincipalScope, requestedCutoff?: string, now = new Date()) {
    const cameras = cameraScope(scope.allowedCameraIds);
    const currentTime = new Date(now);
    const requested = requestedCutoff ? validDate(requestedCutoff, 'cutoff') : currentTime;
    const cutoff = requested.getTime() > currentTime.getTime() ? currentTime : requested;
    const tenantId = required(scope.tenantId, 'tenantId');
    const principalId = required(scope.principalId, 'principalId');
    const pipeline: PipelineStage[] = [
      {
        $match: {
          tenantId,
          $or: [
            ...(cameras.length ? [{ cameraId: { $in: cameras } }] : []),
            { requesterHash: hashPrincipal(principalId) },
          ],
          occurredAt: { $lte: cutoff },
          expiresAt: { $gt: currentTime },
        },
      },
      {
        $project: {
          _id: 0,
          tenantId: 1,
          principalId: { $literal: principalId },
          notificationId: 1,
          readAt: { $literal: currentTime },
          expiresAt: 1,
          createdAt: { $literal: currentTime },
          updatedAt: { $literal: currentTime },
        },
      },
      {
        $merge: {
          into: 'mobile_notification_receipts',
          on: ['tenantId', 'principalId', 'notificationId'],
          whenMatched: 'keepExisting',
          whenNotMatched: 'insert',
        },
      },
    ];
    await exec<unknown[]>(this.notifications.aggregate(pipeline));
    return { accepted: true, cutoff: cutoff.toISOString() };
  }

  async authorizedNotification(
    scope: NotificationPrincipalScope,
    notificationId: string,
    now = new Date(),
  ) {
    const cameras = cameraScope(scope.allowedCameraIds);
    const value = await exec<NotificationRecord | null>(
      this.notifications
        .findOne({
          tenantId: required(scope.tenantId, 'tenantId'),
          notificationId: required(notificationId, 'notificationId'),
          $or: [
            ...(cameras.length ? [{ cameraId: { $in: cameras } }] : []),
            { requesterHash: hashPrincipal(scope.principalId) },
          ],
          expiresAt: { $gt: now },
        })
        .lean(),
    );
    if (!value) throw notFound();
    return projectNotification(value);
  }
}

function projectNotification(row: NotificationRecord & { readAt?: Date }) {
  const reportDelivery = row.resourceType === 'report-delivery';
  const critical = ['critical', 'high'].includes(String(row.severity).toLowerCase());
  // The consumer already persists the specific event type (alertType); a
  // notification that always says the same sentence tells the owner nothing.
  // Derived from the stored event, never invented.
  const alertLabel = humanAlertLabel(row.alertType);
  return {
    id: row.notificationId,
    type: reportDelivery ? 'report-delivery' : 'alert',
    title: reportDelivery
      ? 'Report delivery update'
      : alertLabel
        ? critical
          ? `${alertLabel} alert requires review`
          : `${alertLabel} alert`
        : critical
          ? 'Security alert requires review'
          : 'New security alert',
    message: reportDelivery
      ? 'Your report delivery status changed. Open it to review the current status.'
      : alertLabel
        ? `A ${alertLabel.toLowerCase()} alert was raised. Open it to review the details.`
        : 'Open the alert to review current authorized details.',
    source: reportDelivery ? 'Reports' : row.cameraId,
    resource: { resourceType: row.resourceType, resourceId: row.resourceId },
    scope: {
      cameraId: row.cameraId ?? null,
      siteId: row.siteId ?? null,
      floorId: row.floorId ?? null,
      zoneId: row.zoneId ?? null,
    },
    category: reportDelivery ? 'reports' : (row.category ?? 'alert'),
    severity: row.severity,
    occurredAt:
      row.occurredAt instanceof Date ? row.occurredAt.toISOString() : String(row.occurredAt),
    expiresAt: row.expiresAt instanceof Date ? row.expiresAt.toISOString() : String(row.expiresAt),
    read: Boolean(row.readAt),
    readAt: row.readAt instanceof Date ? row.readAt.toISOString() : null,
  };
}

function humanAlertLabel(alertType: unknown) {
  if (typeof alertType !== 'string') return '';
  // A stored event type is rendered into a user-visible title, so only a
  // machine taxonomy key (watchlist_match, intrusion-detected, ...) may produce
  // one. Free text - a person's name, a phone number, a plate - falls back to
  // the generic sentence. Validated on the raw value, not a trimmed copy, so
  // control-wrapped input fails too; cleanup is not sanitization.
  if (alertType.length > 60 || !/^[a-z][a-z0-9]*(?:[_-][a-z0-9]+)*$/.test(alertType)) {
    return '';
  }
  const cleaned = alertType.replace(/[_-]+/g, ' ');
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function cameraScope(values: string[]) {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))].slice(0, 2_000);
}

function hashPrincipal(value: string) {
  return 'sha256:' + createHash('sha256').update(required(value, 'principalId')).digest('hex');
}

function retentionMs() {
  const value = Number(process.env.MOBILE_NOTIFICATION_RETENTION_DAYS ?? 30);
  const days = Number.isInteger(value) && value >= 1 && value <= 90 ? value : 30;
  return days * 24 * 60 * 60 * 1_000;
}

function required(value: string, field: string) {
  const normalized = value?.trim();
  if (!normalized)
    throw new RpcException({ statusCode: 400, message: `mobile_notification_${field}_required` });
  return normalized;
}

function validDate(value: string, field: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw new RpcException({ statusCode: 400, message: `mobile_notification_${field}_invalid` });
  }
  return date;
}

function encodeCursor(row: Pick<NotificationRecord, 'occurredAt' | 'notificationId'>) {
  return Buffer.from(
    JSON.stringify({
      occurredAt: row.occurredAt instanceof Date ? row.occurredAt.toISOString() : row.occurredAt,
      notificationId: row.notificationId,
    }),
  ).toString('base64url');
}

function decodeCursor(value?: string) {
  if (!value) return undefined;
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
    if (typeof parsed.notificationId !== 'string' || typeof parsed.occurredAt !== 'string')
      throw new Error();
    return {
      notificationId: parsed.notificationId,
      occurredAt: validDate(parsed.occurredAt, 'cursor'),
    };
  } catch {
    throw new RpcException({ statusCode: 400, message: 'mobile_notification_cursor_invalid' });
  }
}

function cursorMatch(cursor: { notificationId: string; occurredAt: Date }) {
  return {
    $or: [
      { occurredAt: { $lt: cursor.occurredAt } },
      { occurredAt: cursor.occurredAt, notificationId: { $lt: cursor.notificationId } },
    ],
  };
}

async function exec<T>(value: unknown): Promise<T> {
  const candidate = value as { exec?: () => Promise<T> };
  return candidate?.exec ? candidate.exec() : (value as Promise<T>);
}

function notFound() {
  return new RpcException({ statusCode: 404, message: 'mobile_notification_not_found' });
}

function unavailable() {
  return new RpcException({ statusCode: 503, message: 'mobile_notification_store_unavailable' });
}
