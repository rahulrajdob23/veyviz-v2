'use client';

import * as React from 'react';
import { notFound } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { AlertTriangle, Loader2, RefreshCw, ShieldOff, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { inviteOperator, readStaff } from '@/lib/platform/operator-client';
import {
  forgetStaffNotice,
  readStaffNotices,
  recordStaffNotice,
} from '@/lib/platform/approval-notice-store';
import {
  STAFF_NOTICE_MESSAGE_KEYS,
  STAFF_STATE_HELP_KEYS,
  STAFF_STATE_MESSAGE_KEYS,
  coarseAge,
  staffCanBeResent,
  staffInviteFailureCopy,
  staffMemberFromRow,
  type ApprovalNotices,
  type PlatformOperatorInvited,
  type PlatformReadOutcome,
  type PlatformStaffList,
  type PlatformStaffMember,
  type PlatformWriteOutcome,
} from '@/lib/platform/operator-portal';

/**
 * The console's Staff screen — who we invited, where each got to, and the one button that adds one.
 *
 * **NO DECISION IS TAKEN IN THIS FILE, and that is structural rather than tidy.** `jest.config.cjs`
 * matches `**\/*.spec.ts` under `testEnvironment: 'node'` with `jsx: 'preserve'`, so nothing in this
 * package can load a `.tsx` — a rule written here is a rule no test executes. Every mapping this
 * screen performs (`staffMemberFromRow`, `staffCanBeResent`, `staffInviteFailureCopy`, the two
 * message-key maps) lives in `operator-portal.ts` and is pinned there.
 *
 * THE FIVE READ BRANCHES MAP ONE-TO-ONE ONTO `PlatformReadOutcome`, and only `ready` can produce a
 * table. "Nobody else has been invited yet" is therefore unreachable from a failed read — which is
 * the sentence this screen would most obviously be wrong to show.
 */
export function StaffWorkspace() {
  const t = useTranslations('platform.staff');
  // The age words ("2 days", "an hour") and `ageUnknown` already exist under `platform.provisioning`
  // and `coarseAge` returns their keys. Re-spelling them here would be a second copy of the same
  // seven sentences, free to drift in one locale.
  const ageCopy = useTranslations('platform.provisioning');

  const [state, setState] = React.useState<PlatformReadOutcome<PlatformStaffList> | null>(null);
  /**
   * The invitations THIS operator sent, restored from the tab's own store on mount.
   *
   * Empty on the first render rather than read synchronously: `sessionStorage` does not exist on the
   * server, and a value read during render would differ between the server pass and the client pass.
   */
  const [notices, setNotices] = React.useState<ApprovalNotices>({});
  const [dialogFor, setDialogFor] = React.useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [email, setEmail] = React.useState('');
  const [sending, setSending] = React.useState(false);
  const [failure, setFailure] = React.useState<{ key: string; detail?: string } | null>(null);
  const [now, setNow] = React.useState(() => Date.now());

  const load = React.useCallback(async () => {
    setState(await readStaff());
    setNow(Date.now());
  }, []);

  React.useEffect(() => {
    setNotices(readStaffNotices());
    void load();
  }, [load]);

  // A 404 on this area means the console does not exist for this session. Next's own not-found page
  // is the only honest render — a screen that stayed and explained would be confirming it is here.
  if (state?.status === 'hidden' || state?.status === 'gone') {
    notFound();
  }

  const openInvite = (address: string | null) => {
    setDialogFor(address);
    setEmail(address ?? '');
    setFailure(null);
    setDialogOpen(true);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const address = email.trim();
    if (!address || sending) return;

    setSending(true);
    setFailure(null);
    // Recorded BEFORE the request leaves, so a tab that dies mid-flight leaves the fact behind. The
    // store downgrades a stored `submitting` to `interrupted` on the next load, so a reload reports
    // "sent, outcome unknown" rather than restoring a spinner nobody will ever resolve.
    setNotices(recordStaffNotice(address, 'submitting'));

    const outcome: PlatformWriteOutcome<PlatformOperatorInvited> = await inviteOperator({
      email: address,
    });
    setSending(false);

    if (outcome.status === 'accepted') {
      setNotices(recordStaffNotice(address, 'approved'));
      setDialogOpen(false);
      await load();
      return;
    }

    // The owner ANSWERED, so the notice must not survive as "outcome unknown" — that would leave a
    // sentence on screen contradicting the refusal beside it. `unavailable` is the one case where
    // nobody knows, and there the notice is exactly right and stays.
    if (outcome.status !== 'unavailable') {
      setNotices(forgetStaffNotice(address));
    }
    setFailure(staffInviteFailureCopy(outcome));
  };

  const members: PlatformStaffMember[] =
    state?.status === 'ready' ? state.data.items.map(staffMemberFromRow) : [];

  /** How long ago the link went out, as a word — never a fabricated zero, never a raw timestamp. */
  const renderSent = (member: PlatformStaffMember) => {
    const age = coarseAge(member.sentAt, now);
    return age ? ageCopy(age.key, { count: age.count }) : ageCopy('ageUnknown');
  };

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex-1">
          <h1 className="text-xl font-semibold">{t('title')}</h1>
          <p className="text-muted-foreground text-sm">{t('subtitle')}</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void load()} disabled={state === null}>
          <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />
          {t('refresh')}
        </Button>
        <Button size="sm" onClick={() => openInvite(null)}>
          <UserPlus className="mr-2 h-4 w-4" aria-hidden="true" />
          {t('invite')}
        </Button>
      </div>

      {/* WHAT THIS OPERATOR DID, above the list, surviving a reload. Keyed by address, so a resend to
          one colleague cannot overwrite the notice about another. */}
      {Object.entries(notices).map(([address, notice]) => (
        <div
          key={address}
          className="border-border bg-muted/40 flex items-start gap-3 rounded-md border p-3 text-sm"
        >
          <span className="flex-1">
            {t(STAFF_NOTICE_MESSAGE_KEYS[notice.status], { email: address })}
          </span>
          <Button variant="ghost" size="sm" onClick={() => setNotices(forgetStaffNotice(address))}>
            {t('dismissNotice')}
          </Button>
        </div>
      ))}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t('title')}</CardTitle>
        </CardHeader>
        <CardContent>
          {state === null && (
            <p className="text-muted-foreground flex items-center gap-2 text-sm">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              {t('loading')}
            </p>
          )}

          {state?.status === 'forbidden' && (
            <div className="flex items-start gap-3 text-sm">
              <ShieldOff className="text-muted-foreground mt-0.5 h-4 w-4" aria-hidden="true" />
              <div>
                <p className="font-medium">{t('refusedReadTitle')}</p>
                <p className="text-muted-foreground">{t('refusedRead')}</p>
              </div>
            </div>
          )}

          {state?.status === 'unreachable' && (
            <div className="flex items-start gap-3 text-sm">
              <AlertTriangle className="mt-0.5 h-4 w-4 text-amber-600" aria-hidden="true" />
              <div>
                <p className="font-medium">{t('unreachableTitle')}</p>
                <p className="text-muted-foreground">{t('unreachableBody')}</p>
              </div>
            </div>
          )}

          {state?.status === 'ready' && members.length === 0 && (
            <div className="text-sm">
              <p>{t('empty')}</p>
              <p className="text-muted-foreground">{t('emptyHelp')}</p>
            </div>
          )}

          {state?.status === 'ready' && members.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-muted-foreground border-border border-b text-left">
                    <th className="py-2 pr-4 font-medium">{t('columns.person')}</th>
                    <th className="py-2 pr-4 font-medium">{t('columns.state')}</th>
                    <th className="py-2 pr-4 font-medium">{t('columns.invitedBy')}</th>
                    <th className="py-2 pr-4 font-medium">{t('columns.sent')}</th>
                    <th className="py-2 font-medium">{t('columns.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {members.map((member) => (
                    <tr key={member.email} className="border-border border-b align-top">
                      <td className="break-all py-3 pr-4 font-medium">{member.email}</td>
                      <td className="py-3 pr-4">
                        <div>{t(STAFF_STATE_MESSAGE_KEYS[member.state])}</div>
                        <div className="text-muted-foreground">
                          {t(STAFF_STATE_HELP_KEYS[member.state])}
                        </div>
                        {member.degraded && member.reason && (
                          <div className="mt-1 text-amber-700 dark:text-amber-500">
                            {t('degraded', { reason: member.reason })}
                          </div>
                        )}
                      </td>
                      <td className="text-muted-foreground break-all py-3 pr-4">
                        {member.invitedBy ?? t('invitedByUnknown')}
                      </td>
                      <td className="text-muted-foreground py-3 pr-4">{renderSent(member)}</td>
                      <td className="py-3">
                        {staffCanBeResent(member.state) && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => openInvite(member.email)}
                          >
                            {t('resend')}
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {state.data.truncated && (
                <p className="text-muted-foreground mt-3 text-sm">{t('truncated')}</p>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {dialogFor ? t('dialogResendTitle', { email: dialogFor }) : t('dialogTitle')}
            </DialogTitle>
            <DialogDescription>{t('emailHint')}</DialogDescription>
          </DialogHeader>

          <form className="grid gap-4" onSubmit={(event) => void submit(event)}>
            <div className="grid gap-2">
              <Label htmlFor="platform-staff-email">{t('emailLabel')}</Label>
              <Input
                id="platform-staff-email"
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                // A resend is about ONE address and offering to edit it would silently turn it into
                // a different invitation than the button the operator pressed.
                readOnly={dialogFor !== null}
                required
              />
            </div>

            {/* THE CONSEQUENCE, BEFORE THE BUTTON. There is one kind of colleague and they arrive
                holding everything this operator holds. */}
            <p className="text-sm">{t('consequence')}</p>
            {dialogFor !== null && (
              <p className="text-sm text-amber-700 dark:text-amber-500">{t('resendReplaces')}</p>
            )}

            {failure && (
              <p className="text-sm text-red-600 dark:text-red-400" role="alert">
                {failure.detail ? t(failure.key, { detail: failure.detail }) : t(failure.key)}
              </p>
            )}

            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setDialogOpen(false)}
                disabled={sending}
              >
                {t('cancel')}
              </Button>
              <Button type="submit" disabled={sending || email.trim().length === 0}>
                {sending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                {sending ? t('sending') : t('submit')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
