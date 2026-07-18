import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import {
  ClientProxy,
  ClientProxyFactory,
  Transport,
} from '@nestjs/microservices';
import { existsSync, readFileSync } from 'node:fs';
import type { WatchlistPerson } from '@veyviz/shared';
import type { ConnectionOptions } from 'node:tls';
import { firstValueFrom, timeout } from 'rxjs';

type WatchlistIngestBody = {
  alertId: string;
  payload?: Record<string, unknown>;
  cameraId: string;
  ts: number;
};

@Injectable()
export class WatchlistEventsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WatchlistEventsService.name);
  private readonly host =
    process.env.WATCHLIST_SERVICE_HOST?.trim() || 'watchlist-service';
  private readonly port = Number(process.env.WATCHLIST_SERVICE_PORT ?? '7001');
  private readonly timeoutMs = Number(
    process.env.WATCHLIST_INGEST_TIMEOUT_MS ?? '1500',
  );
  private client: ClientProxy | null = null;

  onModuleInit() {
    this.client = ClientProxyFactory.create({
      transport: Transport.TCP,
      options: {
        host: this.host,
        port: this.port,
        tlsOptions: buildInternalServiceTlsOptions(this.host),
      },
    });
  }

  async onModuleDestroy() {
    if (!this.client) {
      return;
    }
    await this.client.close();
    this.client = null;
  }

  async ingestAlertMatch(tenantId: string, body: WatchlistIngestBody) {
    if (!this.client) {
      return;
    }

    const internalToken = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!internalToken) {
      this.logger.error(
        'INTERNAL_SERVICE_TOKEN is required to forward watchlist match events.',
      );
      return;
    }

    try {
      await firstValueFrom(
        this.client
          .send(
            { cmd: 'watchlist.ingest_alert_match' },
            {
              tenantId,
              internalToken,
              body,
            },
          )
          .pipe(timeout(this.timeoutMs)),
      );
    } catch (error) {
      this.logger.warn(
        `watchlist match ingest forward failed: ${(error as Error).message}`,
      );
    }
  }

  async getPerson(
    tenantId: string,
    id: string,
  ): Promise<WatchlistPerson | null> {
    if (!this.client) {
      return null;
    }

    const internalToken = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!internalToken) {
      this.logger.error(
        'INTERNAL_SERVICE_TOKEN is required to resolve watchlist policies.',
      );
      return null;
    }

    try {
      const result = await firstValueFrom(
        this.client
          .send(
            { cmd: 'watchlist.get' },
            {
              tenantId,
              internalToken,
              id,
            },
          )
          .pipe(timeout(this.timeoutMs)),
      );
      const response = result as
        | { data?: WatchlistPerson }
        | WatchlistPerson
        | null;
      const person =
        response && 'data' in response
          ? response.data
          : (response as WatchlistPerson | null);
      return person && typeof person === 'object' ? person : null;
    } catch (error) {
      this.logger.warn(
        `watchlist person policy lookup failed: ${(error as Error).message}`,
      );
      return null;
    }
  }
}

export function buildInternalServiceTlsOptions(
  servername: string,
): ConnectionOptions | undefined {
  if (!isWatchlistTlsEnabled()) {
    return undefined;
  }

  const caPath =
    process.env.INTERNAL_SERVICE_CA_CERT_FILE?.trim() ||
    '/run/internal-http-pki/internal-http-ca.crt';
  if (!existsSync(caPath)) {
    if (process.env.NODE_ENV === 'test') {
      return undefined;
    }
    throw new Error(
      `INTERNAL_SERVICE_CA_CERT_FILE is missing or unreadable: ${caPath}`,
    );
  }

  return {
    ca: [readFileSync(caPath)],
    minVersion: 'TLSv1.2',
    rejectUnauthorized: true,
    servername,
  };
}
function isWatchlistTlsEnabled() {
  const raw = readFirstTlsFlag([
    'WATCHLIST_SERVICE_TLS_ENABLED',
    'WATCHLIST_TLS_ENABLED',
    'INTERNAL_SERVICE_TLS_ENABLED',
  ]);
  return raw !== 'false' && raw !== '0' && raw !== 'off';
}

function readFirstTlsFlag(keys: string[]) {
  for (const key of keys) {
    const value = process.env[key]?.trim().toLowerCase();
    if (value) {
      return value;
    }
  }
  return 'true';
}
