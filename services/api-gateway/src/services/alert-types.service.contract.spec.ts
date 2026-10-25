jest.mock('../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(),
}));

import { UnauthorizedException } from '@nestjs/common';
import { of } from 'rxjs';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { AlertTypesService } from './alert-types.service';
import { AlertTypeUpdateSchema } from '../dto/alert-types.dto';

const mockedCreateInternalTcpClient =
  createInternalTcpClient as jest.MockedFunction<
    typeof createInternalTcpClient
  >;

describe('Alert types gateway contract', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
  });

  it('validates and forwards display metadata through the existing tenant-scoped PATCH RPC', async () => {
    const patch = AlertTypeUpdateSchema.parse({ shortName: '  Perimeter  ', iconKey: 'shield-alert' });
    expect(patch).toEqual({ shortName: 'Perimeter', iconKey: 'shield-alert' });
    expect(AlertTypeUpdateSchema.safeParse({ iconKey: '<svg />' }).success).toBe(false);
    const persisted = { id: 'type-a', tenantId: 'tenant-a', key: 'intrusion', ...patch };
    const close = jest.fn();
    const send = jest.fn().mockReturnValue(of(persisted));
    mockedCreateInternalTcpClient.mockReturnValue({ send, close } as never);
    const service = new AlertTypesService();
    await expect(service.update('type-a', patch, 'tenant-a')).resolves.toEqual(persisted);
    expect(send).toHaveBeenCalledWith({ cmd: 'alert-types.update' }, expect.objectContaining({
      id: 'type-a', tenantId: 'tenant-a', body: patch, internalToken: 'test-internal-token',
    }));
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('forwards tenantId for list RPC reads', async () => {
    const close = jest.fn();
    const send = jest.fn().mockReturnValue(of({ ok: true }));
    mockedCreateInternalTcpClient.mockReturnValue({ send, close } as never);
    const service = new AlertTypesService();

    await service.list('tenant-a');

    expect(send).toHaveBeenCalledWith(
      { cmd: 'alert-types.list' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        internalToken: 'test-internal-token',
      }),
    );
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('forwards tenantId for create/default-load/update/delete RPC writes', async () => {
    const close = jest.fn();
    const send = jest.fn().mockReturnValue(of({ ok: true }));
    mockedCreateInternalTcpClient.mockReturnValue({ send, close } as never);
    const service = new AlertTypesService();

    await service.create({ key: 'intrusion' }, 'tenant-a');
    await service.loadDefaults({ category: 'suspicious' }, 'tenant-a');
    await service.update('type-1', { label: 'Intrusion' }, 'tenant-a');
    await service.delete('type-1', 'tenant-a');

    expect(send).toHaveBeenNthCalledWith(
      1,
      { cmd: 'alert-types.create' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        body: { key: 'intrusion' },
        internalToken: 'test-internal-token',
      }),
    );
    expect(send).toHaveBeenNthCalledWith(
      2,
      { cmd: 'alert-types.load-defaults' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        body: { category: 'suspicious' },
        internalToken: 'test-internal-token',
      }),
    );
    expect(send).toHaveBeenNthCalledWith(
      3,
      { cmd: 'alert-types.update' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        id: 'type-1',
        body: { label: 'Intrusion' },
        internalToken: 'test-internal-token',
      }),
    );
    expect(send).toHaveBeenNthCalledWith(
      4,
      { cmd: 'alert-types.delete' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        id: 'type-1',
        internalToken: 'test-internal-token',
      }),
    );
    expect(close).toHaveBeenCalledTimes(4);
    expect(mockedCreateInternalTcpClient).toHaveBeenCalledTimes(4);
  });

  it('rejects missing tenantId on write RPCs', async () => {
    const send = jest.fn().mockReturnValue(of({ ok: true }));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const service = new AlertTypesService();

    await expect(service.list('  ')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await expect(service.create({}, '  ')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await expect(service.loadDefaults({}, '  ')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await expect(service.update('type-1', {}, '')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await expect(service.delete('type-1', '\n')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(send).not.toHaveBeenCalled();
    expect(mockedCreateInternalTcpClient).not.toHaveBeenCalled();
  });

  it('creates and closes a fresh alerts RPC client for each call', async () => {
    const firstClient = {
      send: jest.fn().mockReturnValue(of([])),
      close: jest.fn(),
    };
    const secondClient = {
      send: jest.fn().mockReturnValue(of({ ok: true })),
      close: jest.fn(),
    };
    mockedCreateInternalTcpClient
      .mockReturnValueOnce(firstClient as never)
      .mockReturnValueOnce(secondClient as never);
    const service = new AlertTypesService();

    await expect(service.list('tenant-a')).resolves.toEqual([]);
    await expect(
      service.create({ key: 'watchlist_match' }, 'tenant-a'),
    ).resolves.toEqual({ ok: true });

    expect(firstClient.close).toHaveBeenCalledTimes(1);
    expect(secondClient.close).toHaveBeenCalledTimes(1);
    expect(mockedCreateInternalTcpClient).toHaveBeenCalledTimes(2);
    expect(firstClient.send).toHaveBeenCalledWith(
      { cmd: 'alert-types.list' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        internalToken: 'test-internal-token',
      }),
    );
    expect(secondClient.send).toHaveBeenCalledWith(
      { cmd: 'alert-types.create' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        body: { key: 'watchlist_match' },
        internalToken: 'test-internal-token',
      }),
    );
  });
});
