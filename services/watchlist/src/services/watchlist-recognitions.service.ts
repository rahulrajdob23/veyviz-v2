import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { firstValueFrom, timeout } from 'rxjs';
import type { Model } from 'mongoose';
import { WATCHLIST_RECOGNITION_ALERT_PREFIX, type WatchlistRecognition } from '@veyviz/contracts/dist/watchlist-recognition-v1';
import { startAdaptivePoller } from '@veyviz/shared/dist/domain/adaptive-poller';
import { resolveSecretEnvValue } from '@veyviz/shared/dist/config/secret-env';
import type { WatchlistMatch } from '@veyviz/shared';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { WatchlistMatchEntity } from '../models/watchlist-match.model';
import { WatchlistPersonEntity } from '../models/watchlist-person.model';

// Replay outside the live window is still recorded. It must not page someone about old footage.
const LIVE_WINDOW_MS = 5 * 60_000;
type Camera = { id: string; tenantId: string; name?: string; siteId?: string; agentId?: string; permitted?: boolean };
type AlertResult = { id?: string; suppressed?: boolean; reason?: string };

@Injectable()
export class WatchlistRecognitionsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WatchlistRecognitionsService.name);
  private readonly alerts = createInternalTcpClient({
    hostEnvKeys: ['ALERTS_SERVICE_HOST'], portEnvKeys: ['ALERTS_SERVICE_PORT'], defaultHost: 'alerts-service',
  });
  private poller?: ReturnType<typeof startAdaptivePoller>;

  constructor(
    @InjectModel(WatchlistMatchEntity.name) private readonly matches: Model<WatchlistMatchEntity>,
    @InjectModel(WatchlistPersonEntity.name) private readonly people: Model<WatchlistPersonEntity>,
  ) {}

  onModuleInit() {
    this.poller = startAdaptivePoller({ activeIntervalMs: 1_000, maxIdleIntervalMs: 10_000 }, async () => {
      try {
        return await this.dispatchNext();
      } catch {
        this.logger.warn('Watchlist recognition alert decision pending retry');
        return false;
      }
    });
  }

  onModuleDestroy() {
    this.poller?.stop();
    this.alerts.close();
  }

  async save(input: WatchlistRecognition, camera: Camera) {
    const { tenantId, recognitionId, personId, registryId } = input;
    if (camera.id !== registryId || camera.tenantId !== tenantId || !camera.siteId || !camera.agentId || camera.permitted === false)
      throw new ForbiddenException('Watchlist camera access denied');
    const occurredAt = new Date(input.observedAt);
    const savedAt = new Date();
    if (occurredAt.getTime() > savedAt.getTime() + 120_000)
      throw new BadRequestException('Recognition capture time is in the future');
    const digest = createHash('sha256').update(JSON.stringify([tenantId, recognitionId])).digest('hex');
    const key = { tenantId, matchId: `recognition:${digest}` };
    // The schema parses into a fixed property order. This covers all immutable input facts.
    const inputHash = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    const existing = await this.matches.findOne(key).lean().exec();
    if (existing) return this.receipt(existing, recognitionId, inputHash, 'duplicate');
    if (this.matches.db !== this.people.db)
      throw new ServiceUnavailableException('Watchlist transaction unavailable');

    const match: WatchlistMatch = {
      id: key.matchId,
      recognitionId,
      alertState: 'pending',
      personId,
      cameraId: registryId,
      cameraResourceId: registryId,
      cameraName: camera.name || registryId,
      site: camera.siteId,
      ts: input.observedAt,
      similarity: input.similarity,
      matchScore: input.similarity,
      evidenceState: 'none',
      matcherVersion: input.source.modelVersion,
      profileRevision: input.profileRevision,
    };
    const alertId = WATCHLIST_RECOGNITION_ALERT_PREFIX + digest;
    let result: 'saved' | 'duplicate' = 'duplicate';
    try {
      await this.matches.db.transaction(async session => {
        result = 'duplicate';
        if (await this.matches.exists(key).session(session)) return;
        // Write the profile row in the same transaction so deletion cannot race a new recognition.
        const person = await this.people.findOneAndUpdate(
          { tenantId, personId, withdrawal: { $exists: false } },
          { $inc: { recognitionWrites: 1 } },
          { new: true, session, timestamps: false },
        ).lean().exec();
        if (!person?.person) throw new NotFoundException('Watchlist person unavailable');
        const disabled = person.person.enabled === false;
        const disabledAt = person.recognitionDisabledAt?.getTime() ??
          (typeof person.person.updatedAt === 'string' ? Date.parse(person.person.updatedAt) : NaN);
        if (disabled && (!Number.isFinite(disabledAt) || occurredAt.getTime() >= disabledAt))
          throw new NotFoundException('Watchlist person unavailable');
        const historical = savedAt.getTime() - occurredAt.getTime() > LIVE_WINDOW_MS;
        const pending = !disabled && !historical;
        await this.matches.create([{
          ...key, personId, occurredAt,
          match: {
            ...match,
            alertState: pending ? 'pending' : 'not_required',
            ...(!pending ? { alertReason: disabled ? 'watchlist_person_disabled' : 'watchlist_recognition_historical' } : {}),
          },
          directRecognition: {
            inputHash, input, savedAt, alertId,
            ...(pending ? { nextAttemptAt: savedAt, attempt: 0 } : {}),
          },
        }], { session });
        result = 'saved';
      });
    } catch (error) {
      if (!error || typeof error !== 'object' || Reflect.get(error, 'code') !== 11000) throw error;
      result = 'duplicate';
    }
    const saved = await this.matches.findOne(key).lean().exec();
    if (!saved) throw new ServiceUnavailableException('Recognition save has not been confirmed');
    return this.receipt(saved, recognitionId, inputHash, result);
  }

  async dispatchNext(now = new Date()) {
    const row = await this.matches.findOneAndUpdate({
      'directRecognition.nextAttemptAt': { $lte: now },
      'match.alertState': 'pending',
    }, {
      $set: { 'directRecognition.nextAttemptAt': new Date(now.getTime() + 60_000) },
      $inc: { 'directRecognition.attempt': 1 },
    }, { sort: { 'directRecognition.nextAttemptAt': 1 }, new: true }).lean().exec();
    if (!row?.directRecognition) return false;
    const { tenantId } = row;
    const { alertId, attempt } = row.directRecognition;
    const match = row.match;
    const internalToken = resolveSecretEnvValue({
      valueKeys: ['INTERNAL_SERVICE_TOKEN'], fileKeys: ['INTERNAL_SERVICE_TOKEN_FILE'],
      readFile: path => readFileSync(path, 'utf8'),
    });
    const reply = await firstValueFrom(this.alerts.send<AlertResult>({ cmd: 'alerts.create' }, {
      tenantId, internalToken,
      watchlistRecognition: { lookupOnly: now.getTime() - row.occurredAt.getTime() > LIVE_WINDOW_MS },
      body: {
        id: alertId, type: 'watchlist_match', cameraId: match.cameraResourceId, siteId: match.site,
        ts: row.occurredAt.getTime(), watchlistPersonId: row.personId,
        payload: { similarity: match.similarity, watchlistPersonId: row.personId },
      },
    }).pipe(timeout(5_000)));
    if (reply.id !== alertId || reply.reason === 'watchlist_match_indeterminate')
      throw new ServiceUnavailableException('Watchlist alert decision has not been confirmed');
    if (reply.reason === 'watchlist_person_not_found_or_wrong_tenant' &&
        await this.people.exists({ tenantId, personId: row.personId, withdrawal: { $exists: false } })) {
      throw new ServiceUnavailableException('Watchlist alert policy could not confirm the saved person');
    }
    const update = reply.suppressed === true
      ? { 'match.alertState': 'not_required', 'match.alertReason': reply.reason }
      : { 'match.alertState': 'created', 'match.alertId': alertId };
    await this.matches.updateOne({ _id: row._id, tenantId, 'directRecognition.attempt': attempt },
      { $set: update, $unset: { 'directRecognition.nextAttemptAt': '' } }).exec();
    return true;
  }

  private receipt(row: Pick<WatchlistMatchEntity, 'directRecognition' | 'match'>, recognitionId: string, hash: string, result: 'saved' | 'duplicate') {
    if (row.directRecognition?.inputHash !== hash)
      throw new ConflictException('recognition_identity_conflict');
    const state = row.match.alertState;
    const alert = state === 'created'
      ? { state, alertId: row.directRecognition.alertId }
      : { state: state === 'not_required' ? 'not_required' : 'pending' };
    return { data: { recognitionId, result, savedAt: row.directRecognition.savedAt.toISOString(), alert } };
  }
}
