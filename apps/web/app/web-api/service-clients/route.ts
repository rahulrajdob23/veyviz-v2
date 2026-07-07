import { type NextRequest } from 'next/server';
import { proxyServiceClientsRequest } from './_shared';

export const dynamic = 'force-dynamic';

export function GET(req: NextRequest) {
  return proxyServiceClientsRequest(req, 'service-clients');
}

export function POST(req: NextRequest) {
  return proxyServiceClientsRequest(req, 'service-clients');
}

