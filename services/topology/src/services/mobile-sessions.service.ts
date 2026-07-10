import {
  BadRequestException,
  ConflictException,
  Injectable,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { MobileDeviceEntity } from '../models/mobile-device.model';
import { MobileNotificationEntity } from '../models/mobile-notification.model';
import { MobilePushDeliveryJobEntity } from '../models/mobile-push-delivery-job.model';
import { MobileRecordingExportJobEntity } from '../models/mobile-recording-export-job.model';
import { MobileSessionEntity } from '../models/mobile-session.model';
import { MobileUserPreferenceEntity } from '../models/mobile-user-preference.model';
import { MobileUserPinEntity } from '../models/mobile-user-pin.model';
import { MobileIdempotencyKeyEntity } from '../models/mobile-idempotency-key.model';
import { PolicyAuditService } from './policy-audit.service';
import { SessionRevocationsService } from './session-revocations.service';

type DeviceInput = {
  deviceId?: unknown;
  platform?: unknown;
  appVersion?: unknown;
  osVersion?: unknown;
  pushTokenHash?: unknown;
  encryptedPushToken?: unknown;
};

type SessionInput = {
  tenantId: string;
  principalSub: string;
  sessionId: string;
  refreshTokenHash: string;
  accessExpiresAt?: string;
  refreshExpiresAt?: string;
  device: DeviceInput;
  requestId?: string;
  sourceIp?: string;
  userAgent?: string;
};

type RefreshInput = {
  tenantId?: string;
  sessionId?: string;
  deviceId?: string;
  presentedRefreshTokenHash?: string;
  requestId?: string;
  sourceIp?: string;
  userAgent?: string;
};

type RotateInput = {
  tenantId?: string;
  sessionId?: string;
  deviceId?: string;
  nextRefreshTokenHash?: string;
  accessExpiresAt?: string;
  refreshExpiresAt?: string;
  requestId?: string;
  sourceIp?: string;
  userAgent?: string;
};

type RevokeInput = {
  tenantId?: string;
  principalSub?: string;
  sessionId?: string;
  deviceId?: string;
  currentSid?: string;
  actorId?: string;
  requestId?: string;
  sourceIp?: string;
  userAgent?: string;
};

type RevokeAllInput = {
  tenantId?: string;
  principalSub?: string;
  exceptSessionId?: string;
  currentSid?: string;
  actorId?: string;
  requestId?: string;
  sourceIp?: string;
  userAgent?: string;
};

type AuditContextInput = {
  requestId?: string;
  sourceIp?: string;
  userAgent?: string;
};

type DeviceListInput = AuditContextInput & {
  tenantId?: string;
  principalSub?: string;
  limit?: unknown;
};

type MobilePreferenceInput = AuditContextInput & {
  tenantId?: string;
  principalSub?: string;
  selectedSiteId?: unknown;
  selectedFloorId?: unknown;
  notificationPrefs?: unknown;
};

type MobilePinInput = AuditContextInput & {
  tenantId?: string;
  principalSub?: string;
  targetType?: unknown;
  targetId?: unknown;
  displayOrder?: unknown;
};

type PushRecipientListInput = AuditContextInput & {
  tenantId?: string;
  notificationId?: string;
};

type PushDeliveryRequestInput = PushRecipientListInput & {
  idempotencyKey?: unknown;
};

type PushDeliveryClaimInput = AuditContextInput & {
  workerId?: string;
  leaseSeconds?: unknown;
};

type PushDeliveryCompleteInput = AuditContextInput & {
  tenantId?: string;
  jobId?: string;
  workerId?: string;
  recipientCount?: unknown;
  fcmCount?: unknown;
  apnsCount?: unknown;
  sentCount?: unknown;
  failedCount?: unknown;
};

type PushDeliveryFailInput = PushDeliveryCompleteInput & {
  reason?: unknown;
  retryable?: unknown;
  retryAfterSeconds?: unknown;
};

type NotificationListInput = AuditContextInput & {
  tenantId?: string;
  principalSub?: string;
  limit?: unknown;
  cursor?: unknown;
  unreadOnly?: unknown;
};

type NotificationReadInput = {
  tenantId?: string;
  principalSub?: string;
  notificationIds?: unknown;
  requestId?: string;
  sourceIp?: string;
  userAgent?: string;
};

type RecordingExportRequestInput = {
  tenantId?: string;
  principalSub?: string;
  recordingId?: string;
  cameraId?: unknown;
  idempotencyKey?: unknown;
  format?: unknown;
  includeWatermark?: unknown;
  requestId?: string;
  sourceIp?: string;
  userAgent?: string;
};

type RecordingExportGetInput = {
  tenantId?: string;
  principalSub?: string;
  recordingId?: string;
  jobId?: string;
  requestId?: string;
  sourceIp?: string;
  userAgent?: string;
};

type RecordingExportDownloadInput = RecordingExportGetInput;

type RecordingExportClaimInput = AuditContextInput & {
  workerId?: string;
  leaseSeconds?: unknown;
};

type RecordingExportCompleteInput = AuditContextInput & {
  tenantId?: string;
  recordingId?: string;
  jobId?: string;
  workerId?: string;
  exportObjectRef?: unknown;
};

type RecordingExportFailInput = AuditContextInput & {
  tenantId?: string;
  recordingId?: string;
  jobId?: string;
  workerId?: string;
  reason?: unknown;
  retryable?: unknown;
  retryAfterSeconds?: unknown;
};

@Injectable()
export class MobileSessionsService {
  constructor(
    @InjectModel(MobileSessionEntity.name)
    private readonly sessionModel: Model<MobileSessionEntity>,
    @InjectModel(MobileDeviceEntity.name)
    private readonly deviceModel: Model<MobileDeviceEntity>,
    @InjectModel(MobileNotificationEntity.name)
    private readonly notificationModel: Model<MobileNotificationEntity>,
    @InjectModel(MobileRecordingExportJobEntity.name)
    private readonly exportJobModel: Model<MobileRecordingExportJobEntity>,
    private readonly audit: PolicyAuditService,
    @Optional()
    @InjectModel(MobilePushDeliveryJobEntity.name)
    private readonly pushDeliveryJobModel?: Model<MobilePushDeliveryJobEntity>,
    @Optional()
    @InjectModel(MobileUserPreferenceEntity.name)
    private readonly preferenceModel?: Model<MobileUserPreferenceEntity>,
    @Optional()
    @InjectModel(MobileUserPinEntity.name)
    private readonly pinModel?: Model<MobileUserPinEntity>,
    @Optional()
    @InjectModel(MobileIdempotencyKeyEntity.name)
    private readonly idempotencyModel?: Model<MobileIdempotencyKeyEntity>,
    @Optional()
    private readonly revocations?: SessionRevocationsService,
  ) {}

  async createSession(input: SessionInput) {
    const tenantId = requireString(input.tenantId, 'tenantId');
    const principalSub = requireString(input.principalSub, 'principalSub');
    const sessionId = requireString(input.sessionId, 'sessionId');
    const refreshTokenHash = requireString(input.refreshTokenHash, 'refreshTokenHash');
    const device = normalizeDevice(input.device);
    const now = new Date();
    const accessExpiresAt = parseOptionalDate(input.accessExpiresAt);
    const refreshExpiresAt = parseOptionalDate(input.refreshExpiresAt);

    await this.assertDevicePrincipalOwner({
      tenantId,
      principalSub,
      deviceId: device.deviceId,
      action: 'mobile.auth.login',
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
    });

    try {
      await this.deviceModel
        .findOneAndUpdate(
          { tenantId, principalSub, deviceId: device.deviceId },
          {
            $setOnInsert: { tenantId, principalSub, deviceId: device.deviceId },
            $set: {
              platform: device.platform,
              appVersion: device.appVersion,
              osVersion: device.osVersion,
              lastSeenAt: now,
              disabledAt: undefined,
            },
          },
          { upsert: true, new: true, setDefaultsOnInsert: true },
        )
        .lean()
        .exec();
    } catch (error) {
      await this.handleDeviceOwnershipWriteError(error, {
        tenantId,
        principalSub,
        deviceId: device.deviceId,
        action: 'mobile.auth.login',
        requestId: input.requestId,
        sourceIp: input.sourceIp,
        userAgent: input.userAgent,
      });
    }

    const session = await this.sessionModel
      .findOneAndUpdate(
        { tenantId, sessionId },
        {
          $setOnInsert: {
            tenantId,
            sessionId,
            principalSub,
            deviceId: device.deviceId,
          },
          $set: {
            platform: device.platform,
            appVersion: device.appVersion,
            osVersion: device.osVersion,
            refreshTokenHash,
            accessExpiresAt,
            refreshExpiresAt,
            revokedAt: undefined,
            lastSeenAt: now,
          },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      )
      .lean()
      .exec();

    await this.audit.record({
      tenantId,
      actorId: principalSub,
      action: 'mobile.auth.login',
      decision: 'allow',
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
      writeSource: 'topology-service',
      context: { sessionId, deviceId: device.deviceId, platform: device.platform },
    });

    return { data: scrubSession(session) };
  }

  private requirePushDeliveryJobModel() {
    if (!this.pushDeliveryJobModel) {
      throw new BadRequestException('mobile push delivery job model is not configured');
    }
    return this.pushDeliveryJobModel;
  }

  private requirePreferenceModel() {
    if (!this.preferenceModel) {
      throw new BadRequestException('mobile preference model is not configured');
    }
    return this.preferenceModel;
  }

  private requirePinModel() {
    if (!this.pinModel) {
      throw new BadRequestException('mobile pin model is not configured');
    }
    return this.pinModel;
  }
  private async assertDevicePrincipalOwner(input: {
    tenantId: string;
    principalSub: string;
    deviceId: string;
    action: string;
    requestId?: string;
    sourceIp?: string;
    userAgent?: string;
  }) {
    const existing = (await this.deviceModel
      .findOne({ tenantId: input.tenantId, deviceId: input.deviceId })
      .lean()
      .exec()) as { principalSub?: unknown } | null;

    if (
      existing &&
      typeof existing.principalSub === 'string' &&
      existing.principalSub !== input.principalSub
    ) {
      await this.denyDevicePrincipalMismatch(input);
    }
  }
  private async handleDeviceOwnershipWriteError(
    error: unknown,
    input: {
      tenantId: string;
      principalSub: string;
      deviceId: string;
      action: string;
      requestId?: string;
      sourceIp?: string;
      userAgent?: string;
    },
  ) {
    if (isDuplicateKeyError(error)) {
      await this.denyDevicePrincipalMismatch(input);
    }
    throw error;
  }

  private async denyDevicePrincipalMismatch(input: {
    tenantId: string;
    principalSub: string;
    deviceId: string;
    action: string;
    requestId?: string;
    sourceIp?: string;
    userAgent?: string;
  }): Promise<never> {
    await this.audit.record({
      tenantId: input.tenantId,
      actorId: input.principalSub,
      action: input.action,
      decision: 'deny',
      reason: 'mobile_device_principal_mismatch',
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
      writeSource: 'topology-service',
      context: { deviceId: input.deviceId },
    });
    throw new ConflictException('mobile device is already registered');
  }
  async getPreference(input: MobilePreferenceInput) {
    const tenantId = requireString(input.tenantId, 'tenantId');
    const principalSub = requireString(input.principalSub, 'principalSub');
    const preference = await this.requirePreferenceModel()
      .findOne({ tenantId, principalSub })
      .lean()
      .exec();
    await this.audit.record({
      tenantId,
      actorId: principalSub,
      action: 'mobile.preferences.read',
      decision: 'allow',
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
      writeSource: 'topology-service',
      context: { found: Boolean(preference) },
    });
    return { data: scrubPreference(preference) };
  }

  async upsertPreference(input: MobilePreferenceInput) {
    const tenantId = requireString(input.tenantId, 'tenantId');
    const principalSub = requireString(input.principalSub, 'principalSub');
    const update = normalizePreferenceUpdate(input);
    const preference = await this.requirePreferenceModel()
      .findOneAndUpdate(
        { tenantId, principalSub },
        {
          $setOnInsert: { tenantId, principalSub },
          $set: update,
        },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      )
      .lean()
      .exec();
    await this.audit.record({
      tenantId,
      actorId: principalSub,
      action: 'mobile.preferences.upsert',
      decision: 'allow',
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
      writeSource: 'topology-service',
      context: {
        selectedSiteId: update.selectedSiteId,
        selectedFloorId: update.selectedFloorId,
      },
    });
    return { data: scrubPreference(preference) };
  }

  async listPins(input: MobilePinInput) {
    const tenantId = requireString(input.tenantId, 'tenantId');
    const principalSub = requireString(input.principalSub, 'principalSub');
    const query: Record<string, unknown> = { tenantId, principalSub };
    const targetType = optionalPinTargetType(input.targetType);
    if (targetType) query.targetType = targetType;
    const pins = await this.requirePinModel()
      .find(query)
      .sort({ displayOrder: 1, targetType: 1, targetId: 1 })
      .limit(100)
      .lean()
      .exec();
    await this.audit.record({
      tenantId,
      actorId: principalSub,
      action: 'mobile.pins.list',
      decision: 'allow',
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
      writeSource: 'topology-service',
      context: { count: pins.length, targetType },
    });
    return { data: pins.map(scrubPin), meta: { count: pins.length } };
  }

  async upsertPin(input: MobilePinInput) {
    const tenantId = requireString(input.tenantId, 'tenantId');
    const principalSub = requireString(input.principalSub, 'principalSub');
    const targetType = requirePinTargetType(input.targetType);
    const targetId = requireString(input.targetId, 'targetId');
    const displayOrder = optionalDisplayOrder(input.displayOrder);
    const pin = await this.requirePinModel()
      .findOneAndUpdate(
        { tenantId, principalSub, targetType, targetId },
        {
          $setOnInsert: { tenantId, principalSub, targetType, targetId },
          $set: { displayOrder },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      )
      .lean()
      .exec();
    await this.audit.record({
      tenantId,
      actorId: principalSub,
      action: 'mobile.pins.upsert',
      decision: 'allow',
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
      writeSource: 'topology-service',
      context: { targetType, targetId },
    });
    return { data: scrubPin(pin) };
  }

  async deletePin(input: MobilePinInput) {
    const tenantId = requireString(input.tenantId, 'tenantId');
    const principalSub = requireString(input.principalSub, 'principalSub');
    const targetType = requirePinTargetType(input.targetType);
    const targetId = requireString(input.targetId, 'targetId');
    const result = await this.requirePinModel()
      .deleteOne({ tenantId, principalSub, targetType, targetId })
      .exec();
    await this.audit.record({
      tenantId,
      actorId: principalSub,
      action: 'mobile.pins.delete',
      decision: 'allow',
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
      writeSource: 'topology-service',
      context: { targetType, targetId, deleted: result.deletedCount ?? 0 },
    });
    return { data: { targetType, targetId, deleted: (result.deletedCount ?? 0) > 0 } };
  }

  async verifyRefreshSession(input: RefreshInput) {
    const tenantId = requireString(input.tenantId, 'tenantId');
    const sessionId = requireString(input.sessionId, 'sessionId');
    const deviceId = requireString(input.deviceId, 'deviceId');
    const presentedRefreshTokenHash = requireString(
      input.presentedRefreshTokenHash,
      'presentedRefreshTokenHash',
    );
    const session = (await this.sessionModel
      .findOne({ tenantId, sessionId, deviceId })
      .lean()
      .exec()) as MobileSessionEntity | null;

    if (
      !session ||
      session.revokedAt ||
      isExpired(session.refreshExpiresAt) ||
      !hashesEqual(presentedRefreshTokenHash, session.refreshTokenHash)
    ) {
      await this.audit.record({
        tenantId,
        actorId: session?.principalSub ?? 'unknown',
        action: 'mobile.auth.refresh',
        decision: 'deny',
        reason: 'invalid_mobile_session',
        requestId: input.requestId,
        sourceIp: input.sourceIp,
        userAgent: input.userAgent,
        writeSource: 'topology-service',
        context: { sessionId, deviceId },
      });
      throw new UnauthorizedException('mobile session is invalid');
    }

    return { data: scrubSession(session) };
  }

  async rotateRefreshSession(input: RotateInput) {
    const tenantId = requireString(input.tenantId, 'tenantId');
    const sessionId = requireString(input.sessionId, 'sessionId');
    const deviceId = requireString(input.deviceId, 'deviceId');
    const nextRefreshTokenHash = requireString(input.nextRefreshTokenHash, 'nextRefreshTokenHash');
    const session = (await this.sessionModel
      .findOne({ tenantId, sessionId, deviceId })
      .lean()
      .exec()) as MobileSessionEntity | null;
    if (!session || session.revokedAt || isExpired(session.refreshExpiresAt)) {
      throw new UnauthorizedException('mobile session is invalid');
    }

    const now = new Date();
    const refreshExpiresAt = parseOptionalDate(input.refreshExpiresAt);
    const accessExpiresAt = parseOptionalDate(input.accessExpiresAt);
    const updated = await this.sessionModel
      .findOneAndUpdate(
        { tenantId, sessionId, deviceId },
        {
          $set: {
            refreshTokenHash: nextRefreshTokenHash,
            accessExpiresAt,
            refreshExpiresAt,
            lastRefreshAt: now,
            lastSeenAt: now,
          },
        },
        { new: true },
      )
      .lean()
      .exec();

    await this.deviceModel
      .updateOne({ tenantId, deviceId }, { $set: { lastSeenAt: now } })
      .exec();

    await this.audit.record({
      tenantId,
      actorId: session.principalSub,
      action: 'mobile.auth.refresh',
      decision: 'allow',
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
      writeSource: 'topology-service',
      context: { sessionId, deviceId },
    });

    return { data: scrubSession(updated) };
  }

  async revokeSession(input: RevokeInput) {
    const tenantId = requireString(input.tenantId, 'tenantId');
    const principalSub =
      stringOrNull(input.principalSub) ?? requireString(input.actorId, 'actorId');
    const sessionId = requireString(input.sessionId, 'sessionId');
    const currentSid = stringOrNull(input.currentSid) ?? undefined;
    const now = new Date();
    const query = {
      tenantId,
      principalSub,
      sessionId,
      ...(input.deviceId ? { deviceId: input.deviceId } : {}),
    };
    const session = (await this.sessionModel
      .findOne(query)
      .select({ sessionId: 1, accessExpiresAt: 1 })
      .lean()
      .exec()) as Pick<MobileSessionEntity, 'sessionId' | 'accessExpiresAt'> | null;
    const sid = session?.sessionId ?? (currentSid === sessionId ? currentSid : undefined);
    if (sid) {
      await this.requireRevocations().revoke({
        tenantId,
        sid,
        revokedBy: input.actorId?.trim() || principalSub,
        reason: 'mobile_logout',
        expiresAt: session?.accessExpiresAt,
      });
    }
    const result = await this.sessionModel
      .updateOne(
        { ...query, revokedAt: { $exists: false } },
        { $set: { revokedAt: now, lastSeenAt: now } },
      )
      .exec();
    const revoked = Boolean(sid);
    await this.audit.record({
      tenantId,
      actorId: input.actorId?.trim() || 'unknown',
      action: 'mobile.auth.logout',
      decision: 'allow',
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
      writeSource: 'topology-service',
      context: { sessionId, deviceId: input.deviceId, revoked },
    });
    return { data: { revoked, sessionId } };
  }

  async revokeAllSessions(input: RevokeAllInput) {
    const tenantId = requireString(input.tenantId, 'tenantId');
    const principalSub = requireString(input.principalSub, 'principalSub');
    const now = new Date();
    const exceptSessionId = stringOrNull(input.exceptSessionId) ?? undefined;
    const currentSid = stringOrNull(input.currentSid) ?? undefined;
    const query = {
      tenantId,
      principalSub,
      revokedAt: { $exists: false },
      ...(exceptSessionId ? { sessionId: { $ne: exceptSessionId } } : {}),
    };
    const sessions = (await this.sessionModel
      .find(query)
      .select({ sessionId: 1, accessExpiresAt: 1 })
      .lean()
      .exec()) as Array<Pick<MobileSessionEntity, 'sessionId' | 'accessExpiresAt'>>;
    const sessionsBySid = new Map(
      sessions.map((session) => [session.sessionId, session.accessExpiresAt]),
    );
    if (currentSid && currentSid !== exceptSessionId) {
      sessionsBySid.set(currentSid, sessionsBySid.get(currentSid));
    }
    if (sessionsBySid.size > 0) {
      const revocations = this.requireRevocations();
      await Promise.all(
        [...sessionsBySid].map(([sid, expiresAt]) =>
          revocations.revoke({
            tenantId,
            sid,
            revokedBy: input.actorId?.trim() || principalSub,
            reason: 'mobile_logout_all',
            expiresAt,
          }),
        ),
      );
    }
    const result = sessions.length
      ? await this.sessionModel
          .updateMany(
            {
              tenantId,
              principalSub,
              sessionId: { $in: sessions.map((session) => session.sessionId) },
              revokedAt: { $exists: false },
            },
            { $set: { revokedAt: now, lastSeenAt: now } },
          )
          .exec()
      : { modifiedCount: 0 };
    await this.audit.record({
      tenantId,
      actorId: input.actorId?.trim() || principalSub,
      action: 'mobile.auth.logout_all',
      decision: 'allow',
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
      writeSource: 'topology-service',
      context: { revokedSessions: result.modifiedCount, exceptSessionId },
    });
    return { data: { revokedSessions: result.modifiedCount } };
  }

  private requireRevocations() {
    if (!this.revocations) {
      throw new ServiceUnavailableException(
        'session revocation store is required for mobile logout',
      );
    }
    return this.revocations;
  }

  async listDevices(input: DeviceListInput) {
    const tenantId = requireString(input.tenantId, 'tenantId');
    const principalSub = requireString(input.principalSub, 'principalSub');
    const limit = clampLimit(input.limit);
    const data = await this.deviceModel
      .find({ tenantId, principalSub, disabledAt: { $exists: false } })
      .sort({ lastSeenAt: -1 })
      .limit(limit)
      .lean()
      .exec();
    await this.audit.record({
      tenantId,
      actorId: principalSub,
      action: 'mobile.devices.list',
      decision: 'allow',
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
      writeSource: 'topology-service',
      context: { limit, count: data.length },
    });
    return { data: data.map(scrubDevice) };
  }

  async listPushRecipientsForNotification(input: PushRecipientListInput) {
    const tenantId = requireString(input.tenantId, 'tenantId');
    const notificationId = requireString(input.notificationId, 'notificationId');
    const now = new Date();
    const notification = (await this.notificationModel
      .findOne({
        tenantId,
        notificationId,
        $or: [{ expiresAt: { $exists: false } }, { expiresAt: { $gt: now } }],
      })
      .lean()
      .exec()) as MobileNotificationEntity | null;
    if (!notification) {
      await this.audit.record({
        tenantId,
        actorId: 'system',
        action: 'mobile.push.recipients_list',
        decision: 'deny',
        reason: 'notification_not_found_or_expired',
        requestId: input.requestId,
        sourceIp: input.sourceIp,
        userAgent: input.userAgent,
        writeSource: 'topology-service',
        context: { notificationId },
      });
      return { data: null, meta: { count: 0 } };
    }
    const query: Record<string, unknown> = {
      tenantId,
      principalSub: notification.principalSub,
      platform: { $in: ['ios', 'android'] },
      disabledAt: { $exists: false },
      encryptedPushToken: { $exists: true, $ne: '' },
    };
    if (notification.deviceId) {
      query.deviceId = notification.deviceId;
    }
    const activeSessionQuery: Record<string, unknown> = {
      tenantId,
      principalSub: notification.principalSub,
      revokedAt: { $exists: false },
      $or: [{ refreshExpiresAt: { $exists: false } }, { refreshExpiresAt: { $gt: now } }],
    };
    if (notification.deviceId) {
      activeSessionQuery.deviceId = notification.deviceId;
    }
    const activeSessions = await this.sessionModel
      .find(activeSessionQuery)
      .select({ deviceId: 1 })
      .lean()
      .exec();
    const activeDeviceIds = Array.from(
      new Set(
        activeSessions
          .map((session) => (session as { deviceId?: unknown }).deviceId)
          .filter((deviceId): deviceId is string => typeof deviceId === 'string' && Boolean(deviceId.trim())),
      ),
    );
    if (activeDeviceIds.length === 0) {
      await this.audit.record({
        tenantId,
        actorId: notification.principalSub,
        action: 'mobile.push.recipients_list',
        decision: 'allow',
        requestId: input.requestId,
        sourceIp: input.sourceIp,
        userAgent: input.userAgent,
        writeSource: 'topology-service',
        context: { notificationId, count: 0, deviceScoped: Boolean(notification.deviceId) },
      });
      return {
        data: {
          notification: scrubNotification(notification),
          recipients: [],
        },
        meta: { count: 0 },
      };
    }
    query.deviceId = notification.deviceId ?? { $in: activeDeviceIds };
    const data = await this.deviceModel
      .find(query)
      .sort({ lastSeenAt: -1 })
      .limit(25)
      .select({
        tenantId: 1,
        principalSub: 1,
        deviceId: 1,
        platform: 1,
        encryptedPushToken: 1,
        lastSeenAt: 1,
      })
      .lean()
      .exec();
    await this.audit.record({
      tenantId,
      actorId: notification.principalSub,
      action: 'mobile.push.recipients_list',
      decision: 'allow',
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
      writeSource: 'topology-service',
      context: { notificationId, count: data.length, deviceScoped: Boolean(notification.deviceId) },
    });
    return {
      data: {
        notification: scrubNotification(notification),
        recipients: data.map(scrubPushRecipient),
      },
      meta: { count: data.length },
    };
  }

  async requestPushDelivery(input: PushDeliveryRequestInput) {
    const tenantId = requireString(input.tenantId, 'tenantId');
    const notificationId = requireString(input.notificationId, 'notificationId');
    const idempotencyKey = requireString(input.idempotencyKey, 'idempotencyKey');
    const now = new Date();
    const notification = (await this.notificationModel
      .findOne({
        tenantId,
        notificationId,
        $or: [{ expiresAt: { $exists: false } }, { expiresAt: { $gt: now } }],
      })
      .lean()
      .exec()) as MobileNotificationEntity | null;
    if (!notification) {
      await this.audit.record({
        tenantId,
        actorId: 'system',
        action: 'mobile.push.delivery_request',
        decision: 'deny',
        reason: 'notification_not_found_or_expired',
        requestId: input.requestId,
        sourceIp: input.sourceIp,
        userAgent: input.userAgent,
        writeSource: 'topology-service',
        context: { notificationId },
      });
      return { data: null };
    }
    const jobId = `mob_push_${randomUUID()}`;
    const pushDeliveryJobModel = this.requirePushDeliveryJobModel();
    const job = await pushDeliveryJobModel
      .findOneAndUpdate(
        { tenantId, notificationId, idempotencyKey },
        {
          $setOnInsert: {
            tenantId,
            principalSub: notification.principalSub,
            notificationId,
            jobId,
            idempotencyKey,
            status: 'queued',
            attemptCount: 0,
            maxAttempts: 3,
            requestedAt: now,
            expiresAt: notification.expiresAt,
          },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      )
      .lean()
      .exec();
    await this.audit.record({
      tenantId,
      actorId: notification.principalSub,
      action: 'mobile.push.delivery_request',
      decision: 'allow',
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
      writeSource: 'topology-service',
      context: { notificationId, jobId: (job as { jobId?: unknown } | null)?.jobId },
    });
    return { data: scrubPushDeliveryJob(job) };
  }

  async claimPushDelivery(input: PushDeliveryClaimInput) {
    const workerId = requireString(input.workerId, 'workerId');
    const leaseSeconds = clampPositiveInteger(input.leaseSeconds, 120, 30, 900);
    const now = new Date();
    const leaseUntil = new Date(now.getTime() + leaseSeconds * 1000);
    const pushDeliveryJobModel = this.requirePushDeliveryJobModel();
    const job = (await pushDeliveryJobModel
      .findOneAndUpdate(
        {
          $or: [
            {
              status: 'queued',
              $or: [{ retryAfter: { $exists: false } }, { retryAfter: { $lte: now } }],
            },
            {
              status: 'running',
              leaseUntil: { $lte: now },
              $expr: { $lt: ['$attemptCount', '$maxAttempts'] },
            },
          ],
        },
        {
          $set: {
            status: 'running',
            workerId,
            leaseUntil,
          },
          $unset: {
            retryAfter: '',
            failedReason: '',
            failedAt: '',
          },
          $inc: { attemptCount: 1 },
        },
        { sort: { requestedAt: 1 }, new: true },
      )
      .lean()
      .exec()) as MobilePushDeliveryJobEntity | null;

    if (!job) {
      return { data: null };
    }
    const recipientsResult = await this.listPushRecipientsForNotification({
      tenantId: job.tenantId,
      notificationId: job.notificationId,
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
    });
    const recipientData = object((recipientsResult as { data?: unknown }).data);
    await this.audit.record({
      tenantId: job.tenantId,
      actorId: workerId,
      action: 'mobile.push.delivery_claim',
      decision: 'allow',
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
      writeSource: 'topology-service',
      context: {
        jobId: job.jobId,
        notificationId: job.notificationId,
        attemptCount: job.attemptCount,
      },
    });
    return {
      data: {
        job: scrubInternalPushDeliveryJob(job),
        notification: recipientData.notification ?? null,
        recipients: Array.isArray(recipientData.recipients) ? recipientData.recipients : [],
      },
    };
  }

  async completePushDelivery(input: PushDeliveryCompleteInput) {
    const tenantId = requireString(input.tenantId, 'tenantId');
    const jobId = requireString(input.jobId, 'jobId');
    const workerId = requireString(input.workerId, 'workerId');
    const now = new Date();
    const pushDeliveryJobModel = this.requirePushDeliveryJobModel();
    const job = (await pushDeliveryJobModel
      .findOneAndUpdate(
        {
          tenantId,
          jobId,
          status: 'running',
          workerId,
          leaseUntil: { $gt: now },
        },
        {
          $set: {
            status: 'completed',
            completedAt: now,
            recipientCount: safeCount(input.recipientCount),
            fcmCount: safeCount(input.fcmCount),
            apnsCount: safeCount(input.apnsCount),
            sentCount: safeCount(input.sentCount),
            failedCount: safeCount(input.failedCount),
          },
          $unset: {
            leaseUntil: '',
            retryAfter: '',
            failedReason: '',
            failedAt: '',
          },
        },
        { new: true },
      )
      .lean()
      .exec()) as MobilePushDeliveryJobEntity | null;
    await this.audit.record({
      tenantId,
      actorId: workerId,
      action: 'mobile.push.delivery_complete',
      decision: job ? 'allow' : 'deny',
      reason: job ? undefined : 'mobile_push_delivery_lease_not_found',
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
      writeSource: 'topology-service',
      context: { jobId },
    });
    return { data: scrubPushDeliveryJob(job) };
  }

  async failPushDelivery(input: PushDeliveryFailInput) {
    const tenantId = requireString(input.tenantId, 'tenantId');
    const jobId = requireString(input.jobId, 'jobId');
    const workerId = requireString(input.workerId, 'workerId');
    const reason = sanitizeFailureReason(input.reason);
    const retryable = input.retryable === true || input.retryable === 'true';
    const retryAfterSeconds = clampPositiveInteger(input.retryAfterSeconds, 60, 10, 3600);
    const now = new Date();
    const pushDeliveryJobModel = this.requirePushDeliveryJobModel();
    const existing = (await pushDeliveryJobModel
      .findOne({ tenantId, jobId, status: 'running', workerId })
      .lean()
      .exec()) as MobilePushDeliveryJobEntity | null;
    const canRetry = existing
      ? retryable && (existing.attemptCount ?? 0) < (existing.maxAttempts ?? 3)
      : false;
    const nextStatus = canRetry ? 'queued' : 'failed';
    const job = (await pushDeliveryJobModel
      .findOneAndUpdate(
        { tenantId, jobId, status: 'running', workerId },
        {
          $set: {
            status: nextStatus,
            failedReason: reason,
            ...(canRetry
              ? { retryAfter: new Date(now.getTime() + retryAfterSeconds * 1000) }
              : { failedAt: now }),
          },
          $unset: {
            workerId: '',
            leaseUntil: '',
            ...(canRetry ? { failedAt: '' } : { retryAfter: '' }),
          },
        },
        { new: true },
      )
      .lean()
      .exec()) as MobilePushDeliveryJobEntity | null;
    await this.audit.record({
      tenantId,
      actorId: workerId,
      action: 'mobile.push.delivery_fail',
      decision: job ? 'allow' : 'deny',
      reason: job ? reason : 'mobile_push_delivery_lease_not_found',
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
      writeSource: 'topology-service',
      context: { jobId, retryable, nextStatus: job?.status },
    });
    return { data: scrubPushDeliveryJob(job) };
  }

  async registerDevice(input: {
    tenantId?: string;
    principalSub?: string;
    device?: DeviceInput;
    requestId?: string;
    sourceIp?: string;
    userAgent?: string;
  }) {
    const tenantId = requireString(input.tenantId, 'tenantId');
    const principalSub = requireString(input.principalSub, 'principalSub');
    const device = normalizeDevice(input.device ?? {});
    const now = new Date();
    await this.assertDevicePrincipalOwner({
      tenantId,
      principalSub,
      deviceId: device.deviceId,
      action: 'mobile.device.register',
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
    });

    let row: unknown;
    try {
      row = await this.deviceModel
        .findOneAndUpdate(
          { tenantId, principalSub, deviceId: device.deviceId },
          {
            $setOnInsert: { tenantId, principalSub, deviceId: device.deviceId },
            $set: {
              platform: device.platform,
              appVersion: device.appVersion,
              osVersion: device.osVersion,
              pushTokenHash:
                typeof input.device?.pushTokenHash === 'string'
                  ? input.device.pushTokenHash.trim()
                  : undefined,
              encryptedPushToken:
                typeof input.device?.encryptedPushToken === 'string'
                  ? input.device.encryptedPushToken.trim()
                  : undefined,
              lastSeenAt: now,
              disabledAt: undefined,
            },
          },
          { upsert: true, new: true, setDefaultsOnInsert: true },
        )
        .lean()
        .exec();
    } catch (error) {
      await this.handleDeviceOwnershipWriteError(error, {
        tenantId,
        principalSub,
        deviceId: device.deviceId,
        action: 'mobile.device.register',
        requestId: input.requestId,
        sourceIp: input.sourceIp,
        userAgent: input.userAgent,
      });
    }
    await this.audit.record({
      tenantId,
      actorId: principalSub,
      action: 'mobile.device.register',
      decision: 'allow',
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
      writeSource: 'topology-service',
      context: { deviceId: device.deviceId, platform: device.platform },
    });
    return { data: scrubDevice(row) };
  }

  async unregisterDevice(input: {
    tenantId?: string;
    principalSub?: string;
    deviceId?: string;
    requestId?: string;
    sourceIp?: string;
    userAgent?: string;
  }) {
    const tenantId = requireString(input.tenantId, 'tenantId');
    const principalSub = requireString(input.principalSub, 'principalSub');
    const deviceId = requireString(input.deviceId, 'deviceId');
    const now = new Date();
    const deviceResult = await this.deviceModel
      .updateOne({ tenantId, principalSub, deviceId }, { $set: { disabledAt: now } })
      .exec();
    const sessionResult = await this.sessionModel
      .updateMany(
        { tenantId, principalSub, deviceId, revokedAt: { $exists: false } },
        { $set: { revokedAt: now, lastSeenAt: now } },
      )
      .exec();
    await this.audit.record({
      tenantId,
      actorId: principalSub,
      action: 'mobile.device.unregister',
      decision: 'allow',
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
      writeSource: 'topology-service',
      context: { deviceId, revokedSessions: sessionResult.modifiedCount },
    });
    return {
      data: {
        unregistered: deviceResult.modifiedCount > 0,
        revokedSessions: sessionResult.modifiedCount,
      },
    };
  }

  async listNotifications(input: NotificationListInput) {
    const tenantId = requireString(input.tenantId, 'tenantId');
    const principalSub = requireString(input.principalSub, 'principalSub');
    const limit = clampLimit(input.limit);
    const cursorDate = parseCursorDate(input.cursor);
    const now = new Date();
    const query: Record<string, unknown> = {
      tenantId,
      principalSub,
      $or: [{ expiresAt: { $exists: false } }, { expiresAt: { $gt: now } }],
    };
    if (input.unreadOnly === true || input.unreadOnly === 'true') {
      query.readAt = { $exists: false };
    }
    if (cursorDate) {
      query.createdAt = { $lt: cursorDate };
    }

    const rows = await this.notificationModel
      .find(query)
      .sort({ createdAt: -1, notificationId: -1 })
      .limit(limit + 1)
      .lean()
      .exec();
    const page = rows.slice(0, limit);
    const nextCursor =
      rows.length > limit ? cursorFromDate((page[page.length - 1] as { createdAt?: unknown })?.createdAt) : null;
    await this.audit.record({
      tenantId,
      actorId: principalSub,
      action: 'mobile.notifications.list',
      decision: 'allow',
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
      writeSource: 'topology-service',
      context: {
        limit,
        count: page.length,
        unreadOnly: input.unreadOnly === true || input.unreadOnly === 'true',
        hasCursor: Boolean(cursorDate),
        nextCursor: Boolean(nextCursor),
      },
    });
    return {
      data: page.map(scrubNotification),
      meta: {
        limit,
        count: page.length,
        nextCursor,
      },
    };
  }

  async getNotification(input: {
    tenantId?: string;
    principalSub?: string;
    notificationId?: string;
  } & AuditContextInput) {
    const tenantId = requireString(input.tenantId, 'tenantId');
    const principalSub = requireString(input.principalSub, 'principalSub');
    const notificationId = requireString(input.notificationId, 'notificationId');
    const now = new Date();
    const row = await this.notificationModel
      .findOne({
        tenantId,
        principalSub,
        notificationId,
        $or: [{ expiresAt: { $exists: false } }, { expiresAt: { $gt: now } }],
      })
      .lean()
      .exec();
    await this.audit.record({
      tenantId,
      actorId: principalSub,
      action: 'mobile.notifications.resolve',
      decision: row ? 'allow' : 'deny',
      reason: row ? undefined : 'notification_not_found_or_not_owned',
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
      writeSource: 'topology-service',
      context: { notificationId },
    });
    return { data: scrubNotification(row) };
  }

  async markNotificationsRead(input: NotificationReadInput) {
    const tenantId = requireString(input.tenantId, 'tenantId');
    const principalSub = requireString(input.principalSub, 'principalSub');
    const notificationIds = normalizeNotificationIds(input.notificationIds);
    const now = new Date();
    const result = await this.notificationModel
      .updateMany(
        {
          tenantId,
          principalSub,
          notificationId: { $in: notificationIds },
          readAt: { $exists: false },
        },
        { $set: { readAt: now } },
      )
      .exec();
    await this.audit.record({
      tenantId,
      actorId: principalSub,
      action: 'mobile.notifications.read',
      decision: 'allow',
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
      writeSource: 'topology-service',
      context: {
        notificationIds,
        modifiedCount: result.modifiedCount,
      },
    });
    return {
      data: {
        notificationIds,
        readAt: now,
        modifiedCount: result.modifiedCount,
      },
    };
  }

  async requestRecordingExport(input: RecordingExportRequestInput) {
    const tenantId = requireString(input.tenantId, 'tenantId');
    const principalSub = requireString(input.principalSub, 'principalSub');
    const recordingId = requireString(input.recordingId, 'recordingId');
    const idempotencyKey = requireString(input.idempotencyKey, 'idempotencyKey');
    const format = normalizeExportFormat(input.format);
    const includeWatermark = input.includeWatermark !== false;
    const cameraId =
      typeof input.cameraId === 'string' && input.cameraId.trim()
        ? input.cameraId.trim()
        : undefined;

    const existing = await this.exportJobModel
      .findOne({ tenantId, principalSub, recordingId, idempotencyKey })
      .lean()
      .exec();
    if (existing) {
      return { data: scrubExportJob(existing) };
    }

    const now = new Date();
    const recentCount = await this.exportJobModel
      .countDocuments({
        tenantId,
        principalSub,
        requestedAt: { $gte: new Date(now.getTime() - 60 * 60 * 1000) },
      })
      .exec();
    if (recentCount >= 20) {
      throw new BadRequestException('mobile recording export rate limit exceeded');
    }

    const jobId = `mob_exp_${randomUUID()}`;
    const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    const job = await this.exportJobModel
      .findOneAndUpdate(
        { tenantId, principalSub, recordingId, idempotencyKey },
        {
          $setOnInsert: {
            tenantId,
            principalSub,
            recordingId,
            idempotencyKey,
            jobId,
            cameraId,
            status: 'queued',
            format,
            includeWatermark,
            requestedAt: now,
            expiresAt,
          },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      )
      .lean()
      .exec();

    await this.audit.record({
      tenantId,
      actorId: principalSub,
      action: 'mobile.recordings.export_request',
      decision: 'allow',
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
      writeSource: 'topology-service',
      context: {
        jobId: job?.jobId,
        recordingId,
        cameraId,
        format,
        includeWatermark,
        expiresAt,
      },
    });
    return { data: scrubExportJob(job) };
  }

  async getRecordingExport(input: RecordingExportGetInput) {
    const tenantId = requireString(input.tenantId, 'tenantId');
    const principalSub = requireString(input.principalSub, 'principalSub');
    const recordingId = requireString(input.recordingId, 'recordingId');
    const jobId = requireString(input.jobId, 'jobId');
    const job = (await this.exportJobModel
      .findOne({ tenantId, principalSub, recordingId, jobId })
      .lean()
      .exec()) as MobileRecordingExportJobEntity | null;

    await this.audit.record({
      tenantId,
      actorId: principalSub,
      action: 'mobile.recordings.export_status_read',
      decision: job ? 'allow' : 'deny',
      reason: job ? undefined : 'recording_export_not_found_or_not_owned',
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
      writeSource: 'topology-service',
      context: {
        jobId,
        recordingId,
        status: job?.status,
      },
    });

    return { data: scrubExportJob(job) };
  }

  async getRecordingExportDownload(input: RecordingExportDownloadInput) {
    const tenantId = requireString(input.tenantId, 'tenantId');
    const principalSub = requireString(input.principalSub, 'principalSub');
    const recordingId = requireString(input.recordingId, 'recordingId');
    const jobId = requireString(input.jobId, 'jobId');
    const job = (await this.exportJobModel
      .findOne({ tenantId, principalSub, recordingId, jobId })
      .lean()
      .exec()) as MobileRecordingExportJobEntity | null;
    const completed = normalizeExportStatus(job?.status) === 'completed';

    await this.audit.record({
      tenantId,
      actorId: principalSub,
      action: 'mobile.recordings.export_download_read',
      decision: job && completed ? 'allow' : 'deny',
      reason: job
        ? completed
          ? undefined
          : 'recording_export_not_completed'
        : 'recording_export_not_found_or_not_owned',
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
      writeSource: 'topology-service',
      context: {
        jobId,
        recordingId,
        status: job?.status,
      },
    });

    if (!job || !completed) {
      return { data: null };
    }
    return { data: scrubExportDownloadJob(job) };
  }

  async claimRecordingExport(input: RecordingExportClaimInput) {
    const workerId = requireString(input.workerId, 'workerId');
    const leaseSeconds = clampPositiveInteger(input.leaseSeconds, 300, 30, 3600);
    const now = new Date();
    const leaseUntil = new Date(now.getTime() + leaseSeconds * 1000);
    const job = (await this.exportJobModel
      .findOneAndUpdate(
        {
          expiresAt: { $gt: now },
          $or: [
            {
              status: 'queued',
              $or: [{ retryAfter: { $exists: false } }, { retryAfter: { $lte: now } }],
            },
            {
              status: 'running',
              leaseUntil: { $lte: now },
              $expr: { $lt: ['$attemptCount', '$maxAttempts'] },
            },
          ],
        },
        {
          $set: {
            status: 'running',
            workerId,
            leaseUntil,
            startedAt: now,
          },
          $unset: {
            retryAfter: '',
            failedReason: '',
            failedAt: '',
          },
          $inc: { attemptCount: 1 },
        },
        { sort: { requestedAt: 1 }, new: true },
      )
      .lean()
      .exec()) as MobileRecordingExportJobEntity | null;

    if (!job) {
      return { data: null };
    }

    await this.audit.record({
      tenantId: job.tenantId,
      actorId: workerId,
      action: 'mobile.recordings.export_worker_claim',
      decision: 'allow',
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
      writeSource: 'topology-service',
      context: {
        jobId: job.jobId,
        recordingId: job.recordingId,
        attemptCount: job.attemptCount,
        maxAttempts: job.maxAttempts,
        leaseSeconds,
      },
    });

    return { data: scrubWorkerExportJob(job) };
  }

  async completeRecordingExport(input: RecordingExportCompleteInput) {
    const tenantId = requireString(input.tenantId, 'tenantId');
    const recordingId = requireString(input.recordingId, 'recordingId');
    const jobId = requireString(input.jobId, 'jobId');
    const workerId = requireString(input.workerId, 'workerId');
    const exportObjectRef = requireTenantScopedGsRef(
      tenantId,
      requireString(input.exportObjectRef, 'exportObjectRef'),
    );
    const now = new Date();
    const job = (await this.exportJobModel
      .findOneAndUpdate(
        {
          tenantId,
          recordingId,
          jobId,
          status: 'running',
          workerId,
          leaseUntil: { $gt: now },
          expiresAt: { $gt: now },
        },
        {
          $set: {
            status: 'completed',
            completedAt: now,
            exportObjectRef,
          },
          $unset: {
            leaseUntil: '',
            retryAfter: '',
            failedReason: '',
            failedAt: '',
          },
        },
        { new: true },
      )
      .lean()
      .exec()) as MobileRecordingExportJobEntity | null;

    await this.audit.record({
      tenantId,
      actorId: workerId,
      action: 'mobile.recordings.export_worker_completed',
      decision: job ? 'allow' : 'deny',
      reason: job ? undefined : 'recording_export_worker_lease_not_found',
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
      writeSource: 'topology-service',
      context: {
        jobId,
        recordingId,
      },
    });

    return { data: scrubWorkerExportJob(job) };
  }

  async failRecordingExport(input: RecordingExportFailInput) {
    const tenantId = requireString(input.tenantId, 'tenantId');
    const recordingId = requireString(input.recordingId, 'recordingId');
    const jobId = requireString(input.jobId, 'jobId');
    const workerId = requireString(input.workerId, 'workerId');
    const reason = sanitizeFailureReason(input.reason);
    const retryable = input.retryable === true || input.retryable === 'true';
    const retryAfterSeconds = clampPositiveInteger(input.retryAfterSeconds, 60, 10, 3600);
    const now = new Date();
    const existing = (await this.exportJobModel
      .findOne({ tenantId, recordingId, jobId, status: 'running', workerId })
      .lean()
      .exec()) as MobileRecordingExportJobEntity | null;
    const canRetry = existing
      ? retryable &&
        (existing.attemptCount ?? 0) < (existing.maxAttempts ?? 3) &&
        !isExpired(existing.expiresAt)
      : false;
    const nextStatus = canRetry ? 'queued' : 'failed';
    const job = (await this.exportJobModel
      .findOneAndUpdate(
        { tenantId, recordingId, jobId, status: 'running', workerId },
        {
          $set: {
            status: nextStatus,
            failedReason: reason,
            ...(canRetry
              ? { retryAfter: new Date(now.getTime() + retryAfterSeconds * 1000) }
              : { failedAt: now }),
          },
          $unset: {
            workerId: '',
            leaseUntil: '',
            exportObjectRef: '',
            ...(canRetry ? { failedAt: '' } : { retryAfter: '' }),
          },
        },
        { new: true },
      )
      .lean()
      .exec()) as MobileRecordingExportJobEntity | null;

    await this.audit.record({
      tenantId,
      actorId: workerId,
      action: 'mobile.recordings.export_worker_failed',
      decision: job ? 'allow' : 'deny',
      reason: job ? reason : 'recording_export_worker_lease_not_found',
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
      writeSource: 'topology-service',
      context: {
        jobId,
        recordingId,
        retryable,
        nextStatus: job?.status,
      },
    });

    return { data: scrubWorkerExportJob(job) };
  }
}

function isDuplicateKeyError(error: unknown) {
  return Boolean(
    error &&
      typeof error === 'object' &&
      'code' in error &&
      (error as { code?: unknown }).code === 11000,
  );
}
function requireString(value: unknown, field: string) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new BadRequestException(`${field} is required`);
  }
  return value.trim();
}

function normalizeDevice(input: DeviceInput) {
  const platform = requireString(input.platform, 'platform');
  if (platform !== 'ios' && platform !== 'android' && platform !== 'web') {
    throw new BadRequestException('platform must be ios|android|web');
  }
  return {
    deviceId: requireString(input.deviceId, 'deviceId'),
    platform,
    appVersion: requireString(input.appVersion, 'appVersion'),
    osVersion: typeof input.osVersion === 'string' && input.osVersion.trim()
      ? input.osVersion.trim()
      : undefined,
  };
}

function parseOptionalDate(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) {
    return undefined;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new BadRequestException('refreshExpiresAt must be an ISO date');
  }
  return date;
}

function isExpired(value: unknown) {
  return value instanceof Date && value.getTime() <= Date.now();
}

function clampLimit(value: unknown) {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : 50;
  if (!Number.isFinite(parsed)) {
    return 50;
  }
  return Math.max(1, Math.min(100, Math.floor(parsed)));
}

function clampPositiveInteger(
  value: unknown,
  fallback: number,
  minimum: number,
  maximum: number,
) {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.max(minimum, Math.min(maximum, Math.floor(parsed)));
}

function hashesEqual(left: string, right: string) {
  const leftBuffer = Buffer.from(left, 'hex');
  const rightBuffer = Buffer.from(right, 'hex');
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

function scrubSession(session: MobileSessionEntity | null) {
  if (!session) {
    return null;
  }
  return {
    tenantId: session.tenantId,
    principalSub: session.principalSub,
    sessionId: session.sessionId,
    deviceId: session.deviceId,
    platform: session.platform,
    appVersion: session.appVersion,
    osVersion: session.osVersion,
    refreshExpiresAt: session.refreshExpiresAt,
    revokedAt: session.revokedAt,
    lastSeenAt: session.lastSeenAt,
  };
}

function scrubDevice(row: unknown) {
  if (!row || typeof row !== 'object') {
    return null;
  }
  const record = row as Record<string, unknown>;
  return {
    deviceId: record.deviceId,
    tenantId: record.tenantId,
    principalSub: record.principalSub,
    platform: record.platform,
    appVersion: record.appVersion,
    osVersion: record.osVersion,
    lastSeenAt: record.lastSeenAt,
    disabledAt: record.disabledAt,
  };
}

function scrubPreference(row: unknown) {
  if (!row || typeof row !== 'object') {
    return {
      selectedSiteId: null,
      selectedFloorId: null,
      notificationPrefs: {},
    };
  }
  const record = row as Record<string, unknown>;
  return {
    selectedSiteId: stringOrNull(record.selectedSiteId),
    selectedFloorId: stringOrNull(record.selectedFloorId),
    notificationPrefs: safeObject(record.notificationPrefs),
    updatedAt: record.updatedAt,
  };
}

function scrubPin(row: unknown) {
  if (!row || typeof row !== 'object') {
    return null;
  }
  const record = row as Record<string, unknown>;
  return {
    targetType: record.targetType,
    targetId: record.targetId,
    displayOrder: typeof record.displayOrder === 'number' ? record.displayOrder : undefined,
    updatedAt: record.updatedAt,
  };
}

function scrubPushRecipient(row: unknown) {
  if (!row || typeof row !== 'object') {
    return null;
  }
  const record = row as Record<string, unknown>;
  return {
    tenantId: record.tenantId,
    principalSub: record.principalSub,
    deviceId: record.deviceId,
    platform: record.platform,
    encryptedPushToken: record.encryptedPushToken,
    lastSeenAt: record.lastSeenAt,
  };
}

function normalizePreferenceUpdate(input: MobilePreferenceInput) {
  const update: Record<string, unknown> = {};
  if (input.selectedSiteId !== undefined) {
    update.selectedSiteId = optionalString(input.selectedSiteId);
  }
  if (input.selectedFloorId !== undefined) {
    update.selectedFloorId = optionalString(input.selectedFloorId);
  }
  if (input.notificationPrefs !== undefined) {
    update.notificationPrefs = safeObject(input.notificationPrefs);
  }
  if (Object.keys(update).length === 0) {
    throw new BadRequestException('at least one mobile preference field is required');
  }
  return update;
}

function requirePinTargetType(value: unknown) {
  const targetType = optionalPinTargetType(value);
  if (!targetType) {
    throw new BadRequestException('targetType must be camera|site|floor|zone');
  }
  return targetType;
}

function optionalPinTargetType(value: unknown) {
  if (value === 'camera' || value === 'site' || value === 'floor' || value === 'zone') {
    return value;
  }
  return undefined;
}

function optionalDisplayOrder(value: unknown) {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new BadRequestException('displayOrder must be a number');
  }
  return Math.max(0, Math.min(10_000, Math.floor(parsed)));
}

function optionalString(value: unknown) {
  if (value === null || value === '') {
    return undefined;
  }
  if (typeof value !== 'string' || !value.trim() || value.length > 200) {
    throw new BadRequestException('mobile preference value must be a short string');
  }
  return value.trim();
}

function stringOrNull(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function safeObject(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  return value as Record<string, unknown>;
}

function scrubPushDeliveryJob(row: unknown) {
  if (!row || typeof row !== 'object') {
    return null;
  }
  const record = row as Record<string, unknown>;
  return {
    jobId: record.jobId,
    notificationId: record.notificationId,
    status: normalizePushDeliveryStatus(record.status),
    requestedAt: record.requestedAt,
    completedAt: record.completedAt,
    failedAt: record.failedAt,
    failedReason: record.failedReason,
    recipientCount: record.recipientCount,
    fcmCount: record.fcmCount,
    apnsCount: record.apnsCount,
    sentCount: record.sentCount,
    failedCount: record.failedCount,
  };
}

function scrubInternalPushDeliveryJob(row: unknown) {
  if (!row || typeof row !== 'object') {
    return null;
  }
  const record = row as Record<string, unknown>;
  return {
    tenantId: record.tenantId,
    principalSub: record.principalSub,
    jobId: record.jobId,
    notificationId: record.notificationId,
    status: normalizePushDeliveryStatus(record.status),
    attemptCount: record.attemptCount,
    maxAttempts: record.maxAttempts,
    leaseUntil: record.leaseUntil,
    retryAfter: record.retryAfter,
    requestedAt: record.requestedAt,
  };
}

function normalizePushDeliveryStatus(value: unknown) {
  return value === 'running' || value === 'completed' || value === 'failed'
    ? value
    : 'queued';
}

function safeCount(value: unknown) {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : 0;
  return Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : 0;
}

function normalizeNotificationIds(value: unknown) {
  const raw = Array.isArray(value) ? value : [];
  const ids = raw
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter(Boolean)
    .slice(0, 100);
  if (ids.length === 0) {
    throw new BadRequestException('notificationIds is required');
  }
  return Array.from(new Set(ids));
}

function parseCursorDate(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) {
    return undefined;
  }
  const date = new Date(Buffer.from(value, 'base64url').toString('utf8'));
  if (Number.isNaN(date.getTime())) {
    throw new BadRequestException('cursor is invalid');
  }
  return date;
}

function cursorFromDate(value: unknown) {
  const date =
    value instanceof Date
      ? value
      : typeof value === 'string'
        ? new Date(value)
        : undefined;
  if (!date || Number.isNaN(date.getTime())) {
    return null;
  }
  return Buffer.from(date.toISOString(), 'utf8').toString('base64url');
}

function scrubNotification(row: unknown) {
  if (!row || typeof row !== 'object') {
    return null;
  }
  const record = row as Record<string, unknown>;
  return {
    notificationId: record.notificationId,
    type: record.type,
    title: record.title,
    body: record.body,
    resourceType: record.resourceType,
    resourceId: record.resourceId,
    readAt: record.readAt,
    createdAt: record.createdAt,
    expiresAt: record.expiresAt,
  };
}

function object(value: unknown) {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function normalizeExportFormat(value: unknown): 'mp4' {
  if (value === undefined || value === null || value === '' || value === 'mp4') {
    return 'mp4';
  }
  throw new BadRequestException('format must be mp4');
}

function scrubExportJob(row: unknown) {
  if (!row || typeof row !== 'object') {
    return null;
  }
  const record = row as Record<string, unknown>;
  const status = normalizeExportStatus(record.status);
  return {
    jobId: record.jobId,
    recordingId: record.recordingId,
    cameraId: record.cameraId,
    status,
    progress: exportProgress(status),
    format: record.format,
    includeWatermark: record.includeWatermark,
    requestedAt: record.requestedAt,
    updatedAt: record.updatedAt,
    completedAt: record.completedAt,
    failedReason: record.failedReason,
    expiresAt: record.expiresAt,
  };
}

function scrubExportDownloadJob(row: unknown) {
  if (!row || typeof row !== 'object') {
    return null;
  }
  const record = row as Record<string, unknown>;
  const status = normalizeExportStatus(record.status);
  return {
    ...scrubExportJob(record),
    status,
    exportObjectRef:
      typeof record.exportObjectRef === 'string' ? record.exportObjectRef : undefined,
  };
}

function scrubWorkerExportJob(row: unknown) {
  if (!row || typeof row !== 'object') {
    return null;
  }
  const record = row as Record<string, unknown>;
  return {
    tenantId: record.tenantId,
    principalSub: record.principalSub,
    jobId: record.jobId,
    recordingId: record.recordingId,
    cameraId: record.cameraId,
    status: normalizeExportStatus(record.status),
    format: record.format,
    includeWatermark: record.includeWatermark,
    requestedAt: record.requestedAt,
    attemptCount: record.attemptCount,
    maxAttempts: record.maxAttempts,
    leaseUntil: record.leaseUntil,
    retryAfter: record.retryAfter,
    completedAt: record.completedAt,
    failedReason: record.failedReason,
    expiresAt: record.expiresAt,
  };
}

function normalizeExportStatus(value: unknown) {
  return value === 'running' ||
    value === 'completed' ||
    value === 'failed' ||
    value === 'expired'
    ? value
    : 'queued';
}

function exportProgress(status: ReturnType<typeof normalizeExportStatus>) {
  if (status === 'completed') return { phase: status, percent: 100 };
  if (status === 'failed' || status === 'expired') return { phase: status, percent: 100 };
  if (status === 'running') return { phase: status, percent: 50 };
  return { phase: 'queued', percent: 0 };
}

function sanitizeFailureReason(value: unknown) {
  const raw = typeof value === 'string' ? value.trim() : 'worker_failed';
  const cleaned = raw
    .replace(/gs:\/\/[^\s]+/gi, '[redacted-storage-ref]')
    .replace(/https?:\/\/[^\s]+/gi, '[redacted-url]')
    .replace(/\braw-[\w-]*token[\w-]*\b/gi, '[redacted-token]')
    .replace(/\b(?:bearer|refresh|push|stream|playback|export)-token[\w-]*\b/gi, '[redacted-token]')
    .replace(/[^\w .:-]+/g, '_')
    .slice(0, 160)
    .trim();
  return cleaned || 'worker_failed';
}

function requireTenantScopedGsRef(tenantId: string, value: string) {
  const match = value.match(/^gs:\/\/([^/]+)\/(.+)$/i);
  if (!match) {
    throw new BadRequestException('exportObjectRef must be a private gs:// object ref');
  }
  const bucket = match[1]?.trim();
  const objectKey = match[2]?.replace(/^\/+/, '').replace(/^\.[/\\]+/, '');
  if (!bucket || !objectKey || !objectKey.startsWith(`tenants/${tenantId}/`)) {
    throw new BadRequestException('exportObjectRef object key is outside tenant scope');
  }
  return `gs://${bucket}/${objectKey}`;
}
