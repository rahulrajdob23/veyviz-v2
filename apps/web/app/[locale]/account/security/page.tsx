'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { signIn, useSession } from 'next-auth/react';
import { History, KeyRound, ShieldCheck, Smartphone, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from '@/hooks/use-toast';
import { performLogout } from '@/lib/logout';

type SessionRow = {
  id: string;
  ipAddress?: string;
  start?: string;
  lastAccess?: string;
  clients?: string[];
};

type SessionResponse = {
  data?: SessionRow[];
  history?: SecurityHistoryRow[];
  currentSessionId?: string;
  error?: string;
  reauthRequired?: boolean;
  reauthMaxAgeSeconds?: number;
};

type SecurityHistoryRow = {
  _id?: string;
  id?: string;
  action?: string;
  decision?: string;
  reason?: string;
  sourceIp?: string;
  userAgent?: string;
  createdAt?: string;
  updatedAt?: string;
  writeSource?: string;
};

function formatTimestamp(value?: string): string {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

export default function AccountSecurityPage() {
  const { status, data: session } = useSession();
  const searchParams = useSearchParams();
  const [rows, setRows] = useState<SessionRow[]>([]);
  const [historyRows, setHistoryRows] = useState<SecurityHistoryRow[]>([]);
  const [currentSessionId, setCurrentSessionId] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [reauthRequired, setReauthRequired] = useState(false);

  const securityAction = searchParams?.get('securityAction');
  const reauthComplete = searchParams?.get('reauth') === 'complete';

  const loadSessions = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch('/web-api/account/session-security', {
        cache: 'no-store',
      });
      const payload = (await response.json()) as SessionResponse;
      if (response.status === 428 || payload.reauthRequired) {
        setRows([]);
        setHistoryRows([]);
        setCurrentSessionId(undefined);
        setReauthRequired(true);
        return;
      }
      if (!response.ok) {
        throw new Error(payload.error || `Request failed (${response.status})`);
      }
      setRows(Array.isArray(payload.data) ? payload.data : []);
      setHistoryRows(Array.isArray(payload.history) ? payload.history : []);
      setCurrentSessionId(payload.currentSessionId);
      setReauthRequired(false);
    } catch (error) {
      toast({
        title: 'Session security load failed',
        description: error instanceof Error ? error.message : undefined,
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (status === 'authenticated') {
      void loadSessions();
    }
  }, [loadSessions, status]);

  useEffect(() => {
    if (securityAction === 'password-updated') {
      toast({
        title: 'Password updated',
        description: 'Terminate other active sessions if this password change was precautionary.',
      });
    }
    if (securityAction === 'mfa-updated') {
      toast({
        title: 'MFA updated',
        description: 'Terminate other active sessions to invalidate sessions established before this change.',
      });
    }
    if (reauthComplete) {
      toast({
        title: 'Re-authentication complete',
        description: 'You can now inspect and terminate active sessions.',
      });
    }
  }, [reauthComplete, securityAction]);

  const otherSessions = useMemo(
    () => rows.filter((row) => row.id !== currentSessionId),
    [currentSessionId, rows],
  );

  const beginStepUp = useCallback(
    async (callbackUrl: string, action?: 'UPDATE_PASSWORD' | 'CONFIGURE_TOTP') => {
      const signInOptions = { callbackUrl };
      const authorizationParams: Record<string, string> = {
        prompt: 'login',
        max_age: '0',
      };
      if (action) {
        authorizationParams.kc_action = action;
      }
      await signIn('keycloak', signInOptions, authorizationParams);
    },
    [],
  );

  const mutateSessions = useCallback(
    async (mode: 'session' | 'others' | 'all', sessionId?: string) => {
      setBusy(true);
      try {
        const response = await fetch('/web-api/account/session-security', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode, sessionId }),
        });
        const payload = (await response.json()) as {
          success?: boolean;
          error?: string;
          endsCurrentSession?: boolean;
        };
        if (response.status === 428) {
          setReauthRequired(true);
          return;
        }
        if (!response.ok || payload.success === false) {
          throw new Error(payload.error || `Request failed (${response.status})`);
        }
        if (payload.endsCurrentSession) {
          await performLogout({
            tenant: session?.tenant ?? undefined,
            idToken: session?.idToken ?? undefined,
            skipLocalSignOutRequest: session?.authMode === 'local-e2e',
          });
          return;
        }
        await loadSessions();
      } catch (error) {
        toast({
          title: 'Session update failed',
          description: error instanceof Error ? error.message : undefined,
          variant: 'destructive',
        });
      } finally {
        setBusy(false);
      }
    },
    [loadSessions, session?.authMode, session?.idToken, session?.tenant],
  );

  if (status === 'loading') {
    return null;
  }

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-6 sm:px-6">
      <header className="rounded-2xl border border-border bg-card p-6 shadow-sm">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="mb-2 inline-flex items-center gap-2 rounded-full border border-primary/20 bg-primary/5 px-3 py-1 text-xs font-semibold uppercase tracking-[0.16em] text-primary">
              <ShieldCheck className="h-3.5 w-3.5" />
              Account Security
            </div>
            <h1 className="text-2xl font-semibold tracking-tight">
              Re-authenticate before inspecting or terminating sessions
            </h1>
            <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
              High-risk account operations are gated behind a fresh Keycloak authentication.
              Password and MFA changes return here so you can invalidate older sessions immediately.
            </p>
          </div>
          <Button
            variant="outline"
            onClick={() =>
              void beginStepUp('/account/security?reauth=complete')
            }
          >
            <KeyRound className="mr-2 h-4 w-4" />
            Re-authenticate
          </Button>
        </div>
      </header>

      <section className="grid gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
          <h2 className="text-base font-semibold">Password</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Use the Keycloak account flow that requires current-password verification before setting a new password.
          </p>
          <Button
            className="mt-4"
            onClick={() =>
              void beginStepUp(
                '/account/security?securityAction=password-updated',
                'UPDATE_PASSWORD',
              )
            }
          >
            Change password
          </Button>
        </div>

        <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
          <h2 className="text-base font-semibold">Multi-factor authentication</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Configure or rotate TOTP from the identity provider and then invalidate older sessions from this page.
          </p>
          <Button
            className="mt-4"
            onClick={() =>
              void beginStepUp(
                '/account/security?securityAction=mfa-updated',
                'CONFIGURE_TOTP',
              )
            }
          >
            <Smartphone className="mr-2 h-4 w-4" />
            Configure MFA
          </Button>
        </div>
      </section>

      <section className="rounded-2xl border border-border bg-card p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">Active sessions</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Viewing and terminating sessions requires a recent re-authentication.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              onClick={() => void loadSessions()}
              disabled={loading || busy}
            >
              Refresh
            </Button>
            <Button
              variant="destructive"
              onClick={() => void mutateSessions('others')}
              disabled={busy || reauthRequired || otherSessions.length === 0}
            >
              Sign out other sessions
            </Button>
            <Button
              variant="destructive"
              onClick={() => void mutateSessions('all')}
              disabled={busy || reauthRequired || rows.length === 0}
            >
              Sign out all sessions
            </Button>
          </div>
        </div>

        {reauthRequired ? (
          <div className="mt-5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-900 dark:text-amber-200">
            A fresh authentication is required before this page can reveal active sessions.
          </div>
        ) : null}

        <div className="mt-5 space-y-3">
          {loading ? (
            <div className="text-sm text-muted-foreground">Loading sessions...</div>
          ) : rows.length ? (
            rows.map((row) => {
              const isCurrent = row.id === currentSessionId;
              return (
                <div
                  key={row.id}
                  className="rounded-xl border border-border p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="font-mono text-sm">{row.id}</div>
                      <div className="text-sm text-muted-foreground">
                        IP {row.ipAddress ?? '-'} | started {formatTimestamp(row.start)} | last access{' '}
                        {formatTimestamp(row.lastAccess)}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        Clients: {row.clients?.join(', ') || '-'}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {isCurrent ? (
                        <span className="rounded-full border border-primary/20 bg-primary/5 px-2.5 py-1 text-xs font-medium text-primary">
                          Current session
                        </span>
                      ) : null}
                      <Button
                        variant="destructive"
                        size="sm"
                        onClick={() => void mutateSessions('session', row.id)}
                        disabled={busy || reauthRequired}
                      >
                        <Trash2 className="mr-2 h-4 w-4" />
                        {isCurrent ? 'Sign out this session' : 'Terminate session'}
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })
          ) : (
            <div className="text-sm text-muted-foreground">
              No active sessions were returned.
            </div>
          )}
        </div>
      </section>

      <section className="rounded-2xl border border-border bg-card p-6 shadow-sm">
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-primary" />
          <h2 className="text-lg font-semibold">Security history</h2>
        </div>
        <div className="mt-4 space-y-3">
          {historyRows.length ? (
            historyRows.map((row, index) => (
              <div
                key={row._id ?? row.id ?? `${row.action}-${index}`}
                className="rounded-xl border border-border p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="text-sm font-medium">{row.action ?? 'security.event'}</div>
                    <div className="mt-1 text-xs text-muted-foreground">
                      {formatTimestamp(row.createdAt ?? row.updatedAt)} | {row.writeSource ?? 'audit'} |{' '}
                      {row.sourceIp ?? 'unknown IP'}
                    </div>
                  </div>
                  <span className="rounded-full border border-border px-2.5 py-1 text-xs font-medium">
                    {row.decision ?? 'recorded'}
                  </span>
                </div>
                {row.reason ? (
                  <div className="mt-2 text-sm text-muted-foreground">{row.reason}</div>
                ) : null}
              </div>
            ))
          ) : (
            <div className="text-sm text-muted-foreground">
              No durable security history was returned.
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
