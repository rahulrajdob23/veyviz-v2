'use client';

import * as React from 'react';
import Link from 'next/link';
import type { Route } from 'next';
import { notFound } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw, ShieldOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { CopyForEngineering } from '@/components/platform/copy-for-engineering';
import { CreateTenantDialog } from '@/components/platform/create-tenant-dialog';
import { TenantHealthDot } from '@/components/platform/tenant-health-dot';
import { TenantLifecycleActionDialog } from '@/components/platform/tenant-lifecycle-action-dialog';
import { readProgressBatch, readTenantInventory } from '@/lib/platform/operator-client';
import { readApprovalNotices } from '@/lib/platform/approval-notice-store';
import {
  APPROVAL_NOTICE_MESSAGE_KEYS,
  NEEDS_YOU_BUCKETS,
  PROVISIONING_STEP_LABEL_KEYS,
  SETUP_REASON_MESSAGE_KEYS,
  TENANT_BUCKETS,
  TENANT_BUCKET_MESSAGE_KEYS,
  bucketCounts,
  bucketIsMoving,
  canApproveTenant,
  coarseAge,
  entryWaitingSince,
  groupedCause,
  isConfigurationBehind,
  isProgressSettled,
  isWaitingTooLong,
  lastCheckedIsStale,
  matchesWorklistFilter,
  needsYouCount,
  ownEntry,
  progressAfterRead,
  progressSentence,
  sortWorklist,
  tenantActionsOffered,
  tenantBucket,
  tenantHealth,
  trackedRow,
  type ApprovalNotices,
  type PlatformInventoryState,
  type PlatformOperationAccepted,
  type PlatformTenantRow,
  type TenantBucket,
  type TrackedProgress,
  type WorklistEntry,
} from '@/lib/platform/operator-portal';

/**
 * How often a customer still being set up is re-read.
 *
 * Only operations this console is following are polled, and only until they settle. A parked
 * operation re-checks itself every 30s in the engine, so a screen that never asked again would
 * show "Setting up" for ever after the block cleared — which is the indefinite spinner the
 * operator playbook (§ 13) exists to forbid.
 *
 * IT NOW DRIVES THE LIST READ TOO. `load()` used to run once on mount, so a customer moving
 * `PROVISIONING -> ACTIVE` on its own left a stale badge on screen until somebody pressed Refresh.
 */
const PROGRESS_POLL_MS = 8000;

/**
 * The operator console's customer worklist — who needs you, and since when.
 *
 * WHAT THIS REPLACED, and the difference is the whole point: an eight-column dump of the API record
 * sorted by a hardcoded state list, which an operator had to read every row of. Five columns now,
 * a headline that states the answer, chips that filter to it, and a Since column so "stuck" can be
 * told from "started a second ago".
 *
 * EVERY DECISION HERE IS DELEGATED to `operator-portal.ts` and none is taken in this file. That is
 * not tidiness: `jest.config.cjs` matches `**\/*.spec.ts` with `testEnvironment: 'node'` and
 * `jsx: 'preserve'`, so nothing in this package can load a `.tsx`, let alone render one. A rule
 * written here is a rule no test executes — measured on this very component, where deleting the
 * approval guard left all 826 tests green and restored the owner's own complaint.
 *
 * The five read branches map one-to-one onto `PlatformInventoryState`, and only `ready` can produce
 * a table. "No customers yet" is therefore unreachable from a failed read.
 */
