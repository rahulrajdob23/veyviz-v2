import { BadRequestException, ConflictException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash } from 'node:crypto';
import type { Model } from 'mongoose';
import {
  AlertPreferencesPatchSchema, type AlertPreferencesPatch, type AlertWorkspacePreferences,
} from '@veyviz/contracts/dist/alerts-workspace';
import { AlertPreferenceEntity, AlertPreferenceReceiptEntity } from '../models/alert-preference.model';
import { AlertsWorkspaceStore } from './alerts-workspace.store';

type PreferenceScope = { tenantId: string; principalId: string };
const MAX_PREFERENCES = 100;

@Injectable()
export class AlertsPreferencesService {
  constructor(
    @InjectModel(AlertPreferenceEntity.name) private readonly preferences: Model<AlertPreferenceEntity>,
    @InjectModel(AlertPreferenceReceiptEntity.name) private readonly receipts: Model<AlertPreferenceReceiptEntity>,
    private readonly workspace: AlertsWorkspaceStore,
  ) {}

  async get(scope: PreferenceScope): Promise<AlertWorkspacePreferences> {
    const authority = normalizedScope(scope);
    await this.workspace.generation(authority.tenantId);
    const preferences = project(await this.preferences.findOne(authority).lean().exec());
    await this.workspace.generation(authority.tenantId);
    return preferences;
  }

  async patch(scope: PreferenceScope, input: AlertPreferencesPatch): Promise<AlertWorkspacePreferences> {
    const authority = normalizedScope(scope);
    const parsed = AlertPreferencesPatchSchema.safeParse(input);
    if (!parsed.success) throw new BadRequestException('Invalid Alerts preference command');
    const command = parsed.data;
    const commandHash = createHash('sha256').update(JSON.stringify(command)).digest('hex');
    const connection = this.preferences.db;
    if (!connection || this.receipts.db !== connection) {
      throw new ServiceUnavailableException('Alerts preferences require one transactional owner connection');
    }
    return this.workspace.transaction(authority.tenantId, async session => {
        const prior = await this.receipts.findOne({ ...authority, idempotencyKey: command.idempotencyKey })
          .session(session).lean().exec();
        if (prior) {
          return matchingReceipt(prior, commandHash);
        }
        const current = await this.preferences.findOne(authority).session(session).lean().exec();
        const value = project(current);
        if (value.revision !== command.expectedRevision) throw revisionConflict(value.revision);
        const next = applyOperations(value, command.operations);
        const saved = await this.preferences.findOneAndUpdate({
          ...authority, ...(current ? { revision: value.revision } : { revision: { $exists: false } }),
        }, { $set: { ...authority, ...next, revision: value.revision + 1 } }, {
          upsert: !current, new: true, session, setDefaultsOnInsert: true,
        }).lean().exec();
        if (!saved) throw revisionConflict(value.revision);
        const preferences = project(saved);
        await this.receipts.create([{
          ...authority, idempotencyKey: command.idempotencyKey, commandHash, preferences,
        }], { session });
        return preferences;
    });
  }
}

function applyOperations(current: AlertWorkspacePreferences, operations: AlertPreferencesPatch['operations']) {
  const next = {
    ...current, savedViews: [...current.savedViews], typePins: [...current.typePins],
    topologyPins: [...current.topologyPins], removedDefaultViewIds: [...current.removedDefaultViewIds],
  };
  for (const operation of operations) {
    switch (operation.op) {
      case 'saveView':
        next.savedViews = [...next.savedViews.filter((view) => view.id !== operation.view.id), operation.view];
        next.removedDefaultViewIds = next.removedDefaultViewIds.filter((id) => id !== operation.view.id);
        break;
      case 'removeView': {
        const customView = next.savedViews.some((view) => view.id === operation.id);
        next.savedViews = next.savedViews.filter((view) => view.id !== operation.id);
        if (!customView) next.removedDefaultViewIds = [...new Set([...next.removedDefaultViewIds, operation.id])];
        break;
      }
      case 'restoreDefaultViews':
        next.savedViews = [];
        next.removedDefaultViewIds = [];
        break;
      case 'pinType': next.typePins = [...new Set([...next.typePins, operation.type])]; break;
      case 'unpinType': next.typePins = next.typePins.filter((type) => type !== operation.type); break;
      case 'pinTopology':
        next.topologyPins = [...next.topologyPins.filter((pin) => !sameTopology(pin, operation.topology)), operation.topology];
        break;
      case 'unpinTopology':
        next.topologyPins = next.topologyPins.filter((pin) => !sameTopology(pin, operation.topology));
        break;
    }
  }
  if ([next.savedViews, next.typePins, next.topologyPins, next.removedDefaultViewIds].some((items) => items.length > MAX_PREFERENCES)) {
    throw new BadRequestException(`Alerts preferences allow at most ${MAX_PREFERENCES} items per list`);
  }
  return next;
}

function sameTopology(left: AlertWorkspacePreferences['topologyPins'][number], right: AlertWorkspacePreferences['topologyPins'][number]) {
  return left.kind === right.kind && left.id === right.id && Boolean(left.unassigned) === Boolean(right.unassigned);
}

function project(row: AlertPreferenceEntity | null): AlertWorkspacePreferences {
  return {
    revision: row?.revision ?? 0, savedViews: row?.savedViews ?? [], typePins: row?.typePins ?? [],
    topologyPins: row?.topologyPins ?? [], removedDefaultViewIds: row?.removedDefaultViewIds ?? [],
  };
}

function normalizedScope(scope: PreferenceScope): PreferenceScope {
  return { tenantId: requiredScopeValue(scope.tenantId, 'tenantId'), principalId: requiredScopeValue(scope.principalId, 'principalId') };
}

function requiredScopeValue(value: unknown, field: string) {
  if (typeof value !== 'string' || !value.trim() || value.length > 200) throw new BadRequestException(`${field} is required`);
  return value.trim();
}

function matchingReceipt(prior: AlertPreferenceReceiptEntity, commandHash: string) {
  if (prior.commandHash !== commandHash) throw new ConflictException({ code: 'IDEMPOTENCY_KEY_REUSED' });
  return prior.preferences;
}

function revisionConflict(currentRevision: number) {
  return new ConflictException({ code: 'PREFERENCE_REVISION_CONFLICT', currentRevision });
}
