import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator';
import { ForensicsController } from './forensics.controller';

describe('ForensicsController', () => {
  it('keeps the public search routes unchanged', () => {
    expect(Reflect.getMetadata(PATH_METADATA, ForensicsController)).toBe(
      'api/forensics',
    );
    expect(
      Reflect.getMetadata(PATH_METADATA, ForensicsController.prototype.startSearch),
    ).toBe('searches');
    expect(
      Reflect.getMetadata(
        METHOD_METADATA,
        ForensicsController.prototype.startSearch,
      ),
    ).toBe(RequestMethod.POST);
    expect(
      Reflect.getMetadata(PATH_METADATA, ForensicsController.prototype.getStatus),
    ).toBe('searches/:id');
    expect(
      Reflect.getMetadata(
        METHOD_METADATA,
        ForensicsController.prototype.getStatus,
      ),
    ).toBe(RequestMethod.GET);
  });

  it('keeps canonical and legacy callback routes mapped through the same callback flow', async () => {
    const forensicsService = {
      startSearch: jest.fn(),
      getStatus: jest.fn(),
      handleCallback: jest.fn().mockResolvedValue({ id: 'search-1' }),
    };
    const controller = new ForensicsController(forensicsService as never);
    const body = {
      searchId: 'search-1',
      taskId: 'task-1',
      status: 'done',
    };
    const req = {
      ip: '10.0.0.10',
    } as any;

    expect(
      Reflect.getMetadata(PATH_METADATA, ForensicsController.prototype.handleCallback),
    ).toBe('callbacks/search-results');
    expect(
      Reflect.getMetadata(PATH_METADATA, ForensicsController.prototype.handleWebhook),
    ).toBe('webhook');
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        ForensicsController.prototype.handleCallback,
      ),
    ).toEqual(['forensics.callbacks.write']);
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        ForensicsController.prototype.handleWebhook,
      ),
    ).toEqual(['forensics.callbacks.write']);

    await controller.handleCallback(body as any, 'tenant-a', req);
    await controller.handleWebhook(body as any, 'tenant-a', req);

    expect(forensicsService.handleCallback).toHaveBeenNthCalledWith(
      1,
      body,
      'tenant-a',
      undefined,
      '10.0.0.10',
    );
    expect(forensicsService.handleCallback).toHaveBeenNthCalledWith(
      2,
      body,
      'tenant-a',
      undefined,
      '10.0.0.10',
    );
  });
});
