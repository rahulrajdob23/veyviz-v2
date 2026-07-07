import { type NextRequest } from 'next/server';
import { proxyServiceClientsGet } from '@/app/web-api/service-clients/_shared';

export function GET(req: NextRequest) {
  return proxyServiceClientsGet(req, 'integrations/webhook-policy');
}
