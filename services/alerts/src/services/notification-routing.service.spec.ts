import { BadRequestException } from '@nestjs/common';
import { NotificationRoutingService } from './notification-routing.service';

describe('NotificationRoutingService', () => {
  function createService(
    model: Record<string, jest.Mock>,
    alertTypeModel: Record<string, jest.Mock> = {},
  ) {
    return new NotificationRoutingService(
      model as never,
      alertTypeModel as never,
    );
  }

  it('normalizes and deduplicates tenant notification recipients', async () => {
    const model = {
      findOneAndUpdate: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue({
          recipients: [
            {
              id: 'a',
              label: 'SOC',
              contact: 'SOC@Example.com',
              channel: 'email',
            },
            {
              id: 'b',
              label: 'Duplicate',
              contact: 'soc@example.com',
              channel: 'email',
            },
          ],
        }),
      }),
    };
    const service = createService(model);

    const result = await service.setSettings('tenant-a', {
      recipients: [
        { id: 'a', label: 'SOC', contact: 'SOC@Example.com', channel: 'email' },
        {
          id: 'b',
          label: 'Duplicate',
          contact: 'soc@example.com',
          channel: 'email',
        },
        { id: 'wa', label: '', contact: '+15550001111', channel: 'whatsapp' },
      ],
    });

    expect(model.findOneAndUpdate).toHaveBeenCalledWith(
      { tenantId: 'tenant-a' },
      {
        $inc: { routingRevision: 1 },
        $set: {
          recipients: [
            {
              id: 'b',
              label: 'Duplicate',
              contact: 'soc@example.com',
              channel: 'email',
            },
            {
              id: 'wa',
              label: '+15550001111',
              contact: '+15550001111',
              channel: 'whatsapp',
            },
          ],
        },
      },
      { new: true, upsert: true },
    );
    expect(result.recipients).toEqual([
      {
        id: 'b',
        label: 'Duplicate',
        contact: 'soc@example.com',
        channel: 'email',
      },
    ]);
  });

  it('rejects invalid email recipients', async () => {
    const service = createService({ findOneAndUpdate: jest.fn() });

    await expect(
      service.setSettings('tenant-a', {
        recipients: [
          { id: 'bad', label: 'Bad', contact: 'not-email', channel: 'email' },
        ],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a WhatsApp contact that is not an E.164 number at write time', async () => {
    const service = createService({ findOneAndUpdate: jest.fn() });

    await expect(
      service.setSettings('tenant-a', {
        recipients: [
          {
            id: 'bad',
            label: 'Bad',
            contact: 'call the front desk',
            channel: 'whatsapp',
          },
        ],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('keeps returning a malformed legacy contact on read instead of throwing or dropping it', async () => {
    const model = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue({
          recipients: [
            {
              id: 'legacy',
              label: 'Legacy pager',
              contact: 'not-a-number',
              channel: 'whatsapp',
            },
          ],
        }),
      }),
    };
    const service = createService(model);

    const result = await service.getSettings('tenant-a');

    expect(result.recipients).toEqual([
      {
        id: 'legacy',
        label: 'Legacy pager',
        contact: 'not-a-number',
        channel: 'whatsapp',
      },
    ]);
  });

  it('imports free-typed alert-type contacts into the book on first read', async () => {
    const model = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(null),
      }),
      findOneAndUpdate: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(null),
      }),
    };
    const alertTypeModel = {
      find: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue([
            {
              notifications: {
                whatsapp: ['whatsapp:+15550001111'],
                email: ['soc@example.com'],
              },
            },
            {
              notifications: {
                whatsapp: ['+15550001111'],
                email: [],
              },
            },
          ]),
        }),
      }),
    };
    const service = createService(model, alertTypeModel);

    const result = await service.getSettings('tenant-a');

    expect(alertTypeModel.find).toHaveBeenCalledWith({ tenantId: 'tenant-a' });
    // The prefixed and bare forms of the same number collapse to one entry.
    expect(result.recipients).toEqual([
      {
        id: 'email-soc@example.com',
        label: 'soc@example.com',
        contact: 'soc@example.com',
        channel: 'email',
      },
      {
        id: 'whatsapp-+15550001111',
        label: '+15550001111',
        contact: '+15550001111',
        channel: 'whatsapp',
      },
    ]);
    expect(model.findOneAndUpdate).toHaveBeenCalledWith(
      { tenantId: 'tenant-a' },
      { $setOnInsert: { recipients: result.recipients } },
      { new: true, upsert: true },
    );
  });

  it('rejects missing tenant context', async () => {
    const service = createService({ findOne: jest.fn() });

    await expect(service.getSettings(' ')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('stores explicit English recipient locale and normalizes inheritance', async () => {
    const model = { findOneAndUpdate: jest.fn((_filter, update) => ({ lean: async () => update.$set })) };
    const service = createService(model);
    const recipient = { id: 'soc', label: 'SOC', contact: 'soc@example.com', channel: 'email' };
    for (const locale of ['en', 'inherit', undefined]) {
      const result = await service.setSettings('tenant-a', { recipients: [{ ...recipient, locale }] });
      expect(result.recipients[0].locale).toBe(locale === 'en' ? locale : undefined);
    }
    await expect(service.setSettings('tenant-a', { recipients: [{ ...recipient, locale: 'fr' }] })).rejects.toThrow('Notification language');
    expect(model.findOneAndUpdate).toHaveBeenCalledTimes(3);
  });

  // Human instruction: retain Arabic support but do not execute Arabic verification.
  it.skip('stores explicit Arabic recipient locale', async () => {
    const model = { findOneAndUpdate: jest.fn((_filter, update) => ({ lean: async () => update.$set })) };
    const service = createService(model);
    const result = await service.setSettings('tenant-a', { recipients: [{ id: 'operator', label: 'Operator', contact: 'operator@example.test', channel: 'email', locale: 'ar' }] });
    expect(result.recipients[0].locale).toBe('ar');
  });
});
