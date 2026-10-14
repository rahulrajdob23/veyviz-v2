import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator';
import { ForensicsController } from './forensics.controller';

describe('ForensicsController', () => {
  it('protects both upload endpoints with callback machine authority', () => {
    for (const handler of [ForensicsController.prototype.createEvidenceUpload, ForensicsController.prototype.completeEvidenceUpload]) {
      expect(Reflect.getMetadata(PERMISSIONS_KEY, handler)).toEqual(['forensics.callbacks.write']);
      expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(RequestMethod.POST);
    }
  });
  it('delegates search start once and returns the owner response unchanged', async () => {
    const ownerResponse = { id: 'search-1', status: 'queued' };
    const forensicsService = {
      startSearch: jest.fn().mockResolvedValue(ownerResponse),
      getStatus: jest.fn(),
      handleCallback: jest.fn(),
    };
    const controller = new ForensicsController(forensicsService as never);
    const body = { cameraIds: ['camera-1'] };
    const user = { sub: 'user-1' };

    const response = await controller.startSearch(body as any, 'tenant-a', {
      ip: '10.0.0.9',
      user,
    } as any);

    expect(response).toBe(ownerResponse);
    expect(forensicsService.startSearch).toHaveBeenCalledTimes(1);
    expect(forensicsService.startSearch).toHaveBeenCalledWith(
      body,
      'tenant-a',
      user,
      '10.0.0.9',
    );
  });

  it('keeps the public search routes unchanged', () => {
    expect(Reflect.getMetadata(PATH_METADATA, ForensicsController)).toBe(
      'api/forensics',
    );
    expect(
      Reflect.getMetadata(
        PATH_METADATA,
        ForensicsController.prototype.startSearch,
      ),
    ).toBe('searches');
    expect(
      Reflect.getMetadata(
        METHOD_METADATA,
        ForensicsController.prototype.startSearch,
      ),
    ).toBe(RequestMethod.POST);
    expect(
      Reflect.getMetadata(
        PATH_METADATA,
        ForensicsController.prototype.getStatus,
      ),
    ).toBe('searches/:id');
    expect(
      Reflect.getMetadata(
        METHOD_METADATA,
        ForensicsController.prototype.getStatus,
      ),
    ).toBe(RequestMethod.GET);
  });

  it.each([
    ['cancelSearch', 'searches/:id/cancel', {}],
    ['retrySearch', 'searches/:id/retry', { retryKey: 'stable-key' }],
  ] as const)(
    'requires execution permission and delegates %s to the owner',
    async (method, path, body) => {
      const projection = { id: 'search-1', status: 'error' };
      const adapter = { [method]: jest.fn().mockResolvedValue(projection) };
      const controller = new ForensicsController(adapter as never);
      expect(
        Reflect.getMetadata(
          PATH_METADATA,
          ForensicsController.prototype[method],
        ),
      ).toBe(path);
      expect(
        Reflect.getMetadata(
          METHOD_METADATA,
          ForensicsController.prototype[method],
        ),
      ).toBe(RequestMethod.POST);
      expect(
        Reflect.getMetadata(
          PERMISSIONS_KEY,
          ForensicsController.prototype[method],
        ),
      ).toEqual(['forensics.searches.execute']);
      const user = { sub: 'user-1', principalType: 'user' };
      expect(
        await controller[method]({ id: 'search-1' }, body as never, 'tenant-a', {
          user,
          ip: '127.0.0.1',
        } as never),
      ).toBe(projection);
      expect(adapter[method]).toHaveBeenCalledWith(
        'search-1',
        body,
        'tenant-a',
        user,
        '127.0.0.1',
      );
    },
  );

  it('keeps canonical and legacy callback routes mapped through the same callback flow', async () => {
    const originalMode = process.env.AI_SERVICE_DEPLOYMENT_MODE;
    process.env.AI_SERVICE_DEPLOYMENT_MODE = 'cloud';
    const ownerResponse = { id: 'search-1' };
    const forensicsService = {
      startSearch: jest.fn(),
      getStatus: jest.fn(),
      handleCallback: jest.fn().mockResolvedValue(ownerResponse),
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
      Reflect.getMetadata(
        PATH_METADATA,
        ForensicsController.prototype.handleCallback,
      ),
    ).toBe('callbacks/search-results');
    expect(
      Reflect.getMetadata(
        PATH_METADATA,
        ForensicsController.prototype.handleWebhook,
      ),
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

    const callbackResponse = await controller.handleCallback(
      body as any,
      'tenant-a',
      req,
    );
    const webhookResponse = await controller.handleWebhook(
      body as any,
      'tenant-a',
      req,
    );

    expect(callbackResponse).toBe(ownerResponse);
    expect(webhookResponse).toBe(ownerResponse);
    expect(forensicsService.handleCallback).toHaveBeenCalledTimes(2);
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
    if (originalMode === undefined) delete process.env.AI_SERVICE_DEPLOYMENT_MODE;
    else process.env.AI_SERVICE_DEPLOYMENT_MODE = originalMode;
  });

  it.each([undefined, 'invalid'])('fails closed on processor callbacks for mode %s', async mode => {
    const originalMode = process.env.AI_SERVICE_DEPLOYMENT_MODE;
    if (mode === undefined) delete process.env.AI_SERVICE_DEPLOYMENT_MODE;
    else process.env.AI_SERVICE_DEPLOYMENT_MODE = mode;
    const service = { handleCallback: jest.fn() };
    const controller = new ForensicsController(service as never);
    await expect(controller.handleWebhook({} as never, 'tenant-a', {} as never)).rejects.toMatchObject({ status: 503 });
    expect(service.handleCallback).not.toHaveBeenCalled();
    if (originalMode === undefined) delete process.env.AI_SERVICE_DEPLOYMENT_MODE;
    else process.env.AI_SERVICE_DEPLOYMENT_MODE = originalMode;
  });

  it('keeps realtime event publication exclusively in the Forensics owner', () => {
    const source = readFileSync(
      __filename.replace(/\.spec\.ts$/, '.ts'),
      'utf8',
    );

    expect(source).not.toContain('RealtimeWsService');
    expect(source).not.toContain('publishForensicsSearch');
    expect(source).not.toContain('publishRealtime');
  });
});
