import { type NextRequest } from 'next/server';
import { proxyServiceClientsRequest } from '@/app/web-api/service-clients/_shared';

export function GET(req: NextRequest) {
  return proxyServiceClientsRequest(req, 'integrations/webhook-policy');
}
