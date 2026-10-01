import { type NextRequest } from 'next/server';
import { proxyServiceClientsRequest } from '../../../_shared';

export const dynamic = 'force-dynamic';

export function POST(req: NextRequest) {
  return proxyServiceClientsRequest(
    req,
    `service-clients/${req.nextUrl.pathname.split('/').at(-3) ?? ''}/forensics-ai-config/revoke`,
  );
}
