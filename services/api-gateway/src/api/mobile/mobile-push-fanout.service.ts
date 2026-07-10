import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { createDecipheriv, createHash } from 'node:crypto';
import {
  sendNestTcpInternalRpc,
  SINGLE_TRANSIENT_TCP_RETRY,
} from '../../common/internal-rpc-client';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { getMobilePushFanoutReadiness } from './mobile-push-fanout-readiness';
import { createMobilePushProviderSenderFromEnv } from './mobile-push-provider-sender';

type FanoutContext = {
  requestId?: string;
  sourceIp?: string;
  userAgent?: string;
};

type PushProvider = 'fcm' | 'apns';

type PushRecipient = {
  deviceId?: unknown;
  platform?: unknown;
  encryptedPushToken?: unknown;
};

type PushSender = {
  send(input: {
    provider: PushProvider;
    token: string;
    payload: {
      title?: string;
      body?: string;
      data: Record<string, string>;
    };
  }): Promise<void>;
};

type FanoutCounts = Record<PushProvider, number> & {
  skipped: number;
  failed: number;
};

@Injectable()
export class MobilePushFanoutService {
  private readonly topologyClient: ClientProxy;
  private sender?: PushSender;

  constructor() {
    this.topologyClient = createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
      defaultHost: 'topology-service',
    });
  }

  setSenderForTests(sender: PushSender) {
    this.sender = sender;
  }

  async planNotificationFanout(
    tenantId: string,
    notificationId: string,
    context: FanoutContext = {},
  ) {
    const readiness = getMobilePushFanoutReadiness();
    if (!readiness.fanoutReady) {
      return {
        data: {
          notificationId,
          dryRun: true,
          ready: false,
          providers: { fcm: 0, apns: 0 },
          recipientCount: 0,
          blockers: readiness.blockers,
        },
        meta: { action: 'mobile_push_fanout_planned' },
      };
    }

    const result = await this.sendTopology('mobile.push.recipients.list', tenantId, {
      id: notificationId,
      requestId: context.requestId,
      sourceIp: context.sourceIp,
      userAgent: context.userAgent,
    });
    const data = object((result as { data?: unknown }).data);
    const notification = object(data.notification);
    const recipients = Array.isArray(data.recipients) ? data.recipients : [];
    const counts = await this.dispatchRecipients(notification, recipients, readiness);

    return {
      data: {
        notificationId,
        dryRun: !this.sender,
        ready: true,
        providers: { fcm: counts.fcm, apns: counts.apns },
        recipientCount: counts.fcm + counts.apns,
        failedCount: counts.failed,
        skippedCount: counts.skipped,
        notification: safeNotification(notification),
      },
      meta: { action: 'mobile_push_fanout_planned' },
    };
  }

  async requestNotificationDelivery(
    tenantId: string,
    notificationId: string,
    idempotencyKey: string,
    context: FanoutContext = {},
  ) {
    const readiness = getMobilePushFanoutReadiness();
    if (!readiness.fanoutReady) {
      return {
        data: null,
        error: {
          code: 'MOBILE_ACTION_BACKEND_PENDING',
          message: 'Mobile push fanout is not ready.',
          retryable: false,
        },
        meta: { blockers: readiness.blockers },
      };
    }
    return this.sendTopology('mobile.push.delivery.request', tenantId, {
      id: notificationId,
      requestId: context.requestId,
      sourceIp: context.sourceIp,
      userAgent: context.userAgent,
      body: { idempotencyKey },
    });
  }

  async processNextDelivery(workerId: string, context: FanoutContext = {}) {
    const readiness = getMobilePushFanoutReadiness();
    if (!readiness.fanoutReady) {
      return {
        data: null,
        error: {
          code: 'MOBILE_ACTION_BACKEND_PENDING',
          message: 'Mobile push fanout is not ready.',
          retryable: false,
        },
        meta: { blockers: readiness.blockers },
      };
    }
    if (!this.sender) {
      return {
        data: null,
        error: {
          code: 'MOBILE_ACTION_BACKEND_PENDING',
          message: 'Mobile push sender is not configured.',
          retryable: false,
        },
        meta: { blockers: ['push_sender_not_configured'] },
      };
    }
    const claim = await this.sendTopology('mobile.push.delivery.claim', 'system', {
      requestId: context.requestId,
      sourceIp: context.sourceIp,
      userAgent: context.userAgent,
      body: { workerId },
    });
    const claimed = object((claim as { data?: unknown }).data);
    const job = object(claimed.job);
    const tenantId = stringValue(job.tenantId);
    const jobId = stringValue(job.jobId);
    if (!tenantId || !jobId) {
      return { data: null, meta: { action: 'mobile_push_delivery_idle' } };
    }
    const notification = object(claimed.notification);
    const recipients = Array.isArray(claimed.recipients) ? claimed.recipients : [];
    const counts = await this.dispatchRecipients(notification, recipients, readiness);
    const success = counts.failed === 0;
    await this.sendTopology(
      success ? 'mobile.push.delivery.complete' : 'mobile.push.delivery.fail',
      tenantId,
      {
        id: jobId,
        requestId: context.requestId,
        sourceIp: context.sourceIp,
        userAgent: context.userAgent,
        body: success
          ? {
              workerId,
              recipientCount: counts.fcm + counts.apns + counts.failed,
              fcmCount: counts.fcm,
              apnsCount: counts.apns,
              sentCount: counts.fcm + counts.apns,
              failedCount: counts.failed,
            }
          : {
              workerId,
              reason: 'mobile_push_delivery_failed',
              retryable: true,
              retryAfterSeconds: 60,
            },
      },
    );
    return {
      data: {
        jobId,
        providers: { fcm: counts.fcm, apns: counts.apns },
        failedCount: counts.failed,
        skippedCount: counts.skipped,
      },
      meta: { action: 'mobile_push_delivery_processed' },
    };
  }

  private async dispatchRecipients(
    notification: Record<string, unknown>,
    recipients: unknown[],
    readiness: ReturnType<typeof getMobilePushFanoutReadiness>,
  ): Promise<FanoutCounts> {
    const payload = buildPayload(notification);
    const counts: FanoutCounts = { fcm: 0, apns: 0, skipped: 0, failed: 0 };
    for (const row of recipients) {
      const recipient = object(row) as PushRecipient;
      const provider = providerForPlatform(recipient.platform);
      const encryptedPushToken =
        typeof recipient.encryptedPushToken === 'string'
          ? recipient.encryptedPushToken
          : undefined;
      if (!provider || !encryptedPushToken || !readiness.providers[provider].configured) {
        counts.skipped += 1;
        continue;
      }
      try {
        const token = decryptPushToken(encryptedPushToken);
        if (this.sender) {
          await this.sender.send({ provider, token, payload });
        }
        counts[provider] += 1;
      } catch {
        counts.failed += 1;
      }
    }
    return counts;
  }

  private async sendTopology(
    command: string,
    tenantId: string,
    payload: Record<string, unknown>,
  ) {
    const internalToken = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!internalToken) {
      throw new ServiceUnavailableException(
        'INTERNAL_SERVICE_TOKEN is required for mobile push fanout',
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
}

function decryptPushToken(encrypted: string) {
  const secret = process.env.MOBILE_PUSH_TOKEN_ENCRYPTION_SECRET?.trim();
  if (!secret) {
    throw new ServiceUnavailableException(
      'mobile push token encryption secret is not configured',
    );
  }
  const [version, iv, tag, ciphertext] = encrypted.split(':');
  if (version !== 'v1' || !iv || !tag || !ciphertext) {
    throw new ServiceUnavailableException('mobile push token ciphertext is invalid');
  }
  const key = createHash('sha256').update(secret).digest();
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertext, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}

function providerForPlatform(platform: unknown): PushProvider | undefined {
  if (platform === 'android') return 'fcm';
  if (platform === 'ios') return 'apns';
  return undefined;
}

function buildPayload(notification: Record<string, unknown>) {
  return {
    title: stringValue(notification.title),
    body: stringValue(notification.body),
    data: {
      notificationId: stringValue(notification.notificationId) ?? '',
      type: stringValue(notification.type) ?? '',
      resourceType: stringValue(notification.resourceType) ?? '',
      resourceId: stringValue(notification.resourceId) ?? '',
    },
  };
}

function safeNotification(notification: Record<string, unknown>) {
  return {
    notificationId: stringValue(notification.notificationId),
    type: stringValue(notification.type),
    title: stringValue(notification.title),
    body: stringValue(notification.body),
    resourceType: stringValue(notification.resourceType),
    resourceId: stringValue(notification.resourceId),
  };
}

function object(value: unknown) {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function stringValue(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}
