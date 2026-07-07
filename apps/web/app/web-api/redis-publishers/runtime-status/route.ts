import { type NextRequest } from 'next/server';
import { proxyRedisPublishersRequest } from '../_shared';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return proxyRedisPublishersRequest(req, 'redis-publishers/runtime-status');
}
