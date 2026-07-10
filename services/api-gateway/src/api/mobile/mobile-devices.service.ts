import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { createCipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import {
  sendNestTcpInternalRpc,
  SINGLE_TRANSIENT_TCP_RETRY,
} from '../../common/internal-rpc-client';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import type { RequestUser } from '../../auth/types';
import { MobileOperationsService } from './mobile-operations.service';

type RequestContext = {
  requestId?: string;
  sourceIp?: string;
  userAgent?: string;
};

@Injectable()
export class MobileDevicesService {
  private readonly topologyClient: ClientProxy;

  constructor(private readonly mobileOps: MobileOperationsService) {
    this.topologyClient = createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
      defaultHost: 'topology-service',
    });
  }

  async registerDevice(
    tenantId: string,
    body: Record<string, unknown>,
    user?: RequestUser,
    context: RequestContext = {},
  ) {
    const principalSub = requirePrincipal(user);
    const deviceId = requireString(body.deviceId, 'deviceId');
    const pushTokenHash =
      typeof body.pushToken === 'string' && body.pushToken.trim()
        ? this.hashPushToken(body.pushToken)
        : undefined;
    const encryptedPushToken =
      typeof body.pushToken === 'string' && body.pushToken.trim()
        ? this.encryptPushToken(body.pushToken)
        : undefined;
    const result = await this.sendTopology('mobile.device.register', tenantId, {
      requestId: context.requestId,
      sourceIp: context.sourceIp,
      userAgent: context.userAgent,
      body: {
        principalSub,
        device: {
          deviceId,
          platform: body.platform,
          appVersion: body.appVersion,
          osVersion: body.osVersion,
          pushTokenHash,
          encryptedPushToken,
        },
      },
    });
    return { data: scrubDevice((result as { data?: unknown }).data), meta: {} };
  }

  async listDevices(
    tenantId: string,
    user?: RequestUser,
    limit?: unknown,
    context: RequestContext = {},
  ) {
    const principalSub = requirePrincipal(user);
    const result = await this.sendTopology('mobile.devices.list', tenantId, {
      requestId: context.requestId,
      sourceIp: context.sourceIp,
      userAgent: context.userAgent,
      query: { principalSub, limit: clampMobileListLimit(limit, 25) },
    });
    const rows = Array.isArray((result as { data?: unknown }).data)
      ? ((result as { data: unknown[] }).data)
      : [];
    return { data: rows.map(scrubDevice), meta: { count: rows.length } };
  }

  async unregisterDevice(
    tenantId: string,
    deviceId: string,
    user?: RequestUser,
    context: RequestContext = {},
  ) {
    const principalSub = requirePrincipal(user);
    const result = await this.sendTopology('mobile.device.unregister', tenantId, {
      id: deviceId,
      requestId: context.requestId,
      sourceIp: context.sourceIp,
      userAgent: context.userAgent,
      body: { principalSub },
    });
    return { data: scrubDeviceUnregister((result as { data?: unknown }).data), meta: {} };
  }

  async listNotifications(
    tenantId: string,
    query: Record<string, unknown>,
    user?: RequestUser,
    context: RequestContext = {},
  ) {
    const principalSub = requirePrincipal(user);
    const result = await this.sendTopology('mobile.notifications.list', tenantId, {
      requestId: context.requestId,
      sourceIp: context.sourceIp,
      userAgent: context.userAgent,
      query: {
        principalSub,
        limit: clampMobileListLimit(query.limit, 25),
        cursor: query.cursor,
        unreadOnly: query.unreadOnly,
      },
    });
    const rows = Array.isArray((result as { data?: unknown }).data)
      ? ((result as { data: unknown[] }).data)
      : [];
    const visible: Array<ReturnType<typeof scrubNotification>> = [];
    for (const row of rows) {
      if (await this.canAccessNotificationResource(row, tenantId, user, context.sourceIp)) {
        visible.push(scrubNotification(row));
      }
    }
    const meta = object((result as { meta?: unknown }).meta);
    return {
      data: visible,
      meta: {
        ...meta,
        count: visible.length,
      },
    };
  }

  async markNotificationsRead(
    tenantId: string,
    body: Record<string, unknown>,
    user?: RequestUser,
    context: RequestContext = {},
  ) {
    const principalSub = requirePrincipal(user);
    const notificationIds = Array.isArray(body.notificationIds)
      ? body.notificationIds
      : [];
    const result = await this.sendTopology('mobile.notifications.read', tenantId, {
      requestId: context.requestId,
      sourceIp: context.sourceIp,
      userAgent: context.userAgent,
      body: {
        principalSub,
        notificationIds,
      },
    });
    return {
      data: scrubNotificationReadResult((result as { data?: unknown }).data),
      meta: {
        action: 'notifications_marked_read',
      },
    };
  }

  async resolveNotification(
    tenantId: string,
    body: Record<string, unknown>,
    user?: RequestUser,
    context: RequestContext = {},
  ) {
    const principalSub = requirePrincipal(user);
    const notificationId = requireString(body.notificationId, 'notificationId');
    const result = await this.sendTopology('mobile.notification.get', tenantId, {
      id: notificationId,
      requestId: context.requestId,
      sourceIp: context.sourceIp,
      userAgent: context.userAgent,
      query: { principalSub },
    });
    const notification = (result as { data?: unknown }).data;
    if (!notification || !(await this.canAccessNotificationResource(notification, tenantId, user, context.sourceIp))) {
      return {
        data: null,
        error: {
          code: 'MOBILE_PERMISSION_DENIED',
          message: 'Notification is not available for this user.',
          retryable: false,
        },
        meta: {},
      };
    }
    return {
      data: {
        notification: scrubNotification(notification),
        target: notificationTarget(notification),
      },
      meta: {
        action: 'notification_resolved',
      },
    };
  }

  private async canAccessNotificationResource(
    row: unknown,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const notification = object(row);
    const resourceType = stringValue(notification.resourceType);
    const resourceId = stringValue(notification.resourceId);
    if (!resourceType && !resourceId) {
      return true;
    }
    if (!resourceType || !resourceId) {
      return false;
    }
    try {
      if (resourceType === 'alert') {
        return Boolean((await this.mobileOps.alertDetail(resourceId, tenantId, user, sourceIp)).data);
      }
      if (resourceType === 'camera') {
        return Boolean((await this.mobileOps.cameraDetail(resourceId, tenantId, user, sourceIp)).data);
      }
      if (resourceType === 'recording') {
        return Boolean((await this.mobileOps.recordingDetail(resourceId, tenantId, user, sourceIp)).data);
      }
      if (resourceType === 'lnpr') {
        return Boolean((await this.mobileOps.lnprVisitDetail(resourceId, tenantId, user, sourceIp)).data);
      }
      return false;
    } catch {
      return false;
    }
  }

  private async sendTopology(
    command: string,
    tenantId: string,
    payload: Record<string, unknown>,
  ) {
    const internalToken = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!internalToken) {
      throw new ServiceUnavailableException(
        'INTERNAL_SERVICE_TOKEN is required for mobile device calls',
      );
    }
    return sendNestTcpInternalRpc(
      this.topologyClient,
      {
        tenantId,
        command,
        payload: { ...payload, tenantId, internalToken },
      },
      SINGLE_TRANSIENT_TCP_RETRY,
    );
  }

  private hashPushToken(pushToken: string) {
    const secret =
      process.env.MOBILE_PUSH_TOKEN_HASH_SECRET?.trim() ||
      process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!secret) {
      throw new ServiceUnavailableException('mobile push token hash secret is not configured');
    }
    return createHmac('sha256', secret).update(pushToken).digest('hex');
  }

  private encryptPushToken(pushToken: string) {
    const secret = process.env.MOBILE_PUSH_TOKEN_ENCRYPTION_SECRET?.trim();
    if (!secret) {
      throw new ServiceUnavailableException(
        'mobile push token encryption secret is not configured',
      );
    }
    const key = createHash('sha256').update(secret).digest();
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([
      cipher.update(pushToken, 'utf8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    return [
      'v1',
      iv.toString('base64url'),
      tag.toString('base64url'),
      ciphertext.toString('base64url'),
    ].join(':');
  }
}

function requirePrincipal(user?: RequestUser) {
  const principalSub = user?.sub?.trim();
  if (!principalSub) {
    throw new ServiceUnavailableException('authenticated mobile principal is required');
  }
  return principalSub;
}

function requireString(value: unknown, field: string) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new ServiceUnavailableException(`${field} is required`);
  }
  return value.trim();
}

