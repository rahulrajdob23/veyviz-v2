import { BadRequestException } from '@nestjs/common';
import { NotificationRoutingService } from './notification-routing.service';

describe('NotificationRoutingService', () => {
  function createService(model: Record<string, jest.Mock>) {
    return new NotificationRoutingService(model as never);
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

  it('rejects missing tenant context', async () => {
    const service = createService({ findOne: jest.fn() });

    await expect(service.getSettings(' ')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
