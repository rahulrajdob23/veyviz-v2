import { BadRequestException, ConflictException, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, type ClientSession } from 'mongoose';
import { ruleEpisodeHash } from '../dto/rule-episode.dto';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  isValidRecipientContact,
  normalizeRecipientContact,
} from '@veyviz/shared/dist/domain/notification-recipient';
import { AlertTypeDocument, AlertTypeEntity } from '../models/alert-type.model';
import {
  NotificationRoutingDocument,
  NotificationRoutingEntity,
  NotificationRoutingRecipient,
} from '../models/notification-routing.model';

type NotificationRoutingUpdate = {
  recipients?: unknown;
};

type RoutingVersion = { tenantId: string; routingAuthorityRef: string; routingRevision: number };

@Injectable()
export class NotificationRoutingService {
  private readonly logger = new Logger(NotificationRoutingService.name);

  constructor(
    @InjectModel(NotificationRoutingEntity.name)
    private readonly model: Model<NotificationRoutingDocument>,
    @InjectModel(AlertTypeEntity.name)
    private readonly alertTypeModel: Model<AlertTypeDocument>,
  ) {}

  async readVersioned(tenantId: string) {
    const tenant = this.requireTenant(tenantId);
    try {
      const row = await this.model.findOne({ tenantId: tenant }).maxTimeMS(3000).lean().exec();
      if (!row || !Number.isSafeInteger(row.routingRevision) || row.routingRevision! < 1) return null;
      return { tenantId: tenant, routingAuthorityRef: this.routingAuthorityRef(tenant, row._id.toString()),
        routingRevision: row.routingRevision!, recipients: this.normalizeRecipients(row.recipients ?? [], { includeI4Binding: true }) };
    } catch { return null; }
  }

  async assertVersionInSession(session: ClientSession, version: RoutingVersion): Promise<boolean> {
    if (!session.inTransaction() || !Number.isSafeInteger(version.routingRevision) || version.routingRevision < 1) return false;
    try {
      // The native read rejects foreign sessions before the write fence can touch this owner.
      const row = await this.model.findOne({ tenantId: version.tenantId, routingRevision: version.routingRevision })
        .session(session).maxTimeMS(3000).lean().exec();
      if (!row || this.routingAuthorityRef(version.tenantId, row._id.toString()) !== version.routingAuthorityRef) return false;
      const result = await this.model.updateOne({ _id: row._id, tenantId: version.tenantId, routingRevision: version.routingRevision },
        { $inc: { routingUseFence: 1 } }, { session }).maxTimeMS(3000).exec();
      return result.matchedCount === 1;
    } catch { return false; }
  }

