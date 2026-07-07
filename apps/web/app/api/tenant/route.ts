import { NextResponse } from 'next/server';
import { cookies, headers } from 'next/headers';
import { resolveTenantFromRequestState } from '@/lib/auth/tenant';

export const dynamic = 'force-dynamic';

export async function GET() {
  const cookieStore = await cookies();
  const headerStore = await headers();
  const tenant = resolveTenantFromRequestState({
    headerTenant: headerStore.get('x-veyviz-tenant'),
    cookieTenant: cookieStore.get('vv_tenant')?.value,
  });
  return NextResponse.json({ tenant });
}
