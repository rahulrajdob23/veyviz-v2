import type { NextRequest } from 'next/server';
import { GET as getLiveCredentials } from '@/app/api/live/credentials/route';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return getLiveCredentials(req);
}