function scrubDevice(row: unknown) {
  const record = row && typeof row === 'object' ? (row as Record<string, unknown>) : {};
  return {
    deviceId: record.deviceId,
    platform: record.platform,
    appVersion: record.appVersion,
    osVersion: record.osVersion,
    lastSeenAt: record.lastSeenAt,
    disabledAt: record.disabledAt,
  };
}

function scrubDeviceUnregister(row: unknown) {
  const record = object(row);
  return {
    unregistered: record.unregistered,
    revokedSessions: record.revokedSessions,
  };
}

function scrubNotificationReadResult(row: unknown) {
  const record = object(row);
  return {
    notificationIds: stringArray(record.notificationIds),
    modifiedCount: numberValue(record.modifiedCount),
    readCount: numberValue(record.readCount),
  };
}

function scrubNotification(row: unknown) {
  const record = object(row);
  const resourceType = stringValue(record.resourceType);
  return {
    notificationId: record.notificationId,
    type: stringValue(record.type),
    title: safeNotificationText(record.title, resourceType, 'Mobile notification'),
    body: safeNotificationText(record.body, resourceType, undefined),
    resourceType,
    resourceId: record.resourceId,
    readAt: record.readAt,
    createdAt: record.createdAt,
    expiresAt: record.expiresAt,
  };
}

function notificationTarget(row: unknown) {
  const record = object(row);
  const resourceType = stringValue(record.resourceType);
  const resourceId = stringValue(record.resourceId);
  if (!resourceType || !resourceId) {
    return null;
  }
  return {
    resourceType,
    resourceId,
  };
}

function object(value: unknown) {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function stringValue(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function numberValue(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function stringArray(value: unknown) {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : undefined;
}

function clampMobileListLimit(value: unknown, fallback: number) {
  const parsed =
    typeof value === 'number'
      ? value
      : typeof value === 'string'
        ? Number(value)
        : fallback;
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.max(1, Math.min(100, Math.floor(parsed)));
}

function safeNotificationText(
  value: unknown,
  resourceType: string | undefined,
  fallback: string | undefined,
) {
  const text = stringValue(value);
  if (!text) {
    return fallback;
  }
  if (resourceType === 'lnpr') {
    return fallback ?? undefined;
  }
  if (/https?:\/\/|\/web-api\/|rtsp:\/\/|mediamtx|storage\.googleapis|signedUrl|bucket/i.test(text)) {
    return fallback ?? undefined;
  }
  return text;
}
