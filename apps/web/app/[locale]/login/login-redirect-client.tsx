'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { normalizeDiscoveryEmail } from '@/lib/auth/tenant-discovery';
import { SESSION_EXPIRED_NOTICE_STORAGE_KEY, sessionReturnPath } from '@/lib/auth/session-recovery';

type LoginRedirectClientProps = {
  callbackUrl: string;
  tenant?: string;
  error?: string | null;
};

const TENANT_COOKIE = 'vv_tenant';
const LOGIN_IDENTIFIER_STORAGE_KEY = 'vv_login_identifier_pref';

type DiscoveryTenant = {
  realm: string;
  displayName: string;
};

type DiscoveryResponse =
  | { status: 'single'; tenant: DiscoveryTenant }
  | { status: 'multiple'; tenants: DiscoveryTenant[] }
  | { status: 'none' };

type SavedLoginIdentifierPreference = {
  email: string;
  tenantRealm: string;
  updatedAt: number;
};

function waitForTenantCookieWrite() {
  return new Promise<void>((resolve) => {
    window.setTimeout(resolve, 0);
  });
}

function resolveErrorMessage(
  error: string | null | undefined,
  tLogin: ReturnType<typeof useTranslations>,
): string | null {
  if (!error) {
    return null;
  }

  const key = `errorMessages.${error}`;
  try {
    return tLogin(key as never);
  } catch {
    return tLogin('errorMessages.default');
  }
}

function readSavedLoginIdentifierPreference(): SavedLoginIdentifierPreference | null {
  try {
    const raw = window.localStorage.getItem(LOGIN_IDENTIFIER_STORAGE_KEY);
    if (!raw) {
      return null;
    }

    const parsed = JSON.parse(raw) as Partial<SavedLoginIdentifierPreference>;
    const email = normalizeDiscoveryEmail(parsed.email);
    const tenantRealm = typeof parsed.tenantRealm === 'string' ? parsed.tenantRealm.trim() : '';
    if (!email || !tenantRealm) {
      return null;
    }

    return {
      email,
      tenantRealm,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
    };
  } catch {
    return null;
  }
}

function writeSavedLoginIdentifierPreference(
  email: string,
  tenantRealm: string,
): SavedLoginIdentifierPreference {
  const preference = {
    email,
    tenantRealm,
    updatedAt: Date.now(),
  };
  window.localStorage.setItem(LOGIN_IDENTIFIER_STORAGE_KEY, JSON.stringify(preference));
  return preference;
}

function removeSavedLoginIdentifierPreference() {
  window.localStorage.removeItem(LOGIN_IDENTIFIER_STORAGE_KEY);
}

