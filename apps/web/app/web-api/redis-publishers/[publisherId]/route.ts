import { type NextRequest } from 'next/server';
import { proxyRedisPublishersRequest } from '../_shared';

export const dynamic = 'force-dynamic';

function publisherPath(req: NextRequest) {
  const publisherId = req.nextUrl.pathname.split('/').pop() ?? '';
  return `redis-publishers/${publisherId}`;
}

export function GET(req: NextRequest) {
  return proxyRedisPublishersRequest(req, publisherPath(req));
}

export function DELETE(req: NextRequest) {
  return proxyRedisPublishersRequest(req, publisherPath(req));
}