  /** Explicit admin-recorded consent and principal binding; absent data is never eligible. */
  async setI4Binding(tenantId: string, input: { recipientId: string; principalId: string; consent: 'opted_in' | 'opted_out'; subscriptions?: { groupOpen: boolean; eventTypes: string[] }; expectedRevision: number; commandId: string }, actorId: string) {
    const tenant = this.requireTenant(tenantId);
    const valid = (v: unknown) => typeof v === 'string' && v.length > 0 && v.length <= 160 && v === v.trim() && !/[\u0000-\u001f\u007f]/.test(v);
    const subscriptions = input?.subscriptions;
    if (subscriptions !== undefined && (!subscriptions || typeof subscriptions !== 'object' ||
      Object.keys(subscriptions).sort().join(',') !== 'eventTypes,groupOpen' || typeof subscriptions.groupOpen !== 'boolean' ||
      !Array.isArray(subscriptions.eventTypes) || subscriptions.eventTypes.length > 100 ||
      subscriptions.eventTypes.some(value => !valid(value) || value.length > 64 || !/^[a-z0-9_\-:.]+$/i.test(value)) || new Set(subscriptions.eventTypes).size !== subscriptions.eventTypes.length))
      throw new BadRequestException('Invalid notification subscriptions');
    if (!valid(actorId) || !valid(input?.recipientId) || !valid(input?.principalId) || !valid(input?.commandId) ||
      !Number.isSafeInteger(input?.expectedRevision) || input.expectedRevision < 1 || !['opted_in', 'opted_out'].includes(input?.consent))
      throw new BadRequestException('Invalid notification recipient binding');
    const same = (entry: any) => entry.recipientId === input.recipientId && entry.principalId === input.principalId &&
      entry.consent === input.consent && ruleEpisodeHash(entry.subscriptions ?? null) === ruleEpisodeHash(subscriptions ?? null) && entry.expectedRevision === input.expectedRevision && entry.actorId === actorId;
    const row = await this.model.findOne({ tenantId: tenant }).maxTimeMS(3000).lean().exec();
    if (!row) throw new ConflictException('notification_routing_unavailable');
    const replay = (row.i4BindingAudit ?? []).find(entry => entry.commandId === input.commandId);
    if (replay) {
      if (!same(replay)) throw new ConflictException('notification_binding_command_conflict');
      return { revision: input.expectedRevision + 1 };
    }
    if (row.routingRevision !== input.expectedRevision || (row.i4BindingAudit ?? []).length >= 1000 ||
      (row.recipients ?? []).filter(entry => entry.id === input.recipientId).length !== 1)
      throw new ConflictException('notification_binding_revision_or_recipient_conflict');
    const audit = { ...input, actorId, recordedAt: new Date() };
    const updated = await this.model.findOneAndUpdate({ _id: row._id, tenantId: tenant, routingRevision: input.expectedRevision,
      'i4BindingAudit.commandId': { $ne: input.commandId }, 'recipients.id': input.recipientId },
      { $set: { 'recipients.$.i4Binding': { principalId: input.principalId, consent: input.consent, ...(subscriptions === undefined ? {} : { subscriptions }) } },
        $inc: { routingRevision: 1 }, $push: { i4BindingAudit: audit } }, { new: true }).maxTimeMS(3000).lean().exec();
    if (!updated) {
      const current = await this.model.findOne({ tenantId: tenant }).maxTimeMS(3000).lean().exec();
      const completed = (current?.i4BindingAudit ?? []).find(entry => entry.commandId === input.commandId);
      if (!completed || !same(completed)) throw new ConflictException('notification_binding_revision_or_command_conflict');
    }
    return { revision: input.expectedRevision + 1 };
  }

  private routingAuthorityRef(tenantId: string, id: string) {
    return `notification-routing:${ruleEpisodeHash([tenantId, id])}`;
  }

  async getSettings(tenantId: string) {
    const resolvedTenantId = this.requireTenant(tenantId);
    const row = await this.model.findOne({ tenantId: resolvedTenantId }).lean();
    if (row) {
      return {
        recipients: this.normalizeRecipients(row.recipients ?? []),
      };
    }
    return {
      recipients: await this.importInitialRecipients(resolvedTenantId),
    };
  }

  async setSettings(tenantId: string, input: NotificationRoutingUpdate) {
    const resolvedTenantId = this.requireTenant(tenantId);
    const recipients = this.normalizeRecipients(input.recipients, {
      strict: true,
    });
    const updated = await this.model
      .findOneAndUpdate(
        { tenantId: resolvedTenantId },
        { $set: { recipients }, $inc: { routingRevision: 1 } },
        { new: true, upsert: true },
      )
      .lean();
    return {
      recipients: this.normalizeRecipients(updated?.recipients ?? recipients),
    };
  }

