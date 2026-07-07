import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';

const CORE_API_BASE = resolveCoreApiBase();

export async function GET(req: NextRequest) {
  const locale = req.nextUrl.searchParams.get('locale')?.trim();
  const upstreamUrl = new URL(`${CORE_API_BASE}/api/legal/public/current`);
  if (locale) {
    upstreamUrl.searchParams.set('locale', locale);
  }

  const upstream = await fetch(upstreamUrl, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      ...(req.headers.get('accept-language')
        ? { 'Accept-Language': req.headers.get('accept-language')! }
        : {}),
    },
    cache: 'no-store',
    redirect: 'manual',
  });

  const headers = new Headers({
    'cache-control': 'public, max-age=300',
  });
  const contentType = upstream.headers.get('content-type');
  if (contentType) {
    headers.set('content-type', contentType);
  }

  return new NextResponse(upstream.body, {
    status: upstream.status,
    headers,
  });
}
