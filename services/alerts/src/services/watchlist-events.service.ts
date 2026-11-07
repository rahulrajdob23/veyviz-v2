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
import {
  AlertWatchlistMatchRequestedV2Schema,
  watchlistClassificationHash,
  WatchlistClassificationReceiptSchema,
  watchlistClassificationOccurrenceId,watchlistReceiptHash,
  type AlertWatchlistMatchRequestedV2,
} from '../workflow/watchlist-match-projection.event';
import { errorMessage } from '../observability/alerts-log-safety';
import type { ConnectionOptions } from 'node:tls';
import { firstValueFrom, timeout } from 'rxjs';

type WatchlistIngestBody = AlertWatchlistMatchRequestedV2;
const issuedReceipts=new WeakMap<object,{tenantId:string;bodyHash:string;receiptHash:string}>();
/** Internal identity proof: only this service's authenticated response can be committed. */
export function isIssuedWatchlistReceipt(value:unknown,tenantId:string,bodyHash:string){
 if(!value||typeof value!=='object')return false;const issued=issuedReceipts.get(value);
 const parsed=WatchlistClassificationReceiptSchema.safeParse(value);
 return !!issued&&issued.tenantId===tenantId&&issued.bodyHash===bodyHash&&parsed.success&&parsed.data.tenantId===tenantId&&parsed.data.bodyHash===bodyHash&&watchlistClassificationHash(tenantId,parsed.data.classification)===bodyHash&&watchlistReceiptHash(parsed.data)===issued.receiptHash;
}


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
    if (!this.client)
      throw new Error('watchlist projection client unavailable');
    const internalToken = readInternalServiceToken();
    const event = AlertWatchlistMatchRequestedV2Schema.parse(body);
    const response = await firstValueFrom(
      this.client
        .send(
          { cmd: 'watchlist.ingest_alert_match' },
          { tenantId, internalToken, body: event },
        )
        .pipe(timeout(this.timeoutMs)),
    );
    if (!response || typeof response !== 'object')
      throw new Error('watchlist projection acknowledgement invalid');
    const ack = response as Record<string, unknown>;
    if (ack.accepted !== true || ack.sourceAlertId !== event.alertId) {
      const reason =
        ack.reasonCode === 'watchlist_projection_target_unavailable'
          ? 'watchlist_projection_target_unavailable'
          : 'watchlist_projection_acknowledgement_invalid';
      throw new Error(reason);
    }
    return ack;
  }
  /** Readback attests the persisted classification only, never a camera clock. */
  async readMatchedReceipt(tenantId:string,raw:unknown){
    if(!this.client||!tenantId.trim())throw new Error('watchlist_receipt_unavailable');
    const classification=AlertWatchlistMatchRequestedV2Schema.parse(raw);
    if(classification.decision!=='matched')throw new Error('watchlist_receipt_unavailable');
    const expectedHash=watchlistClassificationHash(tenantId,classification);
    const result=await firstValueFrom(this.client.send({cmd:'watchlist.match.receipt.read.v1'},
      {tenantId,internalToken:readInternalServiceToken(),body:{alertId:classification.alertId,cameraResourceId:classification.cameraResourceId,expectedHash}}).pipe(timeout(this.timeoutMs)));
    const receipt=WatchlistClassificationReceiptSchema.safeParse(result);
    if(!receipt.success||receipt.data.tenantId!==tenantId||receipt.data.bodyHash!==expectedHash||
      watchlistClassificationHash(tenantId,receipt.data.classification)!==expectedHash||
      receipt.data.classificationOccurrenceId!==undefined&&receipt.data.classificationOccurrenceId!==watchlistClassificationOccurrenceId(tenantId,classification.alertId,expectedHash))throw new Error('watchlist_receipt_unavailable');
    issuedReceipts.set(receipt.data,{tenantId,bodyHash:expectedHash,receiptHash:watchlistReceiptHash(receipt.data)});return receipt.data;
  }
  async listAlertMatchIds(tenantId: string, limit = 500): Promise<string[]> {
    if (!this.client)
      throw new Error('watchlist projection client unavailable');
    const response = await firstValueFrom(
      this.client
        .send(
          { cmd: 'watchlist.alert_match_ids' },
          { tenantId, internalToken: readInternalServiceToken(), limit },
        )
        .pipe(timeout(this.timeoutMs)),
    );
    const alertIds = (response as { alertIds?: unknown })?.alertIds;
    if (!Array.isArray(alertIds))
      throw new Error('watchlist reconciliation response invalid');
    return alertIds.filter(
      (value): value is string => typeof value === 'string' && value.length > 0,
    );
  }
  async resolveMatchThreshold(tenantId: string, personId: string) {
    if (!this.client) throw new Error('watchlist threshold client unavailable');
    const response = await firstValueFrom(
      this.client
        .send(
          { cmd: 'watchlist.match_threshold.resolve' },
          {
            tenantId,
            internalToken: readInternalServiceToken(),
            id: personId,
          },
        )
        .pipe(timeout(this.timeoutMs)),
    );
    if (!response || typeof response !== 'object') {
      throw new Error('watchlist threshold response invalid');
    }
    const result = response as {
      resolved?: boolean;
      thresholdApplied?: number | null;
      thresholdSource?: 'person' | 'global' | 'unknown';
      profileRevision?: number;
      reasonCode?: string;
    };
    if (
      result.resolved === true &&
      typeof result.thresholdApplied === 'number' &&
      (result.thresholdSource === 'person' ||
        result.thresholdSource === 'global')
    ) {
      return result;
    }
    return {
      resolved: false as const,
      thresholdApplied: null,
      thresholdSource: 'unknown' as const,
      reasonCode:
        result.reasonCode ?? 'watchlist_historical_threshold_unavailable',
    };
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
        `watchlist person policy lookup failed: ${errorMessage(error)}`,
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

function readInternalServiceToken() {
  const file = process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
  const token =
    file && existsSync(file)
      ? readFileSync(file, 'utf8').trim()
      : process.env.INTERNAL_SERVICE_TOKEN?.trim();
  if (!token)
    throw new Error(
      'INTERNAL_SERVICE_TOKEN is required to project watchlist matches.',
    );
  return token;
}