  /**
   * E3 migration: the first read of a tenant's address book imports every contact already
   * free-typed into alert-type/watchlist notification config, so making Settings the
   * authority never drops an existing route. Lenient by design: a malformed legacy contact
   * still routes (the sender reads the alert payload, not this book) and stays visible in
   * Settings for an admin to repair; only manual saves are strictly validated.
   */
  private async importInitialRecipients(
    tenantId: string,
  ): Promise<NotificationRoutingRecipient[]> {
    const rows = await this.alertTypeModel
      .find({ tenantId })
      .select({ notifications: 1 })
      .lean();
    const imported: NotificationRoutingRecipient[] = [];
    for (const row of rows) {
      const notifications = (
        row as {
          notifications?: { whatsapp?: unknown[]; email?: unknown[] };
        }
      ).notifications;
      for (const raw of notifications?.whatsapp ?? []) {
        const contact = this.cleanString(raw).replace(/^whatsapp:/i, '');
        if (contact) {
          imported.push({
            id: `whatsapp-${contact}`,
            label: contact,
            contact,
            channel: 'whatsapp',
          });
        }
      }
      for (const raw of notifications?.email ?? []) {
        const contact = this.cleanString(raw);
        if (contact) {
          imported.push({
            id: `email-${contact}`,
            label: contact,
            contact,
            channel: 'email',
          });
        }
      }
    }
    const recipients = this.normalizeRecipients(imported);
    if (recipients.length > 0) {
      this.logger.log(
        `Imported ${recipients.length} existing notification recipients into the address book for tenant=${tenantId}`,
      );
    }
    // $setOnInsert keeps a concurrent first read from clobbering an admin's saved book.
    const created = await this.model
      .findOneAndUpdate(
        { tenantId },
        { $setOnInsert: { recipients } },
        { new: true, upsert: true },
      )
      .lean();
    return this.normalizeRecipients(created?.recipients ?? recipients);
  }

  private normalizeRecipients(
    value: unknown,
    options: { strict?: boolean; includeI4Binding?: boolean } = {},
  ): NotificationRoutingRecipient[] {
    if (!Array.isArray(value)) {
      return [];
    }

    const byKey = new Map<string, NotificationRoutingRecipient>();
    for (const entry of value) {
      if (!entry || typeof entry !== 'object') {
        continue;
      }
      const source = entry as Partial<NotificationRoutingRecipient>;
      const channel = source.channel;
      const contact = this.cleanString(source.contact);
      if (channel !== 'email' && channel !== 'whatsapp') {
        continue;
      }
      if (!contact) {
        continue;
      }
      // Strict only on writes: a stored legacy contact must keep surfacing on reads
      // (never vanish silently), while a new save is rejected with a clear error.
      if (options.strict && !isValidRecipientContact(channel, contact)) {
        throw new BadRequestException(
          channel === 'email'
            ? 'Invalid email notification recipient'
            : 'Invalid WhatsApp notification recipient',
        );
      }
      const id = this.cleanString(source.id) || `${channel}-${contact}`;
      const label = this.cleanString(source.label) || contact;
      const requestedLocale = this.cleanString(source.locale);
      if (options.strict && requestedLocale && !['en', 'ar', 'inherit'].includes(requestedLocale)) {
        throw new BadRequestException('Notification language must be English, Arabic or inherited');
      }
      if (options.includeI4Binding && source.i4Binding?.subscriptions !== undefined) {
        const sub = source.i4Binding.subscriptions;
        if (!sub || typeof sub !== 'object' || Object.keys(sub).sort().join(',') !== 'eventTypes,groupOpen' ||
          typeof sub.groupOpen !== 'boolean' || !Array.isArray(sub.eventTypes) || sub.eventTypes.length > 100 ||
          sub.eventTypes.some(v => typeof v !== 'string' || !v || v.length > 64 || v !== v.trim() || !/^[a-z0-9_\-:.]+$/i.test(v)) ||
          new Set(sub.eventTypes).size !== sub.eventTypes.length) throw new BadRequestException('Invalid stored notification subscriptions');
      }
      byKey.set(`${channel}:${normalizeRecipientContact(channel, contact)}`, {
        id,
        label,
        contact,
        channel,
        ...(requestedLocale === 'en' || requestedLocale === 'ar' ? { locale: requestedLocale } : {}),
        ...(options.includeI4Binding && source.i4Binding && typeof source.i4Binding.principalId === 'string' && source.i4Binding.principalId && ['opted_in', 'opted_out'].includes(source.i4Binding.consent) ? { i4Binding: source.i4Binding } : {}),
      });
    }

    return Array.from(byKey.values()).sort((a, b) =>
      `${a.channel}:${a.label}`.localeCompare(`${b.channel}:${b.label}`),
    );
  }

  private cleanString(value: unknown) {
    return typeof value === 'string' ? value.trim() : '';
  }

  private requireTenant(tenantId: string) {
    const resolvedTenantId = tenantId?.trim();
    if (!resolvedTenantId) {
      throw new BadRequestException('tenantId is required');
    }
    return resolvedTenantId;
  }
}
