'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { signIn } from 'next-auth/react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';

const TENANT_COOKIE = 'vv_tenant';

type RegisterClientProps = {
  defaultTenant?: string;
  callbackUrl?: string;
  error?: string | null;
};

export default function RegisterClient({ defaultTenant, callbackUrl, error }: RegisterClientProps) {
  const tRegister = useTranslations('auth.register');
  const params = useSearchParams();
  const [tenant, setTenant] = useState('');
  const [loading, setLoading] = useState(false);
  const autoRegisterRef = useRef(false);
  const redirectTo = callbackUrl || '/';

  useEffect(() => {
    const t = params?.get('tenant');
    if (t) {
      setTenant(t);
      return;
    }
    if (defaultTenant) {
      setTenant(defaultTenant);
    }
  }, [params, defaultTenant]);

  const handleRegister = useCallback(async () => {
    if (!tenant.trim()) return;
    setLoading(true);
    document.cookie = `${TENANT_COOKIE}=${encodeURIComponent(
      tenant.trim(),
    )}; path=/; max-age=86400`;
    await signIn('keycloak', { callbackUrl: redirectTo }, { kc_action: 'register' });
  }, [tenant, redirectTo]);

  useEffect(() => {
    if (error) return;
    if (!tenant.trim() || loading || autoRegisterRef.current) return;
    autoRegisterRef.current = true;
    void handleRegister();
  }, [tenant, loading, error, handleRegister]);

  if (error) {
    return (
      <div className="bg-background text-foreground flex min-h-screen items-center justify-center px-6">
        <div className="bg-card w-full max-w-md rounded-2xl border p-8 shadow-xl">
          <h1 className="text-xl font-semibold">{tRegister('failureTitle')}</h1>
          <p className="text-muted-foreground mt-2 text-sm">{tRegister('failureDescription')}</p>
          <div className="mt-6">
            <Button type="button" className="w-full" onClick={handleRegister} disabled={loading}>
              {loading ? tRegister('retrying') : tRegister('retry')}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-background text-foreground flex min-h-screen items-center justify-center px-6">
      <div className="bg-card w-full max-w-md rounded-2xl border p-8 text-center shadow-xl">
        <h1 className="text-xl font-semibold">{tRegister('title')}</h1>
        <p className="text-muted-foreground mt-2 text-sm">{tRegister('subtitle')}</p>
      </div>
    </div>
  );
}
