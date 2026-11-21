import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  buildDeliveryIdempotencyKey,
  DeliveryProviderError,
  type DeliveryProviderAdapter,
} from '@veyviz/shared/dist/domain/delivery-outbox';
import { DeliveryOutboxService, matchesMobilePushDispatchJob, readMobilePushDispatchScope, type DurableAdapter } from './delivery-outbox.service';
import { MobilePushDeviceService } from './mobile-push-device.service';
import { IamRevocationClient } from './iam-revocation.client';
import { MobilePreferencesService } from './mobile-preferences.service';

type PushPayload = {
  tenantId: string;
  eventId: string;
  cameraId: string;
  registrationId: string;
  notificationId: string;
  ttl: number;
  dispatchScope?: 'ordinary' | 'restricted-trial';
  principalId?: string;
  sessionIdHash?: string;
  body?: never;
};

type ExpoPushPayload = {
  to: string;
  title: string;
  body: string;
  sound: 'default';
  channelId: 'veyviz-alerts';
  priority: 'high';
  ttl: number;
  data: { notificationId: string };
};

@Injectable()
export class MobilePushDeliveryService {
  private readonly logger = new Logger(MobilePushDeliveryService.name);
  private readonly adapter: DeliveryProviderAdapter<PushPayload> & Pick<DurableAdapter, 'sendWithJob'>;

  constructor(
    private readonly config: ConfigService,
    private readonly devices: MobilePushDeviceService,
    private readonly iamRevocations: IamRevocationClient,
    private readonly outbox: DeliveryOutboxService,
    private readonly preferences: MobilePreferencesService,
  ) {
    this.adapter = this.createExpoAdapter();
    this.outbox.registerAdapter(this.adapter);
  }

  // Only high and critical alerts are eligible for push, subject to recipient preferences.
  // Two neighbouring preferences are not consulted:
  // `lnprHits`/`systemUpdates` have no producer (alert facts are the only push source), and
  // `backgroundPush` means "deliver while the app is backgrounded", which is a client-side
  // condition the server cannot evaluate at enqueue time.
  async enqueueNotification(event: {
    tenantId: string;
    eventId: string;
    cameraId: string;
    notificationId: string;
    severity: string;
  }) {
    if (!this.enabled()) return { queued: 0 };
    const severity = typeof event.severity === 'string' ? event.severity.trim().toLowerCase() : '';
    if (severity !== 'high' && severity !== 'critical') return { queued: 0 };
    const tenantId = event.tenantId.trim();
    const cameraId = event.cameraId.trim();
    const eventId = event.eventId.trim();
    if (!tenantId || !cameraId || !eventId || !event.notificationId?.trim()) return { queued: 0 };
    const scope = readMobilePushDispatchScope();
    if (!scope) return { queued: 0 };
    const policy = scope.kind === 'ordinary' ? undefined : scope.policy;
    if (policy && (tenantId !== policy.tenantId || eventId !== policy.eventId || cameraId !== policy.cameraId ||
      (scope.kind === 'legacy' && event.notificationId !== scope.policy.notificationId))) return { queued: 0 };
    const recipients = await this.devices.recipientsForAlert(tenantId, cameraId, new Date(), policy?.registrationId);
    let queued = 0;
    await forEachBounded(recipients, this.enqueueConcurrency(), async (device) => {
      if (policy && (device.registrationId !== policy.registrationId || device.principalId !== policy.principalId)) return;
      if (
        !(await this.preferences.allowsCriticalAlert({
          tenantId,
          principalId: device.principalId,
        }))
      )
        return;
      const registrationId = device.registrationId;
      const target = scope.kind === 'ordinary' ? await this.devices.resolveDeliveryTarget({ tenantId, registrationId, cameraId }) : undefined;
      if (scope.kind === 'ordinary' && (!target?.pushToken || target.principalId !== device.principalId || !target.sessionIdHash)) return;
      await this.outbox.enqueueAndSend(
        {
          tenantId,
          sourceDomain: 'alerts',
          sourceId: eventId,
          recipient: registrationId,
          channel: 'push',
          provider: 'expo',
          idempotencyKey: buildDeliveryIdempotencyKey({
            tenantId,
            sourceDomain: 'alerts',
            sourceId: eventId,
            channel: 'push',
            recipient: registrationId,
          }),
          maxAttempts: 1,
          payload: {
            tenantId,
            eventId,
            cameraId,
            registrationId,
            notificationId: event.notificationId,
            ttl: 3_600,
            ...(scope.kind === 'legacy' ? {} : {
              dispatchScope: scope.kind,
              principalId: policy?.principalId ?? target!.principalId,
              sessionIdHash: policy?.sessionIdHash ?? target!.sessionIdHash,
            }),
          },
        },
        this.adapter,
      );
      queued += 1;
    });
    return { queued };
  }

