import { type NextRequest } from 'next/server';
import { proxyServiceClientsRequest } from '../../_shared';

export const dynamic = 'force-dynamic';

export function GET(req: NextRequest) {
  return proxyServiceClientsRequest(
    req,
    `service-clients/${req.nextUrl.pathname.split('/').at(-2) ?? ''}/forensics-ai-config`,
  );
}

export function PUT(req: NextRequest) {
  return proxyServiceClientsRequest(
    req,
    `service-clients/${req.nextUrl.pathname.split('/').at(-2) ?? ''}/forensics-ai-config`,
  );
}