export default function LoginRedirectClient({
  callbackUrl,
  tenant,
  error,
}: LoginRedirectClientProps) {
  const tShell = useTranslations('shell.auth');
  const tLogin = useTranslations('auth.login');
  const isMountedRef = useRef(true);
  const autoRedirectStartedRef = useRef(false);
  const [message, setMessage] = useState<string | null>(() => resolveErrorMessage(error, tLogin));
  const [redirecting, setRedirecting] = useState(Boolean(tenant && !error));
  const [email, setEmail] = useState('');
  const [rememberEmail, setRememberEmail] = useState(false);
  const [savedPreference, setSavedPreference] = useState<SavedLoginIdentifierPreference | null>(
    null,
  );
  const [storageReady, setStorageReady] = useState(false);
  const [recoveryCallback, setRecoveryCallback] = useState<string | null>(null);
  const [discoveryMatches, setDiscoveryMatches] = useState<DiscoveryTenant[]>([]);
  const [discovering, setDiscovering] = useState(false);
  const [resolvedWorkspaceName, setResolvedWorkspaceName] = useState<string | null>(tenant ?? null);

  useEffect(() => {
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const saved = readSavedLoginIdentifierPreference();
    if (saved) {
      setSavedPreference(saved);
      setEmail(saved.email);
      setRememberEmail(true);
    }
    setStorageReady(true);
  }, []);

  useEffect(() => {
    try {
      const sessionExpired = window.sessionStorage.getItem(SESSION_EXPIRED_NOTICE_STORAGE_KEY);
      if (sessionExpired) {
        window.sessionStorage.removeItem(SESSION_EXPIRED_NOTICE_STORAGE_KEY);
        if (!error) {
          setMessage(resolveErrorMessage('SessionExpired', tLogin));
          setRedirecting(false);
          autoRedirectStartedRef.current = true;
        }
        const returnPath = sessionReturnPath(sessionExpired, window.location.origin);
        if (returnPath && callbackUrl === '/') {
          setRecoveryCallback(returnPath);
          const loginUrl = new URL(window.location.href);
          loginUrl.searchParams.set('callbackUrl', returnPath);
          window.history.replaceState(window.history.state, '', loginUrl);
        }
      }
    } catch {
      // Login remains usable when browser storage is unavailable.
    }
  }, [callbackUrl, error, tLogin]);

  const persistIdentifierPreference = useCallback(
    (normalizedEmail: string, selectedTenant: string) => {
      if (rememberEmail) {
        setSavedPreference(writeSavedLoginIdentifierPreference(normalizedEmail, selectedTenant));
        return;
      }

      removeSavedLoginIdentifierPreference();
      setSavedPreference(null);
    },
    [rememberEmail],
  );

  const startRedirect = useCallback(
    async (selectedTenant = tenant, loginHint?: string) => {
      if (!selectedTenant) {
        setMessage(tLogin('tenantMissing'));
        setRedirecting(false);
        setResolvedWorkspaceName(null);
        return;
      }

      const resolvedLoginHint =
        normalizeDiscoveryEmail(loginHint) ??
        (savedPreference?.tenantRealm === selectedTenant ? savedPreference.email : undefined);

      setMessage(null);
      setRedirecting(true);

      try {
        document.cookie = `${TENANT_COOKIE}=${encodeURIComponent(
          selectedTenant,
        )}; path=/; max-age=86400; samesite=lax`;
        await waitForTenantCookieWrite();

        const csrfResponse = await fetch('/api/auth/csrf', {
          credentials: 'same-origin',
        });
        const csrfPayload = (await csrfResponse.json()) as { csrfToken?: string };
        if (!csrfResponse.ok || !csrfPayload.csrfToken || !isMountedRef.current) {
          throw new Error('csrf');
        }

        const actionUrl = new URL('/api/auth/signin/keycloak', window.location.origin);
        actionUrl.searchParams.set('tenant', selectedTenant);
        if (resolvedLoginHint) {
          actionUrl.searchParams.set('login_hint', resolvedLoginHint);
        }

        const form = document.createElement('form');
        form.method = 'POST';
        form.action = actionUrl.toString();
        form.style.display = 'none';

        const fields: Record<string, string> = {
          csrfToken: csrfPayload.csrfToken,
          callbackUrl: callbackUrl === '/' ? recoveryCallback ?? callbackUrl : callbackUrl,
        };

        for (const [name, value] of Object.entries(fields)) {
          const input = document.createElement('input');
          input.type = 'hidden';
          input.name = name;
          input.value = value;
          form.appendChild(input);
        }

        document.body.appendChild(form);
        form.submit();
      } catch {
        if (!isMountedRef.current) {
          return;
        }

        setMessage(tLogin('startFailed'));
        setRedirecting(false);
      }
    },
    [callbackUrl, recoveryCallback, savedPreference, tenant, tLogin],
  );

  const submitDiscovery = useCallback(
    async (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      // Native autofill and a just-completed edit can precede React's state update.
      // Submit the value the browser is actually displaying in this form.
      const normalizedEmail = normalizeDiscoveryEmail(
        new FormData(event.currentTarget).get('email'),
      );
      if (!normalizedEmail) {
        setMessage(tLogin('emailInvalid'));
        setDiscoveryMatches([]);
        setResolvedWorkspaceName(null);
        return;
      }

      setEmail(normalizedEmail);
      setMessage(null);
      setDiscoveryMatches([]);
      setResolvedWorkspaceName(null);
      setDiscovering(true);

      try {
        const response = await fetch('/api/auth/discovery', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ email: normalizedEmail }),
        });
        const payload = (await response.json()) as DiscoveryResponse | { error?: string };

        if (response.status === 429) {
          setMessage(tLogin('tooManyRequests'));
          return;
        }
        // The route answers 503 when the workspace lookup could not answer at all. Before the
        // `!response.ok` check, because falling into it blames the reader — "Enter a valid work
        // email address." — for an address that may be perfectly valid, while the thing that
        // actually failed is ours.
        if (response.status === 503) {
          setMessage(tLogin('startFailed'));
          return;
        }
        if (!response.ok) {
          setMessage(tLogin('emailInvalid'));
          return;
        }

        if ('status' in payload && payload.status === 'single') {
          setResolvedWorkspaceName(payload.tenant.displayName);
          persistIdentifierPreference(normalizedEmail, payload.tenant.realm);
          await startRedirect(payload.tenant.realm, normalizedEmail);
          return;
        }
        if ('status' in payload && payload.status === 'multiple') {
          setDiscoveryMatches(payload.tenants);
          setMessage(tLogin('chooseWorkspace'));
          return;
        }
        setMessage(tLogin('workspaceNotFound'));
        setResolvedWorkspaceName(null);
      } catch {
        if (isMountedRef.current) {
          setMessage(tLogin('startFailed'));
        }
      } finally {
        if (isMountedRef.current) {
          setDiscovering(false);
        }
      }
    },
    [persistIdentifierPreference, startRedirect, tLogin],
  );

  useEffect(() => {
    if (error) {
      setMessage(resolveErrorMessage(error, tLogin));
      setRedirecting(false);
      autoRedirectStartedRef.current = true;
      return;
    }

    if (!tenant || autoRedirectStartedRef.current || !storageReady) {
      return;
    }

    autoRedirectStartedRef.current = true;
    void startRedirect();
  }, [error, startRedirect, storageReady, tenant, tLogin]);

  const renderDiscovery = !tenant;

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#020617] px-6 py-10 text-slate-100">
      <section
        aria-live="polite"
        className="w-full max-w-md rounded-[28px] border border-white/10 bg-slate-950/75 p-8 text-center shadow-[0_24px_80px_rgba(2,6,23,0.45)] backdrop-blur"
      >
        <div
          aria-hidden="true"
          className={`mx-auto mb-6 h-12 w-12 rounded-full border-2 border-slate-700 border-t-slate-100 ${
            redirecting || discovering ? 'animate-spin' : ''
          }`}
        />
        <h1 className="text-2xl font-semibold tracking-[-0.02em]">
          {renderDiscovery ? tLogin('discoveryTitle') : tShell('signingInTitle')}
        </h1>
        <p className="mt-3 text-sm leading-6 text-slate-400">
          {message ??
            (renderDiscovery ? tLogin('discoveryDescription') : tShell('signingInDescription'))}
        </p>
        {resolvedWorkspaceName ? (
          <div className="mt-5 rounded-xl border border-sky-300/20 bg-sky-950/30 px-4 py-3 text-left">
            <p className="text-[11px] font-semibold uppercase text-sky-200">
              {tLogin('workspaceLabel')}
            </p>
            <p className="mt-1 text-sm font-semibold text-slate-100">{resolvedWorkspaceName}</p>
            <p className="mt-1 text-xs leading-5 text-slate-400">
              {redirecting || discovering ? tLogin('workspacePending') : tLogin('workspaceReady')}
            </p>
          </div>
        ) : null}
        {renderDiscovery ? (
          <form className="mt-6 space-y-4 text-left" onSubmit={submitDiscovery}>
            <label className="block text-sm font-medium text-slate-200" htmlFor="tenant-email">
              {tLogin('workEmailLabel')}
            </label>
            <input
              id="tenant-email"
              name="email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
              placeholder={tLogin('usernamePlaceholder')}
              disabled={!storageReady || discovering || redirecting}
              className="w-full rounded-lg border border-white/10 bg-slate-900 px-4 py-3 text-sm text-slate-100 outline-none transition placeholder:text-slate-500 focus:border-slate-300 disabled:cursor-not-allowed disabled:opacity-70"
            />
            <label
              className="flex items-start gap-3 rounded-lg border border-white/10 bg-slate-900/70 px-4 py-3 text-sm text-slate-200"
              htmlFor="remember-tenant-email"
            >
              <input
                id="remember-tenant-email"
                name="rememberEmail"
                type="checkbox"
                checked={rememberEmail}
                onChange={(event) => setRememberEmail(event.target.checked)}
                disabled={!storageReady || discovering || redirecting}
                className="mt-0.5 h-4 w-4 rounded border-white/20 bg-slate-950 text-slate-100"
              />
              <span>
                <span className="block font-medium">{tLogin('rememberEmailLabel')}</span>
                <span className="mt-1 block text-xs leading-5 text-slate-400">
                  {tLogin('rememberEmailHint')}
                </span>
              </span>
            </label>
            <button
              type="submit"
              disabled={!storageReady || discovering || redirecting}
              className="inline-flex w-full items-center justify-center rounded-lg bg-slate-100 px-4 py-3 text-sm font-semibold text-slate-950 transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-70"
            >
              {discovering || redirecting ? tLogin('redirecting') : tLogin('continue')}
            </button>
            {discoveryMatches.length > 0 ? (
              <div className="space-y-2 pt-2">
                {discoveryMatches.map((match) => (
                  <button
                    key={match.realm}
                    type="button"
                    onClick={() => {
                      setResolvedWorkspaceName(match.displayName);
                      const normalizedEmail = normalizeDiscoveryEmail(email);
                      if (normalizedEmail) {
                        persistIdentifierPreference(normalizedEmail, match.realm);
                      }
                      void startRedirect(match.realm, normalizedEmail ?? undefined);
                    }}
                    disabled={redirecting}
                    className="inline-flex w-full items-center justify-between rounded-lg border border-white/10 px-4 py-3 text-left text-sm font-medium text-slate-100 transition hover:border-slate-300 disabled:cursor-not-allowed disabled:opacity-70"
                  >
                    <span>{match.displayName}</span>
                    <span className="text-xs text-slate-400">{match.realm}</span>
                  </button>
                ))}
              </div>
            ) : null}
          </form>
        ) : !message ? (
          <p className="mt-4 text-sm font-medium text-slate-300">{tLogin('redirecting')}</p>
        ) : null}
        {message && tenant ? (
          <button
            type="button"
            onClick={() => void startRedirect()}
            disabled={redirecting}
            className="mt-6 inline-flex w-full items-center justify-center rounded-lg bg-slate-100 px-4 py-3 text-sm font-semibold text-slate-950 transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-70"
          >
            {redirecting ? tLogin('redirecting') : tLogin('continue')}
          </button>
        ) : null}
      </section>
    </main>
  );
}