  private enabled() {
    return (
      this.config.get<string>('MOBILE_PUSH_ENABLED')?.trim().toLowerCase() === 'true' &&
      this.config.get<string>('MOBILE_PUSH_PROVIDER_MODE')?.trim().toLowerCase() === 'expo'
    );
  }

  private createExpoAdapter(): DeliveryProviderAdapter<PushPayload> & Pick<DurableAdapter, 'sendWithJob'> {
    return {
      channel: 'push',
      provider: 'expo',
      send: async () => {
        throw new DeliveryProviderError('Mobile push requires verified durable job identity', { retryable: false });
      },
      sendWithJob: async (rawPayload, job) => {
        const payload = rawPayload as PushPayload;
        if (rawPayload !== job.payload || !matchesMobilePushDispatchJob(job) || job.attemptCount !== 1 || job.status !== 'sending' || job.providerAcceptanceState !== 'pending' || !job._id || !job.claimToken || !future(job.claimExpiresAt) || !future(job.expiresAt)) {
          throw new DeliveryProviderError('Mobile push trial job identity is not authorized', { retryable: false });
        }
        if (!this.enabled()) {
          throw new DeliveryProviderError('Mobile push delivery is disabled', { retryable: false });
        }
        const target = await this.devices.resolveDeliveryTarget({
          tenantId: payload.tenantId,
          registrationId: payload.registrationId,
          cameraId: payload.cameraId,
        });
        const scope = readMobilePushDispatchScope();
        const binding = scope?.kind === 'legacy' ? scope.policy : payload;
        if (!target?.pushToken || !scope || !binding || (scope.kind !== 'ordinary' && target.platform !== 'android') || target.sessionIdHash !== binding.sessionIdHash || target.principalId !== binding.principalId) {
          throw new DeliveryProviderError('Mobile push registration is no longer authorized', {
            retryable: false,
          });
        }
        let authorization: { revoked: boolean; allowed: boolean };
        try {
          authorization = await this.iamRevocations.authorizeAlertPush({
            tenantId: payload.tenantId,
            principalId: target.principalId,
            sessionIdHash: target.sessionIdHash,
            cameraId: payload.cameraId,
          });
        } catch {
          throw new DeliveryProviderError('Mobile push authorization is temporarily unavailable', {
            retryable: true,
          });
        }
        if (authorization.revoked || !authorization.allowed) {
          await this.devices.revokeRegistration({
            tenantId: payload.tenantId,
            registrationId: payload.registrationId,
          });
          throw new DeliveryProviderError(
            authorization.revoked
              ? 'Mobile push session has been revoked'
              : 'Mobile push permission has been removed',
            { retryable: false },
          );
        }
        const preferenceAllowed = await this.preferences.allowsCriticalAlert({ tenantId: payload.tenantId, principalId: target.principalId });
        const finalTarget = await this.devices.resolveDeliveryTarget({
          tenantId: payload.tenantId,
          registrationId: payload.registrationId,
          cameraId: payload.cameraId,
        });
        if (!this.enabled() || !matchesMobilePushDispatchJob(job) || !preferenceAllowed ||
          finalTarget?.principalId !== target.principalId || finalTarget?.sessionIdHash !== target.sessionIdHash ||
          finalTarget?.pushToken !== target.pushToken || finalTarget?.platform !== target.platform ||
          !future(job.claimExpiresAt) || !future(job.expiresAt)) {
          throw new DeliveryProviderError('Mobile push trial expired before provider submission', { retryable: false });
        }
        const providerPayload: ExpoPushPayload = {
          to: target.pushToken,
          title: 'Veyviz security alert',
          body: 'A security alert requires review.',
          sound: 'default',
          channelId: 'veyviz-alerts',
          priority: 'high',
          ttl: payload.ttl,
          data: { notificationId: payload.notificationId },
        };
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), this.timeoutMs());
        try {
          const response = await fetch('https://exp.host/--/api/v2/push/send', {
            method: 'POST',
            redirect: 'error',
            signal: controller.signal,
            headers: {
              Accept: 'application/json',
              'Content-Type': 'application/json',
              'Accept-Encoding': 'gzip, deflate',
            },
            body: JSON.stringify(providerPayload),
          });
          const contentLength = Number(response.headers.get('content-length') ?? 0);
          if (contentLength > 64 * 1024) {
            throw new DeliveryProviderError('Push provider response too large', {
              retryable: true,
            });
          }
          const raw = await response.text();
          if (raw.length > 64 * 1024) {
            throw new DeliveryProviderError('Push provider response too large', {
              retryable: true,
            });
          }
          const result = safeJson(raw);
          if (!response.ok) {
            throw new DeliveryProviderError(`Push provider rejected request (${response.status})`, {
              retryable:
                response.status === 408 || response.status === 429 || response.status >= 500,
            });
          }
          const ticket =
            result && typeof result.data === 'object' && !Array.isArray(result.data)
              ? (result.data as Record<string, unknown>)
              : undefined;
          if (ticket?.status === 'error') {
            const details =
              ticket.details && typeof ticket.details === 'object'
                ? (ticket.details as Record<string, unknown>)
                : {};
            if (details.error === 'DeviceNotRegistered') {
              await this.devices.revokeRegistration({
                tenantId: payload.tenantId,
                registrationId: payload.registrationId,
              });
            }
            throw new DeliveryProviderError('Push provider rejected device ticket', {
              retryable:
                details.error !== 'DeviceNotRegistered' && details.error !== 'MessageTooBig',
            });
          }
          if (ticket?.status !== 'ok') {
            throw new DeliveryProviderError('Push provider returned an invalid ticket', {
              retryable: true,
            });
          }
          return {
            providerMessageId: typeof ticket.id === 'string' ? ticket.id : undefined,
          };
        } catch (error) {
          if (error instanceof DeliveryProviderError) {
            throw new DeliveryProviderError(error.message, {
              retryable: error.retryable,
              acceptanceIndeterminate: error.retryable,
            });
          }
          if ((error as { name?: string })?.name === 'AbortError') {
            throw new DeliveryProviderError('Push provider timeout', {
              retryable: true,
              acceptanceIndeterminate: true,
            });
          }
          this.logger.warn('Push provider transport failed');
          throw new DeliveryProviderError('Push provider transport failed', {
            retryable: true,
            acceptanceIndeterminate: true,
          });
        } finally {
          clearTimeout(timeout);
        }
      },
    };
  }

  private timeoutMs() {
    const value = Number(this.config.get<string>('MOBILE_PUSH_PROVIDER_TIMEOUT_MS') ?? 5_000);
    return Number.isFinite(value) && value >= 1_000 && value <= 15_000 ? value : 5_000;
  }

  private enqueueConcurrency() {
    const value = Number(this.config.get<string>('MOBILE_PUSH_ENQUEUE_CONCURRENCY') ?? 20);
    return Number.isFinite(value) && value >= 1 && value <= 100 ? Math.floor(value) : 20;
  }
}

async function forEachBounded<T>(
  values: T[],
  concurrency: number,
  operation: (value: T) => Promise<void>,
) {
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, values.length) }, async () => {
    while (cursor < values.length) {
      const value = values[cursor];
      cursor += 1;
      await operation(value);
    }
  });
  await Promise.all(workers);
}

function future(value: Date | string | undefined) {
  const time = value === undefined ? NaN : new Date(value).getTime();
  return Number.isFinite(time) && time > Date.now();
}

function safeJson(value: string): Record<string, unknown> | undefined {
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}
