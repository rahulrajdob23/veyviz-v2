import { AiSessionInternalController } from './ai-session.controller';
import type { Request } from 'express';

const input = { tenantId: 'tenant', clientId: 'ai', sessionId: '00000000-0000-4000-8000-000000000001', eventId: 'event', reason: 'revoked' };
const original = process.env.SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN;
beforeEach(() => { process.env.SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN = 'callback-secret'; });
afterEach(() => {
  if (original === undefined) delete process.env.SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN;
  else process.env.SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN = original;
});

it.each(['', 'wrong', 'callback-secreu'])('rejects an unauthenticated callback before owner mutation (%s)', async (token) => {
  const live = { revokeAiSession: jest.fn() };
  const controller = new AiSessionInternalController(live as never);
  await expect(controller.revoke(input, { headers: { 'x-internal-token': token } } as unknown as Request)).rejects.toThrow('internal authentication');
  expect(live.revokeAiSession).not.toHaveBeenCalled();
});

it('passes only validated scoped identity to the live owner', async () => {
  const live = { revokeAiSession: jest.fn().mockResolvedValue({ state: 'closed' }) };
  const controller = new AiSessionInternalController(live as never);
  const request = { headers: { 'x-internal-token': 'callback-secret' } } as unknown as Request;
  await expect(controller.revoke({ ...input, arbitraryTarget: '*' }, request)).rejects.toThrow();
  expect(live.revokeAiSession).not.toHaveBeenCalled();
  await expect(controller.revoke(input, request)).resolves.toEqual({ data: { state: 'closed' } });
  expect(live.revokeAiSession).toHaveBeenCalledWith(input);
});
