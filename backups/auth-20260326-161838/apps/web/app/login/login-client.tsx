'use client';

import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { signIn } from 'next-auth/react';
import { Activity, ClipboardCheck, ChevronRight, Lock, ShieldCheck } from 'lucide-react';
import { normalizeInternalRedirectPath } from '@/lib/auth/redirect';

type LoginClientProps = {
  defaultTenant?: string;
  callbackUrl?: string;
  error?: string | null;
};

const TENANT_COOKIE = 'vv_tenant';

function errorMessage(error?: string | null): string {
  switch (error) {
    case 'OAuthSignin':
    case 'OAuthCallback':
    case 'Callback':
    case 'keycloak':
      return 'Secure sign-in could not be completed. Please try again.';
    case 'AccessDenied':
      return 'Access was denied by the identity provider.';
    case 'SessionExpired':
      return 'Your secure session expired. Sign in again to continue.';
    case 'SessionError':
      return 'Secure session details could not be restored. Sign in again.';
    default:
      return 'An unexpected sign-in error occurred.';
  }
}

export default function LoginClient({
  defaultTenant,
  callbackUrl,
  error,
}: LoginClientProps) {
  const messageId = React.useId();
  const searchParams = useSearchParams();
  const [tenant, setTenant] = useState('');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState(error ? errorMessage(error) : '');
  useEffect(() => {
    const t = searchParams?.get('tenant');
    if (t) {
      setTenant(t);
      return;
    }
    if (defaultTenant) {
      setTenant(defaultTenant);
      return;
    }
    let active = true;
    fetch('/api/tenant')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { tenant?: string } | null) => {
        if (!active || !data?.tenant) return;
        setTenant(data.tenant);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [searchParams, defaultTenant]);

  const handleLogin = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setMessage('');

    const effectiveTenant = tenant || undefined;
    if (!effectiveTenant) {
      setMessage('The tenant could not be resolved for secure sign-in.');
      return;
    }

    setLoading(true);

    try {
      document.cookie = `${TENANT_COOKIE}=${encodeURIComponent(
        effectiveTenant,
      )}; path=/; max-age=86400; samesite=lax`;
      await signIn('keycloak', {
        callbackUrl: normalizeInternalRedirectPath(callbackUrl, '/'),
        tenant: effectiveTenant,
      });
    } catch {
      setMessage('Secure sign-in could not be started.');
      setLoading(false);
    }
  };

  const features = [
    {
      title: 'Live Situational Awareness',
      desc: 'Instant occupancy, alerts, and device health in one place.',
      icon: <Activity className="w-5 h-5 text-slate-400" />,
    },
    {
      title: 'Trusted Access',
      desc: 'Role-based controls and MFA requirements to protect assets.',
      icon: <Lock className="w-5 h-5 text-slate-400" />,
    },
    {
      title: 'Audit Ready',
      desc: 'Built-in activity history for compliance and investigations.',
      icon: <ClipboardCheck className="w-5 h-5 text-slate-400" />,
    },
  ];

  return (
    <div className="min-h-screen bg-[#020617] text-slate-200 flex items-center justify-center p-4 font-sans selection:bg-slate-500/30">
      <div className="fixed inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-[-10%] left-[-10%] w-[40%] h-[40%] bg-slate-800/10 rounded-full blur-[120px]" />
        <div className="absolute bottom-[-10%] right-[-10%] w-[40%] h-[40%] bg-blue-900/10 rounded-full blur-[120px]" />
        <div className="absolute inset-0 bg-[url('https://www.transparenttextures.com/patterns/carbon-fibre.png')] opacity-[0.03]" />
      </div>

      <div className="max-w-6xl w-full grid grid-cols-1 lg:grid-cols-2 gap-12 items-center relative z-10">
        <div className="space-y-10 lg:pr-12">
          <div className="space-y-6">
            <div className="flex flex-col group">
              <div className="relative w-fit">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/veyviz_logo white.png.png"
                  alt="Veyviz Logo"
                  className="h-auto w-72 object-contain object-left drop-shadow-[0_0_15px_rgba(255,255,255,0.1)] transition-transform duration-500 group-hover:scale-[1.02]"
                />
              </div>

              <div className="pl-1 mt-2">
                <h1 className="text-3xl font-bold tracking-[0.2em] text-slate-400 uppercase">
                  Hub <span className="text-slate-200 font-light">Operations</span>
                </h1>
                <p className="text-sm text-slate-500 uppercase tracking-widest font-semibold mt-1">
                  Unified Security Intelligence
                </p>
              </div>
            </div>

            <p className="text-lg text-slate-400 max-w-md leading-relaxed">
              Command center for real-time security intelligence. Monitor live feeds,
              collaborate on incidents, and keep every entry point covered.
            </p>
          </div>

          <div className="space-y-4">
            {features.map((feature) => (
              <div
                key={feature.title}
                className="group p-5 rounded-2xl border border-slate-800/50 bg-slate-900/20 hover:bg-slate-800/40 transition-all duration-300 flex items-start gap-4"
              >
                <div className="mt-1 p-2 rounded-lg bg-slate-800/50 group-hover:scale-110 transition-transform">
                  {feature.icon}
                </div>
                <div>
                  <h3 className="font-semibold text-slate-100 mb-1">{feature.title}</h3>
                  <p className="text-sm text-slate-500 leading-snug">{feature.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="flex justify-center lg:justify-end">
          <div className="w-full max-w-md p-8 rounded-3xl border border-white/10 bg-slate-900/40 backdrop-blur-xl shadow-2xl relative overflow-hidden">
            <div className="absolute top-0 left-1/4 right-1/4 h-px bg-gradient-to-r from-transparent via-slate-400/50 to-transparent" />

            <div className="mb-8">
              <h2 className="text-2xl font-bold text-white mb-2">Welcome back</h2>
              <p className="text-slate-500 text-sm">
                Continue with your corporate identity provider to sign in.
              </p>
            </div>

            <form className="space-y-6" onSubmit={handleLogin}>
              <div className="rounded-2xl border border-slate-800/70 bg-slate-950/40 px-4 py-3 text-sm text-slate-400">
                Tenant:{' '}
                <span className="font-semibold text-slate-200">
                  {tenant || 'resolving...'}
                </span>
              </div>
              <p className="ml-1 -mt-2 text-xs text-slate-500">
                You will be redirected to your organization identity provider to sign in.
              </p>

              {message && (
                <div
                  id={messageId}
                  role="alert"
                  aria-live="polite"
                  className="rounded-lg border border-red-900/50 bg-red-900/20 p-2 text-center text-sm text-red-400"
                >
                  {message}
                </div>
              )}

              <button
                disabled={loading || !tenant}
                className="group relative w-full bg-gradient-to-b from-slate-100 to-slate-300 text-slate-950 font-bold py-3.5 rounded-xl shadow-lg hover:shadow-slate-500/20 active:scale-[0.98] transition-all flex items-center justify-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {loading ? 'Redirecting...' : 'Continue to Secure Sign In'}
                <ChevronRight size={18} className="group-hover:translate-x-1 transition-transform" />
              </button>
            </form>

            <div className="mt-8 pt-6 border-t border-slate-800/50 text-center">
              <div className="flex flex-col items-center gap-2 opacity-50 hover:opacity-100 transition-opacity">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/veyviz_logo white.png.png"
                  alt="Veyviz Logo Small"
                  className="h-14 w-auto object-contain"
                  onError={(e) => (e.target as HTMLElement).style.display = 'none'}
                />
                <p className="text-[10px] text-slate-600 flex items-center justify-center gap-1 uppercase tracking-widest">
                  <ShieldCheck size={10} /> Identity & Access Management
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
