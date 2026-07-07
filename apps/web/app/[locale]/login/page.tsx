import LoginRedirectClient from './login-redirect-client';
import { normalizeInternalRedirectPath } from '@/lib/auth/redirect';

export const dynamic = 'force-dynamic';

type LoginPageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

function resolveParam(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const resolvedSearchParams = searchParams ? await searchParams : undefined;
  const tenant = resolveParam(resolvedSearchParams?.tenant);
  const callbackUrl = normalizeInternalRedirectPath(
    resolveParam(resolvedSearchParams?.callbackUrl),
    '/',
  );
  const error = resolveParam(resolvedSearchParams?.error) || null;

  return <LoginRedirectClient callbackUrl={callbackUrl} tenant={tenant} error={error} />;
}
