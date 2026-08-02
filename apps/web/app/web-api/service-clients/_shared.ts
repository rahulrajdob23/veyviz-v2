import type { NextRequest, NextResponse } from 'next/server';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';
import { proxyUpstreamRequest } from '@/app/web-api/upstream-proxy';

const CORE_API_BASE = resolveCoreApiBase();

export function proxyServiceClientsRequest(
  req: NextRequest,
  upstreamPath: string,
): Promise<NextResponse> {
  return proxyUpstreamRequest(req, {
    apiBase: CORE_API_BASE,
    upstreamPath,
    failureError: 'Upstream service-client request failed',
  });
}
