import { UnauthorizedException } from '@nestjs/common';
import {
  LiveStateController,
  UpsertLiveStateSchema,
} from './live-state.controller';

describe('UpsertLiveStateSchema', () => {
  const basePayload = {
    agentId: 'full_screen_cinemas_ground',
    cameraId: 'Gate-cam-01',
  };

  it('normalizes connector streaming status to online', () => {
    const parsed = UpsertLiveStateSchema.parse({
      ...basePayload,
      status: 'streaming',
    });

    expect(parsed.status).toBe('online');
  });

  it('normalizes connector failure status to degraded', () => {
    const parsed = UpsertLiveStateSchema.parse({
      ...basePayload,
      status: 'error',
    });

    expect(parsed.status).toBe('degraded');
  });

  it('still rejects unknown live-state status values', () => {
    expect(() =>
      UpsertLiveStateSchema.parse({
        ...basePayload,
        status: 'maybe',
      }),
    ).toThrow();
  });
});
describe('LiveStateController tenant source contract', () => {
  const basePayload = {
    agentId: 'full-screen-cinemas-ground',
    cameraId: 'cam-01',
    status: 'online' as const,
  };

  it('forwards live-state only when request and machine source tenants match', async () => {
    const liveStateService = {
      upsert: jest.fn().mockResolvedValue({ ok: true }),
    };
    const controller = new LiveStateController(liveStateService as any);

    await controller.upsert(
      {
        ...basePayload,
        tenantId: 'pukalakkatt-builders',
      },
      'pukalakkatt-builders',
    );

    expect(liveStateService.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'pukalakkatt-builders' }),
    );
  });

  it('rejects machine live-state when source tenant does not match request tenant', async () => {
    const liveStateService = { upsert: jest.fn() };
    const controller = new LiveStateController(liveStateService as any);

    await expect(
      controller.upsert(
        {
          ...basePayload,
          tenantId: 'pukalakkatt-builders',
        },
        'kgf-studio',
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(liveStateService.upsert).not.toHaveBeenCalled();
  });

  it('rejects machine live-state when source tenantId is missing', async () => {
    const liveStateService = { upsert: jest.fn() };
    const controller = new LiveStateController(liveStateService as any);

    await expect(
      controller.upsert(basePayload, 'kgf-studio'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(liveStateService.upsert).not.toHaveBeenCalled();
  });
});