export function TenantInventoryWorkspace() {
  const t = useTranslations('platform.inventory');
  const approveCopy = useTranslations('platform.approve');
  const progressCopy = useTranslations('platform.provisioning');
  const detailCopy = useTranslations('platform.detail');
  const lifecycleCopy = useTranslations('platform.lifecycle');

  const [state, setState] = React.useState<PlatformInventoryState>({ status: 'loading' });
  /**
   * tenant id -> the operation whose progress this screen is following.
   *
   * EVERY CUSTOMER, NOT ONLY THE ONES CREATED IN THIS TAB. It used to hold only the ids handed back by
   * this session's own creates, and the sentence shown for everyone else said exactly that — so a
   * customer parked on the last step of their setup looked identical to one being set up normally to
   * every operator except whoever created them. `currentOperationId` on the tenant record closes it;
   * `seedTracked` below merges it in on every read.
   */
  const [tracked, setTracked] = React.useState<Record<string, string>>({});
  const [progress, setProgress] = React.useState<Record<string, TrackedProgress>>({});
  /**
   * The approvals THIS operator sent, restored from the tab's own store on mount.
   *
   * Empty on the first render rather than read synchronously: `sessionStorage` does not exist on the
   * server, and a value read during render would differ between the server pass and the client pass.
   */
  const [notices, setNotices] = React.useState<ApprovalNotices>({});
  const [buckets, setBuckets] = React.useState<TenantBucket[]>([...NEEDS_YOU_BUCKETS]);
  const [search, setSearch] = React.useState('');
  /**
   * This console's OWN last-successful-read clock, and its own idea of the current time.
   *
   * Nothing server-side reports when a row was read, and every relative age on this screen — the
   * Since column, the staleness line — is measured against `now`. It is state rather than a
   * `Date.now()` call inside the render so that the ages actually tick: a render-time read only
   * updates when something else re-renders, which on a settled list is never.
   */
  const [now, setNow] = React.useState(() => Date.now());
  const [lastReadAt, setLastReadAt] = React.useState<number | undefined>(undefined);
  /**
   * A re-read is out, and the screen keeps showing the last good answer while it is.
   *
   * A REFRESH MUST NEVER BLANK THE SCREEN. `load()` used to set `{ status: 'loading' }`, which wipes
   * the whole table to a spinner — tolerable once on mount, and intolerable every eight seconds once
   * the list re-reads itself. The detail screen already had this shape; the list did not.
   */
  const [refreshing, setRefreshing] = React.useState(false);

  const progressRef = React.useRef(progress);
  progressRef.current = progress;

  /**
   * True while a batch of progress reads is still out.
   *
   * The ref is the GATE and is owned by `readProgressBatch`, which checks and sets it with nothing
   * awaited in between; the state beside it exists only so the screen can paint the retry as
   * unavailable rather than accept a click it is going to drop. A `useState` alone cannot be the
   * gate — two clicks in the same tick would both read the old value and both start a batch.
   */
  const reading = React.useRef(false);
  const [readInFlight, setReadInFlight] = React.useState(false);

  React.useEffect(() => {
    setNotices(readApprovalNotices());
  }, []);

  /**
   * Follow every customer whose setup record the owner named, keeping ids already held.
   *
   * MERGE RATHER THAN REPLACE: a create in this session hands back an operation id before the tenant
   * read carries it, and replacing would drop it for exactly the customer the operator is watching.
   *
   * ponytail: the first batch after a read asks for one operation per customer that has one. That is
   * fine at the scale this cell runs at — the poll then filters to unsettled rows only — and if an
   * inventory ever holds hundreds, the fix is to seed only the customers whose lifecycle state is not
   * terminal rather than to go back to following none of them.
   */
  const seedTracked = React.useCallback((tenants: PlatformTenantRow[]) => {
    setTracked((current) => {
      const next = { ...current };
      for (const tenant of tenants) {
        if (tenant.currentOperationId) {
          next[tenant.id] = tenant.currentOperationId;
        }
      }
      return next;
    });
  }, []);

  const load = React.useCallback(async () => {
    setRefreshing(true);
    try {
      // `readTenantInventory` never throws and never answers with rows it did not parse: a request
      // that failed to leave the browser is `unreachable`, not an empty cell.
      const next = await readTenantInventory();
      setState(next);
      setNow(Date.now());
      if (next.status === 'ready') {
        seedTracked(next.tenants);
        // Only a SUCCESSFUL read moves the last-checked clock. A failed one leaves it where it was,
        // so "last checked 4 minutes ago" stays true rather than being reset by the failure.
        setLastReadAt(Date.now());
      }
    } finally {
      setRefreshing(false);
    }
  }, [seedTracked]);

  const readProgress = React.useCallback(async (entries: Array<[string, string]>) => {
    // The same condition the batch enforces, asked again here for one reason only: so a call that
    // is about to be dropped does not flip the paint flag and re-render the table for nothing.
    if (entries.length === 0 || reading.current) {
      return;
    }
    setReadInFlight(true);
    try {
      await readProgressBatch(entries, reading, (tenantId, read) => {
        setProgress((current) => ({
          ...current,
          [tenantId]: progressAfterRead(ownEntry(current, tenantId), read),
        }));
      });
    } finally {
      setReadInFlight(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  /** Every row as the list holds it: the record, plus what this console knows about its work. */
  const entries: WorklistEntry[] = React.useMemo(
    () =>
      state.status === 'ready'
        ? state.tenants.map((tenant) => ({
            tenant,
            row: trackedRow(tenant.id, tracked, progress),
          }))
        : [],
    [state, tracked, progress],
  );

  /**
   * The list re-reads ITSELF while anything on it can still move, and stops when nothing can.
   *
   * Gated on the buckets rather than on a timer that runs for ever: a cell of settled customers
   * costs nothing, and a tab left open on a moving one keeps up without the operator pressing
   * anything. `now` is bumped on the same tick so the ages advance even when no read is due.
   */
  const anythingMoving = entries.some((entry) =>
    bucketIsMoving(tenantBucket(entry.tenant, entry.row)),
  );
  const trackedKey = Object.entries(tracked)
    .map(([id, operationId]) => `${id}:${operationId}`)
    .sort()
    .join('|');

  React.useEffect(() => {
    const pairs = trackedKey
      .split('|')
      .filter(Boolean)
      .map((pair) => pair.split(':') as [string, string]);
    if (pairs.length > 0) {
      void readProgress(pairs);
    }
    const timer = setInterval(() => {
      setNow(Date.now());
      void readProgress(
        pairs.filter(([tenantId]) => !isProgressSettled(ownEntry(progressRef.current, tenantId))),
      );
      if (anythingMoving) {
        void load();
      }
    }, PROGRESS_POLL_MS);
    return () => clearInterval(timer);
  }, [trackedKey, readProgress, anythingMoving, load]);

  /**
   * WHAT THIS ROW MAY DO — delegated whole to `operator-portal.ts`, never decided here.
   *
   * `canApproveTenant` and `tenantActionsOffered` are deliberately separate: the approval's
   * notice-outranks-state rule is what stops the button being re-offered on a customer this operator
   * has just approved, and folding it into the action list would lose that.
   */
  const rowDecision = (entry: WorklistEntry) => {
    const context = {
      lifecycleState: entry.tenant.lifecycleState,
      notice: ownEntry(notices, entry.tenant.id),
      progress: entry.row.status === 'read' ? entry.row.progress : null,
    };
    return { approve: canApproveTenant(context), actions: tenantActionsOffered(context) };
  };

  const created = (accepted: PlatformOperationAccepted | null) => {
    if (accepted) {
      setTracked((current) => ({ ...current, [accepted.tenantId]: accepted.operationId }));
    }
    void load();
  };

  const noticeChanged = () => setNotices(readApprovalNotices());

  // A customer-realm session is told the area does not exist, not that it was refused.
  if (state.status === 'hidden') {
    notFound();
  }

  const visible = sortWorklist(entries).filter((entry) =>
    matchesWorklistFilter(entry, { buckets, search }),
  );
  const counts = bucketCounts(entries);
  const needing = needsYouCount(entries);
  const cause = groupedCause(entries);
  const lastCheckedAge = coarseAge(
    lastReadAt === undefined ? undefined : new Date(lastReadAt).toISOString(),
    now,
  );

  const toggleBucket = (bucket: TenantBucket) =>
    setBuckets((current) =>
      current.includes(bucket) ? current.filter((one) => one !== bucket) : [...current, bucket],
    );

  /** How long this row has been where it is, as a word — never a fabricated zero. */
  const renderSince = (entry: WorklistEntry) => {
    const since = entryWaitingSince(entry);
    const age = coarseAge(since, now);
    if (!age) {
      return <span className="text-muted-foreground text-xs">{progressCopy('ageUnknown')}</span>;
    }
    const late = isWaitingTooLong(tenantBucket(entry.tenant, entry.row), since, now);
    return (
      <span className={late ? 'text-xs text-amber-700 dark:text-amber-400' : 'text-xs'}>
        {progressCopy(age.key, { count: age.count })}
        {/* The WORD, beside the colour and never instead of it. */}
        {late ? <span className="ml-1 font-medium">{progressCopy('late')}</span> : null}
      </span>
    );
  };

  /**
   * One customer's state as ONE SENTENCE: dot, word, and what is happening.
   *
   * The lifecycle badge is gone from the row. It carried a state-machine name — `Retention hold`,
   * `Purge approved` — beside a second, separate progress sentence, so an operator read two half
   * answers and had to join them. The bucket word is the headline and the progress line completes it.
   */
  const renderStatus = (entry: WorklistEntry) => {
    const bucket = tenantBucket(entry.tenant, entry.row);
    const sentence = progressSentence(entry.row);
    /**
     * The operation to re-read when the operator presses "Check again", or nothing.
     *
     * Hoisted out of the JSX rather than narrowed inline: a `entry.row.status === 'read'` guard in a
     * ternary does not survive into the `onClick` closure, so the compiler is right to refuse it
     * there. Giving up is only honest if the screen says it gave up and hands back the retry.
     */
    const stalledRead =
      entry.row.status === 'read' &&
      entry.row.progress.status === 'unreadable' &&
      isProgressSettled(entry.row.progress)
        ? entry.row.operationId
        : undefined;

    return (
      <span className="block" aria-live="polite">
        <span className="flex flex-wrap items-center gap-2">
          <TenantHealthDot health={tenantHealth(entry.tenant, entry.row)} />
          <span className="font-medium">{t(TENANT_BUCKET_MESSAGE_KEYS[bucket])}</span>
        </span>
        <span className="text-muted-foreground mt-1 block text-xs">
          {/* `progressSentence` chose both the sentence and its slot, so this cannot reach a key
              whose `{step}` or `{detail}` placeholder has nothing to put in it. */}
          {sentence.stepKey
            ? progressCopy(sentence.key, { step: progressCopy(sentence.stepKey) })
            : sentence.detailKey
              ? progressCopy(sentence.key, { detail: detailCopy(sentence.detailKey) })
              : progressCopy(sentence.key)}
        </span>
        {isConfigurationBehind(entry.tenant) ? (
          <span className="mt-1 block text-xs text-amber-700 dark:text-amber-400">
            {t('configurationBehind')}
          </span>
        ) : null}
        {stalledRead ? (
          <Button
            variant="outline"
            size="sm"
            className="mt-1"
            disabled={readInFlight}
            onClick={() => void readProgress([[entry.tenant.id, stalledRead]])}
          >
            {progressCopy('retryProgress')}
          </Button>
        ) : null}
      </span>
    );
  };

  const engineeringReportFor = (entry: WorklistEntry) => {
    const progressState = entry.row.status === 'read' ? entry.row.progress : undefined;
    const step =
      progressState && 'step' in progressState ? (progressState.step ?? undefined) : undefined;
    const stepKey = step ? PROVISIONING_STEP_LABEL_KEYS.get(step) : undefined;
    const detail =
      progressState &&
      (progressState.status === 'waitingOperator' || progressState.status === 'failed')
        ? progressState.detail
        : undefined;
    const detailKey = detail ? SETUP_REASON_MESSAGE_KEYS.get(detail) : undefined;
    return {
      displayName: entry.tenant.displayName,
      slug: entry.tenant.slug,
      tenantId: entry.tenant.id,
      lifecycleState: entry.tenant.lifecycleState,
      // The LIFECYCLE label, not the bucket word: engineering is being asked about this customer's
      // exact state, and "Broken" is coarser than "Setup failed".
      lifecycleLabel: lifecycleCopy(entry.tenant.lifecycleState),
      ...(entry.row.status !== 'untracked' ? { operationId: entry.row.operationId } : {}),
      ...(step ? { step } : {}),
      ...(stepKey ? { stepLabel: progressCopy(stepKey) } : {}),
      ...(detail ? { detailCode: detail } : {}),
      ...(detailKey ? { detailLabel: detailCopy(detailKey) } : {}),
      readAt: new Date(lastReadAt ?? now).toISOString(),
    };
  };

  return (
    <Card className="m-4">
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <CardTitle>{t('title')}</CardTitle>
        <div className="flex items-center gap-2">
          <CreateTenantDialog onCreated={created} />
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={refreshing}>
            <RefreshCw
              className={`mr-2 h-4 w-4 ${refreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            {t('refresh')}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {state.status === 'loading' ? (
          <p className="text-muted-foreground flex items-center gap-2 text-sm">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            {t('loading')}
          </p>
        ) : state.status === 'forbidden' ? (
          <div className="space-y-1">
            <p className="flex items-center gap-2 text-sm font-medium">
              <ShieldOff className="h-4 w-4" aria-hidden="true" />
              {t('forbiddenTitle')}
            </p>
            <p className="text-muted-foreground text-sm">{t('forbiddenDescription')}</p>
            {/* Added because "ask an administrator" sends the operator on a hunt: there is no
                role-management screen anywhere in this console. */}
            <p className="text-muted-foreground text-sm">{t('forbiddenNoGrantPath')}</p>
          </div>
        ) : state.status === 'unreachable' ? (
          <div className="space-y-2">
            <p className="text-destructive flex items-center gap-2 text-sm font-medium">
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              {t('unreachableTitle')}
            </p>
            <p className="text-muted-foreground text-sm">{t('unreachableDescription')}</p>
            <p className="text-muted-foreground text-xs">
              {t('unreachableReference', { at: new Date(now).toISOString() })}
            </p>
            <Button variant="outline" size="sm" onClick={() => void load()}>
              {t('retry')}
            </Button>
          </div>
        ) : (
          <>
            {/* THE LARGEST THING ON THE PAGE, and never a zero before a read has landed. */}
            <p className="text-xl font-semibold" aria-live="polite">
              {needing > 0 ? t('headlineNeedsYou', { count: needing }) : t('headlineClear')}
            </p>

            {/* THE SENTENCE THAT SHORTENS AN HOUR OF PRESSING REFRESH. Always over the whole board,
                and it says so, because a cause hidden by the operator's own filter is the one they
                most need told about. */}
            {cause ? (
              <div className="rounded-md border border-amber-500/40 p-3">
                <p className="text-sm">
                  {t('causeGrouped', {
                    count: cause.count,
                    cause: detailCopy(SETUP_REASON_MESSAGE_KEYS.get(cause.code) as string),
                  })}
                </p>
                <p className="text-muted-foreground mt-1 text-xs">{t('causeIncludesHidden')}</p>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground text-xs">{t('filterLabel')}</span>
              {TENANT_BUCKETS.map((bucket) => (
                <Button
                  key={bucket}
                  type="button"
                  size="sm"
                  variant={buckets.includes(bucket) ? 'default' : 'outline'}
                  aria-pressed={buckets.includes(bucket)}
                  onClick={() => toggleBucket(bucket)}
                >
                  {t(TENANT_BUCKET_MESSAGE_KEYS[bucket])} {counts[bucket]}
                </Button>
              ))}
              <span className="flex-1" />
              <Input
                className="w-56"
                value={search}
                aria-label={t('searchLabel')}
                placeholder={t('search')}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>

            <p className="text-muted-foreground text-xs">
              {refreshing
                ? t('checking')
                : lastCheckedAge
                  ? t('lastChecked', {
                      age: progressCopy(lastCheckedAge.key, { count: lastCheckedAge.count }),
                    })
                  : t('lastCheckedNever')}
              {lastCheckedIsStale(lastReadAt, now) && !refreshing ? (
                <span className="ml-1 text-amber-700 dark:text-amber-400">
                  {progressCopy('late')}
                </span>
              ) : null}
            </p>

            {state.tenants.length === 0 ? (
              <div className="space-y-1">
                <p className="text-sm font-medium">{t('emptyTitle')}</p>
                <p className="text-muted-foreground text-sm">{t('emptyDescription')}</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-muted-foreground border-b text-left">
                      <th className="py-2 pr-4 font-medium">{t('columns.customer')}</th>
                      <th className="py-2 pr-4 font-medium">{t('columns.status')}</th>
                      <th className="py-2 pr-4 font-medium">{t('columns.since')}</th>
                      <th className="py-2 pr-4 font-medium">{t('columns.hostedIn')}</th>
                      <th className="py-2 font-medium">{t('columns.actions')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {/* FILTERED-TO-EMPTY IS ITS OWN STATE, inside the table, with the chips still
                        showing and the unfiltered total stated. Otherwise it is the same blank space
                        as a failed read. */}
                    {visible.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6">
                          <p className="text-sm font-medium">{t('emptyFilteredTitle')}</p>
                          <p className="text-muted-foreground text-sm">
                            {t('emptyFilteredBody', { count: state.tenants.length })}
                          </p>
                          <Button
                            variant="outline"
                            size="sm"
                            className="mt-2"
                            onClick={() => {
                              setBuckets([...TENANT_BUCKETS]);
                              setSearch('');
                            }}
                          >
                            {t('clearFilters')}
                          </Button>
                        </td>
                      </tr>
                    ) : (
                      visible.map((entry) => (
                        <tr key={entry.tenant.id} className="border-b last:border-0">
                          <td className="py-2 pr-4 align-top">
                            <Link
                              href={
                                `/platform/tenants/${encodeURIComponent(entry.tenant.id)}` as Route
                              }
                              className="font-medium underline-offset-2 hover:underline"
                            >
                              {entry.tenant.displayName}
                            </Link>
                            <span className="text-muted-foreground block text-xs">
                              {entry.tenant.slug}
                            </span>
                          </td>
                          <td className="py-2 pr-4 align-top">{renderStatus(entry)}</td>
                          <td className="py-2 pr-4 align-top">{renderSince(entry)}</td>
                          <td className="py-2 pr-4 align-top text-xs">
                            {t('hostedInValue', {
                              region: entry.tenant.dataRegion,
                              cell: entry.tenant.cellId ?? t('cellUnassigned'),
                            })}
                          </td>
                          <td className="py-2 align-top">
                            <div className="flex flex-wrap items-center gap-2">
                              {/* Approve is a DIALOG now, not a bare click. It mails a real person a
                                  sign-in link that can never be sent again. */}
                              {rowDecision(entry).approve ? (
                                <TenantLifecycleActionDialog
                                  action="approve"
                                  tenantId={entry.tenant.id}
                                  tenantSlug={entry.tenant.slug}
                                  tenantName={entry.tenant.displayName}
                                  onAccepted={created}
                                  onNoticeChanged={noticeChanged}
                                />
                              ) : null}
                              {rowDecision(entry).actions.map((action) => (
                                <TenantLifecycleActionDialog
                                  key={action}
                                  action={action}
                                  tenantId={entry.tenant.id}
                                  tenantSlug={entry.tenant.slug}
                                  tenantName={entry.tenant.displayName}
                                  onAccepted={created}
                                  onNoticeChanged={noticeChanged}
                                />
                              ))}
                              {/* On the ROW, not one page away — design § 202. A broken customer's
                                  ending was an operator retyping a snake_case code by eye. */}
                              {NEEDS_YOU_BUCKETS.includes(tenantBucket(entry.tenant, entry.row)) ? (
                                <CopyForEngineering report={engineeringReportFor(entry)} />
                              ) : null}
                            </div>
                            {(() => {
                              const notice = ownEntry(notices, entry.tenant.id);
                              if (!notice) return null;
                              return (
                                <span className="text-muted-foreground mt-1 block text-xs">
                                  {notice.status === 'approved' ? (
                                    <CheckCircle2
                                      className="mr-1 inline h-3 w-3 align-[-1px]"
                                      aria-hidden="true"
                                    />
                                  ) : null}
                                  {approveCopy(APPROVAL_NOTICE_MESSAGE_KEYS[notice.status])}
                                </span>
                              );
                            })()}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
