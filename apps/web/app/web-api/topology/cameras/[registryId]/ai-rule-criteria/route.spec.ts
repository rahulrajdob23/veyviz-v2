jest.mock('@/lib/auth/request-auth', () => ({
  requireRequestAuth: jest.fn(),
}));

jest.mock('@/app/web-api/locale', () => ({
  withLocaleHeaders: jest.fn((_: Request, headers: Record<string, string>) => headers),
}));

jest.mock('@/app/web-api/request-guards', () => ({
  guardMutationRequest: jest.fn(),
}));

jest.mock('@/lib/server/upstream-policy', () => ({
  resolveTopologyApiBase: jest.fn(() => 'https://api-gateway-core:3443'),
}));

import { NextRequest } from 'next/server';
import { GET, POST } from './route';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { withLocaleHeaders } from '@/app/web-api/locale';
import { guardMutationRequest } from '@/app/web-api/request-guards';
import { resolveTopologyApiBase } from '@/lib/server/upstream-policy';

describe('AI rule criteria web-api proxy route', () => {
  const originalFetch = global.fetch;
  const context = { params: Promise.resolve({ registryId: 'agent-1-camera-1' }) };

  beforeEach(() => {
    global.fetch = jest.fn().mockResolvedValue({
      text: async () => JSON.stringify({ data: [] }),
      headers: {
        get: () => 'application/json',
      },
      status: 200,
    }) as jest.MockedFunction<typeof fetch>;

    (requireRequestAuth as jest.Mock).mockResolvedValue({
      accessToken: 'access-token',
      tenant: 'tenant-a',
    });
    (guardMutationRequest as jest.Mock).mockResolvedValue(null);
    (withLocaleHeaders as jest.Mock).mockImplementation((_: Request, headers) => headers);
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.resetAllMocks();
  });

  it('proxies criteria reads to topology with camera scope and optional calibration version', async () => {
    const response = await GET(
      new NextRequest(
        'https://hub.localtest.me/web-api/topology/cameras/agent-1-camera-1/ai-rule-criteria?calibrationVersion=12',
      ),
      context,
    );

    expect(resolveTopologyApiBase).toHaveBeenCalledTimes(1);
    expect(requireRequestAuth).toHaveBeenCalledTimes(1);
    expect(withLocaleHeaders).toHaveBeenCalledWith(
      expect.any(NextRequest),
      expect.objectContaining({
        Authorization: 'Bearer access-token',
        'Cache-Control': 'no-cache',
      }),
    );
    expect(global.fetch).toHaveBeenCalledWith(
      'https://api-gateway-core:3443/api/topology/cameras/agent-1-camera-1/ai-rule-criteria?calibrationVersion=12',
      expect.objectContaining({
        method: 'GET',
        cache: 'no-store',
      }),
    );
    expect(response.status).toBe(200);
  });

  it('proxies criteria activation without requiring tenant or camera identity in the browser body', async () => {
    const body = {
      intent: 'queue_zone',
      calibrationVersion: 12,
      geometryId: 'cal_poly_queue-1',
      ruleId: 'rule_queue-1',
      criteriaRevisionId: 'criteria-ui-1',
      criteriaHash: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      enabled: true,
      severity: 'medium',
      schedule: {
        mode: 'always_active',
        timezone: 'Asia/Calcutta',
      },
      contributesToOccupancy: true,
      contributesToAnalytics: true,
      objectClass: 'person',
      queueDepthThreshold: 10,
      countBehavior: 'count_latest',
    };

    const response = await POST(
      new NextRequest(
        'https://hub.localtest.me/web-api/topology/cameras/agent-1-camera-1/ai-rule-criteria',
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
          },
          body: JSON.stringify(body),
        },
      ),
      context,
    );

    expect(guardMutationRequest).toHaveBeenCalledWith(expect.any(NextRequest));
    expect(global.fetch).toHaveBeenCalledWith(
      'https://api-gateway-core:3443/api/topology/cameras/agent-1-camera-1/ai-rule-criteria',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify(body),
      }),
    );
    expect(response.status).toBe(200);
  });
});
