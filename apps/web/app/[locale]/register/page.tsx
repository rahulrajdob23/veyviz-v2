import RegisterClient from './register-client';

export const dynamic = 'force-dynamic';

type RegisterPageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

function resolveParam(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

export default async function RegisterPage({ searchParams }: RegisterPageProps) {
  const resolvedSearchParams = searchParams ? await searchParams : undefined;
  const defaultTenant =
    process.env.NEXT_PUBLIC_DEFAULT_TENANT ||
    process.env.KEYCLOAK_DEFAULT_TENANT ||
    process.env.KEYCLOAK_REALM ||
    '';
  const callbackUrl = resolveParam(resolvedSearchParams?.callbackUrl) || '/';
  const error = resolveParam(resolvedSearchParams?.error);

  return (
    <RegisterClient
      defaultTenant={defaultTenant}
      callbackUrl={callbackUrl}
      error={error}
    />
  );
}
