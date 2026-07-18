import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import type { ClientProxy } from '@nestjs/microservices';
import {
  MOBILE_EXPERIENCE_INTERNAL_COMMANDS,
  parseApiGatewayCommandPayload,
  type MobileNotificationSourceEvent,
} from '@veyviz/contracts';
import { existsSync, readFileSync } from 'node:fs';
import { firstValueFrom, timeout } from 'rxjs';
import { createInternalTcpClient } from '../common/internal-tcp-client';

export type MobileNotificationProjectionAcknowledgement = {
  accepted: true;
  notificationId: string;
  sourceEventId: string;
};

@Injectable()
export class MobileExperienceProjectionClient implements OnModuleDestroy {
  private readonly client: ClientProxy = createInternalTcpClient({
    hostEnvKeys: ['MOBILE_EXPERIENCE_SERVICE_HOST', 'MOBILE_EXPERIENCE_HOST'],
    portEnvKeys: ['MOBILE_EXPERIENCE_SERVICE_PORT', 'MOBILE_EXPERIENCE_PORT'],
    defaultHost: 'mobile-experience-service',
    defaultPort: 7001,
    tlsServername: 'mobile-experience-service',
    tlsEnabledEnvKeys: [
      'MOBILE_EXPERIENCE_SERVICE_TLS_ENABLED',
      'MOBILE_EXPERIENCE_TLS_ENABLED',
    ],
  });

  async onModuleDestroy() {
    await Promise.resolve(this.client.close()).catch(() => undefined);
  }

  async ingestAlertCreated(
    tenantId: string,
    event: MobileNotificationSourceEvent,
  ): Promise<MobileNotificationProjectionAcknowledgement> {
    const message = parseApiGatewayCommandPayload(
      MOBILE_EXPERIENCE_INTERNAL_COMMANDS.notificationsIngest,
      {
        internalToken: readMobileExperienceToken(),
        tenantId: required(tenantId, 'tenantId'),
        event,
      },
    );
    const response = await firstValueFrom(
      this.client
        .send<unknown>(
          { cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.notificationsIngest },
          message,
        )
        .pipe(timeout(readTimeoutMs())),
    );
    return acknowledged(response, event.eventId);
  }
}

function acknowledged(
  value: unknown,
  sourceEventId: string,
): MobileNotificationProjectionAcknowledgement {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(
      'mobile-experience notification ingest acknowledgement is invalid',
    );
  }
  const response = value as Record<string, unknown>;
  const notificationId = required(response.notificationId, 'notificationId');
  if (
    response.accepted !== true ||
    response.sourceEventId !== sourceEventId ||
    notificationId.length > 200
  ) {
    throw new Error(
      'mobile-experience notification ingest acknowledgement is invalid',
    );
  }
  return { accepted: true, notificationId, sourceEventId };
}

function readMobileExperienceToken() {
  const filePath =
    process.env.MOBILE_EXPERIENCE_INTERNAL_SERVICE_TOKEN_FILE?.trim() ||
    process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
  const token = filePath
    ? existsSync(filePath)
      ? readFileSync(filePath, 'utf8').trim()
      : ''
    : process.env.MOBILE_EXPERIENCE_INTERNAL_SERVICE_TOKEN?.trim() ||
      process.env.INTERNAL_SERVICE_TOKEN?.trim();
  if (!token) {
    throw new Error(
      'INTERNAL_SERVICE_TOKEN is required for mobile-experience calls.',
    );
  }
  return token;
}

function readTimeoutMs() {
  const parsed = Number(process.env.MOBILE_EXPERIENCE_RPC_TIMEOUT_MS ?? 5_000);
  return Number.isFinite(parsed) && parsed >= 250 && parsed <= 30_000
    ? Math.floor(parsed)
    : 5_000;
}

function required(value: unknown, field: string) {
  const normalized = typeof value === 'string' ? value.trim() : '';
  if (!normalized) throw new Error(field + ' is required');
  return normalized;
}
