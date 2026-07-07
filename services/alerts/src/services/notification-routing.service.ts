import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  NotificationRoutingDocument,
  NotificationRoutingEntity,
  NotificationRoutingRecipient,
} from '../models/notification-routing.model';

type NotificationRoutingUpdate = {
  recipients?: unknown;
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

@Injectable()
export class NotificationRoutingService {
  constructor(
    @InjectModel(NotificationRoutingEntity.name)
    private readonly model: Model<NotificationRoutingDocument>,
  ) {}

  async getSettings(tenantId: string) {
    const resolvedTenantId = this.requireTenant(tenantId);
    const row = await this.model.findOne({ tenantId: resolvedTenantId }).lean();
    return {
      recipients: this.normalizeRecipients(row?.recipients ?? []),
    };
  }

  async setSettings(tenantId: string, input: NotificationRoutingUpdate) {
    const resolvedTenantId = this.requireTenant(tenantId);
    const recipients = this.normalizeRecipients(input.recipients);
    const updated = await this.model
      .findOneAndUpdate(
        { tenantId: resolvedTenantId },
        { $set: { recipients } },
        { new: true, upsert: true },
      )
      .lean();
    return {
      recipients: this.normalizeRecipients(updated?.recipients ?? recipients),
    };
  }

  private normalizeRecipients(value: unknown): NotificationRoutingRecipient[] {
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
      if (channel === 'email' && !EMAIL_PATTERN.test(contact)) {
        throw new BadRequestException('Invalid email notification recipient');
      }
      const id = this.cleanString(source.id) || `${channel}-${contact}`;
      const label = this.cleanString(source.label) || contact;
      byKey.set(`${channel}:${contact.toLowerCase()}`, {
        id,
        label,
        contact,
        channel,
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
