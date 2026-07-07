import { type NextRequest } from 'next/server';
import { proxyServiceClientsRequest } from '../../_shared';

export const dynamic = 'force-dynamic';

export function GET(req: NextRequest) {
  return proxyServiceClientsRequest(
    req,
    `service-clients/${req.nextUrl.pathname.split('/').at(-2) ?? ''}/forensics-processor`,
  );
}

export function PUT(req: NextRequest) {
  return proxyServiceClientsRequest(
    req,
    `service-clients/${req.nextUrl.pathname.split('/').at(-2) ?? ''}/forensics-processor`,
  );
}
