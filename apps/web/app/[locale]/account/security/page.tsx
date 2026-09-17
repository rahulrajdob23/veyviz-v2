'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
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

function formatTimestamp(value: string | undefined, fallback: string): string {
  if (!value) return fallback;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return fallback;
  return date.toLocaleString();
}

/** The audit trail records open-ended action names; only the family is shown to the customer. */
function historyActionKey(action?: string): string {
  const value = action ?? '';
  if (value.startsWith('iam.session.')) return 'session';
  if (value.startsWith('iam.revocations.')) return 'revocation';
  if (value.startsWith('auth.service_client_mtls.') || value.startsWith('device.mtls.')) {
    return 'connectedSystem';
  }
  if (value.startsWith('auth.')) return 'signIn';
  return 'other';
}

function historyDecisionKey(decision?: string): string {
  if (decision === 'allow') return 'allow';
  if (decision === 'deny') return 'deny';
  return 'other';
}

// ponytail: a reason with no whitespace is a machine code, so it is hidden rather than shown raw.
function readableReason(reason?: string): string | undefined {
  return reason && /\s/u.test(reason) ? reason : undefined;
}

export default function AccountSecurityPage() {
  const t = useTranslations('accountSecurity');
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
        throw new Error('session-security-read-failed');
      }
      setRows(Array.isArray(payload.data) ? payload.data : []);
      setHistoryRows(Array.isArray(payload.history) ? payload.history : []);
      setCurrentSessionId(payload.currentSessionId);
      setReauthRequired(false);
    } catch {
      toast({
        title: t('toasts.loadFailedTitle'),
        description: t('toasts.loadFailedDescription'),
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (status === 'authenticated') {
      void loadSessions();
    }
  }, [loadSessions, status]);

  useEffect(() => {
    if (securityAction === 'password-updated') {
      toast({
        title: t('toasts.passwordTitle'),
        description: t('toasts.passwordDescription'),
      });
    }
    if (securityAction === 'mfa-updated') {
      toast({
        title: t('toasts.mfaTitle'),
        description: t('toasts.mfaDescription'),
      });
    }
    if (reauthComplete) {
      toast({
        title: t('toasts.reauthTitle'),
        description: t('toasts.reauthDescription'),
      });
    }
  }, [reauthComplete, securityAction, t]);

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
          throw new Error('session-security-sign-out-failed');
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
      } catch {
        toast({
          title: t('toasts.signOutFailedTitle'),
          description: t('toasts.signOutFailedDescription'),
          variant: 'destructive',
        });
      } finally {
        setBusy(false);
      }
    },
    [loadSessions, session?.authMode, session?.idToken, session?.tenant, t],
  );

  if (status === 'loading') {
    return null;
  }

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-6 sm:px-6">
      <header className="border-border bg-card rounded-2xl border p-6 shadow-sm">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="border-primary/20 bg-primary/5 text-primary mb-2 inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold uppercase tracking-[0.16em]">
              <ShieldCheck className="h-3.5 w-3.5" />
              {t('badge')}
            </div>
            <h1 className="text-2xl font-semibold tracking-tight">{t('title')}</h1>
            <p className="text-muted-foreground mt-2 max-w-2xl text-sm">{t('description')}</p>
          </div>
          <Button
            variant="outline"
            onClick={() => void beginStepUp('/account/security?reauth=complete')}
          >
            <KeyRound className="mr-2 h-4 w-4" />
            {t('reauthAction')}
          </Button>
        </div>
      </header>

      <section className="grid gap-4 md:grid-cols-2">
        <div className="border-border bg-card rounded-2xl border p-5 shadow-sm">
          <h2 className="text-base font-semibold">{t('password.title')}</h2>
          <p className="text-muted-foreground mt-1 text-sm">{t('password.description')}</p>
          <Button
            className="mt-4"
            onClick={() =>
              void beginStepUp(
                '/account/security?securityAction=password-updated',
                'UPDATE_PASSWORD',
              )
            }
          >
            {t('password.action')}
          </Button>
        </div>

        <div className="border-border bg-card rounded-2xl border p-5 shadow-sm">
          <h2 className="text-base font-semibold">{t('mfa.title')}</h2>
          <p className="text-muted-foreground mt-1 text-sm">{t('mfa.description')}</p>
          <Button
            className="mt-4"
            onClick={() =>
              void beginStepUp('/account/security?securityAction=mfa-updated', 'CONFIGURE_TOTP')
            }
          >
            <Smartphone className="mr-2 h-4 w-4" />
            {t('mfa.action')}
          </Button>
        </div>
      </section>

      <section className="border-border bg-card rounded-2xl border p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">{t('sessions.title')}</h2>
            <p className="text-muted-foreground mt-1 text-sm">{t('sessions.description')}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              onClick={() => void loadSessions()}
              disabled={loading || busy}
            >
              {t('sessions.refresh')}
            </Button>
            <Button
              variant="destructive"
              onClick={() => void mutateSessions('others')}
              disabled={busy || reauthRequired || otherSessions.length === 0}
            >
              {t('sessions.signOutOthers')}
            </Button>
            <Button
              variant="destructive"
              onClick={() => void mutateSessions('all')}
              disabled={busy || reauthRequired || rows.length === 0}
            >
              {t('sessions.signOutAll')}
            </Button>
          </div>
        </div>

        {reauthRequired ? (
          <div className="mt-5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-900 dark:text-amber-200">
            {t('sessions.reauthRequired')}
          </div>
        ) : null}

        <div className="mt-5 space-y-3">
          {loading ? (
            <div className="text-muted-foreground text-sm">{t('sessions.loading')}</div>
          ) : rows.length ? (
            rows.map((row) => {
              const isCurrent = row.id === currentSessionId;
              return (
                <div key={row.id} className="border-border rounded-xl border p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="text-sm font-medium">
                        {t('sessions.signedInFrom', {
                          network: row.ipAddress ?? t('sessions.unknownNetwork'),
                        })}
                      </div>
                      <div className="text-muted-foreground text-sm">
                        {t('sessions.timing', {
                          started: formatTimestamp(row.start, t('sessions.notRecorded')),
                          lastUsed: formatTimestamp(row.lastAccess, t('sessions.notRecorded')),
                        })}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {isCurrent ? (
                        <span className="border-primary/20 bg-primary/5 text-primary rounded-full border px-2.5 py-1 text-xs font-medium">
                          {t('sessions.currentBadge')}
                        </span>
                      ) : null}
                      <Button
                        variant="destructive"
                        size="sm"
                        onClick={() => void mutateSessions('session', row.id)}
                        disabled={busy || reauthRequired}
                      >
                        <Trash2 className="mr-2 h-4 w-4" />
                        {isCurrent ? t('sessions.signOutCurrent') : t('sessions.signOutOther')}
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })
          ) : (
            <div className="text-muted-foreground text-sm">{t('sessions.empty')}</div>
          )}
        </div>
      </section>

      <section className="border-border bg-card rounded-2xl border p-6 shadow-sm">
        <div className="flex items-center gap-2">
          <History className="text-primary h-4 w-4" />
          <h2 className="text-lg font-semibold">{t('history.title')}</h2>
        </div>
        <div className="mt-4 space-y-3">
          {historyRows.length ? (
            historyRows.map((row, index) => {
              const reason = readableReason(row.reason);
              return (
                <div
                  key={row._id ?? row.id ?? `${row.action}-${index}`}
                  className="border-border rounded-xl border p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="text-sm font-medium">
                        {t(`history.actions.${historyActionKey(row.action)}`)}
                      </div>
                      <div className="text-muted-foreground mt-1 text-xs">
                        {t('history.entryDetail', {
                          when: formatTimestamp(
                            row.createdAt ?? row.updatedAt,
                            t('history.timeUnknown'),
                          ),
                          network: row.sourceIp ?? t('history.unknownNetwork'),
                        })}
                      </div>
                    </div>
                    <span className="border-border rounded-full border px-2.5 py-1 text-xs font-medium">
                      {t(`history.decisions.${historyDecisionKey(row.decision)}`)}
                    </span>
                  </div>
                  {reason ? (
                    <div className="text-muted-foreground mt-2 text-sm">{reason}</div>
                  ) : null}
                </div>
              );
            })
          ) : (
            <div className="text-muted-foreground text-sm">{t('history.empty')}</div>
          )}
        </div>
      </section>
    </div>
  );
}
