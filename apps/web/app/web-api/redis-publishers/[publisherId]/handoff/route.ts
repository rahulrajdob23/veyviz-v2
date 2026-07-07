import { type NextRequest } from 'next/server';
import { proxyRedisPublishersRequest } from '../../_shared';

export const dynamic = 'force-dynamic';

export function GET(req: NextRequest) {
  const publisherId = req.nextUrl.pathname.split('/').at(-2) ?? '';
  return proxyRedisPublishersRequest(req, `redis-publishers/${publisherId}/handoff`);
}
