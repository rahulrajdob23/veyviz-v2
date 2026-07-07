import { type NextRequest } from 'next/server';
import { proxyRedisPublishersRequest } from './_shared';

export const dynamic = 'force-dynamic';

export function GET(req: NextRequest) {
  return proxyRedisPublishersRequest(req, 'redis-publishers');
}

export function POST(req: NextRequest) {
  return proxyRedisPublishersRequest(req, 'redis-publishers');
}
