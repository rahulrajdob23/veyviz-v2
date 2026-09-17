'use client';

import * as React from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Loader2,
  Mail,
  RefreshCw,
  ShieldOff,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { CopyForEngineering } from '@/components/platform/copy-for-engineering';
import { PlanFeaturesSection } from '@/components/platform/plan-features-section';
import { TenantHealthDot } from '@/components/platform/tenant-health-dot';
import { TenantLifecycleActionDialog } from '@/components/platform/tenant-lifecycle-action-dialog';
import { readOperation, readTenant } from '@/lib/platform/operator-client';
import {
  APPROVAL_NOTICE_MESSAGE_KEYS,
  PROVISIONING_STEP_LABEL_KEYS,
  SETUP_NEXT_ACTION_KEYS,
  SETUP_REASON_MESSAGE_KEYS,
  STEP_STATE_MESSAGE_KEYS,
  TENANT_BUCKET_MESSAGE_KEYS,
  canApproveTenant,
  coarseAge,
  diagnoseSetup,
  invitationMessageKey,
  invitationOutcome,
  isConfigurationBehind,
  isWaitingTooLong,
  isoInstant,
  lastCheckedIsStale,
  noActionReason,
  operationWorkKey,
  ownEntry,
  provisioningStateFromOperation,
  stepElapsedAge,
  stepReasonPrefixKey,
  tenantActionsOffered,
  tenantBucket,
  tenantHealth,
  type ApprovalNotice,
  type EngineeringReportInput,
  type PlatformOperationSummary,
  type PlatformReadOutcome,
  type PlatformTenantSummary,
  type TenantSetupDiagnosis,
  type TimelineStep,
} from '@/lib/platform/operator-portal';
import { readApprovalNotices } from '@/lib/platform/approval-notice-store';

/**
 * ONE CUSTOMER: who they are, how to reach them, what is happening, and what you can do about it.
 *
 * RE-ORDERED, and the order is the change. What shipped was Identity, then the verdict, then the
 * action bar — so on a stuck customer the operator scrolled past a timeline of unknown length to
 * reach the button that would unstick them. The verdict and the action bar are now the first thing
 * under the header, and everything below them is evidence for a decision already presented.
 *
 * IT ANSWERS FROM THE OPERATION RECORD, which is the only place the truth lives: a parked operation
 * leaves `lifecycleState` at `PROVISIONING`, so the badge alone cannot tell "being set up" from
 * "stopped and waiting for a human since Tuesday".
 *
 * THE CONTACT SECTION IS THE OWNER'S OWN REQUEST — "ensure the customer detail are shown when
 * clicked on the customer name including the phone number and address". It is expanded by default
 * and it is the only place in the product those three fields appear.
 */
export function TenantDetailWorkspace({ tenantId }: { tenantId: string }) {
  const t = useTranslations('platform.detail');
  const lifecycle = useTranslations('platform.lifecycle');
  const inventory = useTranslations('platform.inventory');
  const approveCopy = useTranslations('platform.approve');
  // The step sentences already exist for the list's progress line. Reused rather than duplicated:
  // two catalogs of the same steps is two places for one of them to drift into a machine id.
  const progressCopy = useTranslations('platform.provisioning');
  const locale = useLocale();

  const [tenant, setTenant] = React.useState<PlatformReadOutcome<PlatformTenantSummary> | null>(
    null,
  );
  /**
   * The customer's setup record, or the reason there is none.
   *
   * `noRecord` is its own answer and is NOT a failed read: the contract says an absent
   * `currentOperationId` means the customer has no operation at all — a row imported rather than
   * created through this console. Collapsing it into "could not be read" is the mistake this screen
   * has already shipped once.
   */
  const [operation, setOperation] = React.useState<
    PlatformReadOutcome<PlatformOperationSummary> | { status: 'noRecord' } | null
  >(null);
  const [notice, setNotice] = React.useState<ApprovalNotice | undefined>(undefined);
  /**
   * A re-read is out, and the screen keeps showing the last good answer while it is.
   *
   * Distinct from `tenant === null`, which means "nothing has ever been read" and is the only state
   * entitled to replace the card with a spinner.
   */
  const [refreshing, setRefreshing] = React.useState(false);
  const [now, setNow] = React.useState(() => Date.now());
  const [lastReadAt, setLastReadAt] = React.useState<number | undefined>(undefined);

  React.useEffect(() => {
    setNotice(ownEntry(readApprovalNotices(), tenantId));
  }, [tenantId]);

  /**
   * Read the customer, then the setup record the customer NAMES.
   *
   * SEQUENTIAL, AND THAT IS THE FIX. The two reads used to run in parallel because "neither depends on
   * the other" — but the second one was `GET /api/platform/tenants/:id/operations`, a route no gateway
   * has ever served, so it answered `unreachable` for every customer and this screen said "their setup
   * record could not be read" about every customer whose record reads perfectly.
   *
   * IT IS STILL THE SINGLE-OPERATION ROUTE, deliberately. The design review asks for an "Earlier runs"
   * section built on `GET platform/tenants/:id/operations` — and that route does not exist on the
   * gateway to this day: `platform-tenants.controller.ts` serves `@Get('tenants')`,
   * `@Get('tenants/:id')` and `@Get('operations/:operationId')` and nothing else. Building the section
   * would 502 for every customer, which is the exact defect this docblock records being fixed once
   * already. It is named in the lane's residuals instead of half-built.
   */
  const load = React.useCallback(async () => {
    // A REFRESH NEVER BLANKS THE SCREEN. This used to set both reads back to `null`, which is the
    // first-load state, so the whole card body was replaced by a spinner and every fact an operator was
    // reading — the state, the step, how long it had been there — vanished for the length of two round
    // trips.
    setRefreshing(true);
    try {
      const nextTenant = await readTenant(tenantId);
      setTenant(nextTenant);
      setNow(Date.now());
      if (nextTenant.status !== 'ready') {
        // No id to read with, and no claim made about a record this screen never asked for.
        setOperation(null);
        return;
      }
      setLastReadAt(Date.now());
      const operationId = nextTenant.data.currentOperationId;
      setOperation(operationId ? await readOperation(operationId) : { status: 'noRecord' });
    } finally {
      setRefreshing(false);
    }
  }, [tenantId]);

  React.useEffect(() => {
    void load();
  }, [load]);

  /** Keeps the relative ages ticking without a read. A stopped clock reads as a stopped customer. */
  React.useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  /** Any accepted write: say so, and re-read. The screen never states the new state from memory. */
  const changed = () => void load();
  const noticeChanged = () => setNotice(ownEntry(readApprovalNotices(), tenantId));

  // A customer-realm session is told the area does not exist, not that it was refused.
  if (tenant?.status === 'hidden' || operation?.status === 'hidden') {
    notFound();
  }

  const formatInstant = (value: string | undefined) => {
    const instant = isoInstant(value);
    // "time not recorded" rather than an epoch, an Invalid Date, or a silent blank. A timestamp
    // this console cannot read is a fact about this console, and it is short enough to say.
    return instant
      ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(instant)
      : t('timeNotRecorded');
  };

  const stepLabel = (step: string | undefined) => {
    if (!step) return t('unnamedStep');
    const key = PROVISIONING_STEP_LABEL_KEYS.get(step);
    // `step` is a MACHINE IDENTIFIER. It is named only when this build has a sentence for it;
    // otherwise the screen says so rather than putting `bootstrap-iam-roles` in front of a person.
    return key ? progressCopy(key) : t('unnamedStep');
  };

  const reasonLabel = (code: string | undefined) => {
    if (!code) return t('unnamedReason');
    const key = SETUP_REASON_MESSAGE_KEYS.get(code);
    // `detailSafe` and `failureCode` are MACHINE TOKENS, exactly like `step` above. Every value the
    // owner can write is a snake_case id out of `TENANCY_DETAIL_CODES` /
    // `TENANCY_OPERATION_ERROR_CODES`, so this screen said "Waiting on: placement_cell_not_configured"
    // to the operator it exists to unblock. A code with no sentence says so, rather than printing it.
    return key ? t(key) : t('unnamedReason');
  };

  const durationLabel = (age: { key: string; count: number } | undefined) =>
    age ? progressCopy(age.key, { count: age.count }) : progressCopy('ageUnknown');

  /**
   * Everything the two decision functions need, assembled once.
   *
   * `progress` is derived from the operation THIS screen read, through the same function the list's poll
   * uses — not a second reading of the record. Both screens must reach the same answer about what a
   * customer may do, or the same customer offers different buttons in two places.
   */
  const decisionContext = {
    lifecycleState: tenant?.status === 'ready' ? tenant.data.lifecycleState : '',
    notice,
    progress:
      operation && operation.status === 'ready'
        ? provisioningStateFromOperation(operation.data)
        : null,
  };

  const readTenantData = tenant?.status === 'ready' ? tenant.data : undefined;
  const readOperationData = operation?.status === 'ready' ? operation.data : undefined;
  /** The `{work}` noun, so this screen stops calling a removal a "setup". */
  const work = t(operationWorkKey(readOperationData?.operationType));
  const lastCheckedAge = coarseAge(
    lastReadAt === undefined ? undefined : new Date(lastReadAt).toISOString(),
    now,
  );

  const diagnosis = readOperationData ? diagnoseSetup(readOperationData) : undefined;
  const engineeringInput: EngineeringReportInput | undefined = readTenantData
    ? {
        displayName: readTenantData.displayName,
        slug: readTenantData.slug,
        tenantId: readTenantData.id,
        lifecycleState: readTenantData.lifecycleState,
        lifecycleLabel: lifecycle(readTenantData.lifecycleState),
        ...(readTenantData.currentOperationId
          ? { operationId: readTenantData.currentOperationId }
          : {}),
        ...(readOperationData?.operationType
          ? { operationType: readOperationData.operationType }
          : {}),
        ...(diagnosis && 'step' in diagnosis && diagnosis.step
          ? { step: diagnosis.step, stepLabel: stepLabel(diagnosis.step) }
          : {}),
        ...(diagnosis && 'code' in diagnosis && diagnosis.code
          ? { failureCode: diagnosis.code }
          : {}),
        ...(diagnosis && 'detail' in diagnosis && diagnosis.detail
          ? { detailCode: diagnosis.detail, detailLabel: reasonLabel(diagnosis.detail) }
          : {}),
        readAt: new Date(lastReadAt ?? now).toISOString(),
      }
    : undefined;

  return (
    <Card className="m-4">
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div className="space-y-1">
          <Button variant="ghost" size="sm" asChild>
            <Link href="/platform">
              <ArrowLeft className="mr-2 h-4 w-4" aria-hidden="true" />
              {t('backToList')}
            </Link>
          </Button>
          <CardTitle>{readTenantData ? readTenantData.displayName : t('titleFallback')}</CardTitle>
          <CardDescription>
            {readTenantData ? readTenantData.slug : t('description')}
          </CardDescription>
        </div>
        <div className="space-y-1 text-right">
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={refreshing}>
            {/* The space before `animate-spin` was missing, so the class compiled to
                `w-4animate-spin` and this spinner had never once spun. */}
            <RefreshCw
              className={`mr-2 h-4 w-4 ${refreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            {refreshing ? t('refreshing') : inventory('refresh')}
          </Button>
          <p className="text-muted-foreground text-xs">
            {refreshing
              ? inventory('checking')
              : lastCheckedAge
                ? inventory('lastChecked', { age: durationLabel(lastCheckedAge) })
                : inventory('lastCheckedNever')}
            {lastCheckedIsStale(lastReadAt, now) && !refreshing ? (
              <span className="ml-1 text-amber-700 dark:text-amber-400">
                {progressCopy('late')}
              </span>
            ) : null}
          </p>
        </div>
      </CardHeader>

      <CardContent className="space-y-6">
        {/* WHAT THIS OPERATOR DID, AND IT SURVIVES A RELOAD. `approved` says the approval is recorded
            and points at the invitation line below; `interrupted` says the outcome is unknown, which
            is the only true thing to say about a request whose tab was reloaded before the answer. */}
        {notice ? (
          <p className="text-muted-foreground flex items-center gap-2 text-sm" aria-live="polite">
            <CheckCircle2 className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
            {approveCopy(APPROVAL_NOTICE_MESSAGE_KEYS[notice.status])}
          </p>
        ) : null}

        {tenant === null ? (
          <p className="text-muted-foreground flex items-center gap-2 text-sm">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            {t('loading')}
          </p>
        ) : tenant.status === 'forbidden' ? (
          <div className="space-y-1">
            <p className="flex items-center gap-2 text-sm font-medium">
              <ShieldOff className="h-4 w-4" aria-hidden="true" />
              {inventory('forbiddenTitle')}
            </p>
            <p className="text-muted-foreground text-sm">{inventory('forbiddenDescription')}</p>
            <p className="text-muted-foreground text-sm">{inventory('forbiddenNoGrantPath')}</p>
          </div>
        ) : tenant.status === 'gone' ? (
          <div className="space-y-1">
            <p className="text-sm font-medium">{t('goneTitle')}</p>
            <p className="text-muted-foreground text-sm">{t('goneDescription')}</p>
          </div>
        ) : tenant.status === 'unreachable' ? (
          <div className="space-y-2">
            <p
              className="text-destructive flex items-center gap-2 text-sm font-medium"
              role="alert"
            >
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              {t('unreachableTitle')}
            </p>
            <p className="text-muted-foreground text-sm">{t('unreachableDescription')}</p>
            <Button variant="outline" size="sm" onClick={() => void load()}>
              {inventory('retry')}
            </Button>
          </div>
        ) : (
          <>
            {/* 2. THE VERDICT AND THE ACTION BAR, SIDE BY SIDE, ABOVE EVERYTHING. This is the move:
                   the action bar came up from position 3, below a timeline of unknown length. */}
            <section className="grid gap-4 sm:grid-cols-[2fr_1fr]">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-3">
                  <TenantHealthDot health={tenantHealth(tenant.data, { status: 'untracked' })} />
                  <span className="text-sm font-medium">
                    {inventory(
                      TENANT_BUCKET_MESSAGE_KEYS[
                        tenantBucket(tenant.data, { status: 'untracked' })
                      ],
                    )}
                  </span>
                </div>
                {operation === null ? (
                  <p className="text-muted-foreground flex items-center gap-2 text-sm">
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    {t('setupLoading')}
                  </p>
                ) : operation.status === 'forbidden' ? (
                  <p className="text-muted-foreground text-sm">{t('setupForbidden')}</p>
                ) : operation.status === 'noRecord' ? (
                  // NOT a failed read: an absent `currentOperationId` means the customer has no
                  // setup record at all.
                  <p className="text-muted-foreground text-sm">{t('setupNone')}</p>
                ) : operation.status !== 'ready' ? (
                  <div className="space-y-2">
                    <p className="text-destructive text-sm" role="alert">
                      {t('setupUnreadable')}
                    </p>
                    <p className="text-muted-foreground text-sm">{t('setupUnreadableNext')}</p>
                    <Button variant="outline" size="sm" onClick={() => void load()}>
                      {inventory('retry')}
                    </Button>
                  </div>
                ) : (
                  <Diagnosis
                    diagnosis={diagnoseSetup(operation.data)}
                    work={work}
                    t={t}
                    formatInstant={formatInstant}
                    stepLabel={stepLabel}
                    reasonLabel={reasonLabel}
                  />
                )}
                {/* THE STANDING SENTENCE UNDER A REMOVED CUSTOMER. It never says "permanently
                    deleted": payment records and the record of messages we sent survive, by the
                    owner's own ruling, and that is what a customer would quote back. */}
                {tenant.data.lifecycleState === 'DELETED' ? (
                  <p className="text-muted-foreground text-sm">{t('deletionSurvivors')}</p>
                ) : null}
              </div>

              <div className="space-y-2">
                <h2 className="text-sm font-medium">{t('actionsTitle')}</h2>
                <div className="flex flex-wrap items-center gap-2">
                  {/* THE SAME PURE FUNCTIONS THE LIST CALLS. Approve is a dialog on both screens now
                      — it mails a real person a link that can never be sent again — and this screen
                      is the one that can name the address, because it reads the whole record. */}
                  {canApproveTenant(decisionContext) ? (
                    <TenantLifecycleActionDialog
                      action="approve"
                      tenantId={tenantId}
                      tenantSlug={tenant.data.slug}
                      tenantName={tenant.data.displayName}
                      adminEmail={tenant.data.adminEmail}
                      onAccepted={changed}
                      onNoticeChanged={noticeChanged}
                    />
                  ) : null}
                  {tenantActionsOffered(decisionContext).map((action) => (
                    <TenantLifecycleActionDialog
                      key={action}
                      action={action}
                      tenantId={tenantId}
                      tenantSlug={tenant.data.slug}
                      tenantName={tenant.data.displayName}
                      onAccepted={changed}
                      onNoticeChanged={noticeChanged}
                    />
                  ))}
                  {!canApproveTenant(decisionContext) &&
                  tenantActionsOffered(decisionContext).length === 0 ? (
                    // Never an empty space, and never a bare shrug either: a blank here is worse
                    // than a sentence, because the operator cannot tell "nothing to do" from
                    // "this screen failed to draw the button".
                    <p className="text-muted-foreground text-sm">
                      {t(noActionReason(decisionContext))}
                    </p>
                  ) : null}
                </div>
              </div>
            </section>

            {/* 3. CONTACT — expanded by default, the section the owner asked for. */}
            <section className="space-y-2">
              <h2 className="text-sm font-medium">{t('contactTitle')}</h2>
              <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                <Field label={t('contactAdminEmail')} value={tenant.data.adminEmail} t={t} />
                <Field label={t('contactPhone')} value={tenant.data.contactPhone} t={t} />
                <Field label={t('contactAddress')} value={tenant.data.businessAddress} t={t} />
              </dl>
              <p className="text-muted-foreground text-xs">{t('contactNote')}</p>
            </section>

            {/* 3b. PLAN & FEATURES — owner decision D15's console requirement, and the screen his
                   own acceptance standard names: "I compose any module combination for any customer
                   from my console."

                   IT READS AND WRITES ON ITS OWN rather than being fed from this screen's state, and
                   that is the point of it being a component rather than another block here: an
                   entitlement resolution is not free, and a cell with no plan catalogue configured
                   would otherwise take this whole page down instead of one section of it. */}
            <PlanFeaturesSection tenantId={tenantId} />

            {/* 4. IDENTITY — collapsed. It is reference, not a decision. */}
            <details className="rounded-md border p-3">
              <summary className="cursor-pointer text-sm font-medium">{t('identityShow')}</summary>
              <dl className="mt-2 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                {/* The single most useful copyable string on this page, and nothing rendered it. */}
                <Field label={t('workspaceUrl')} value={tenant.data.slug} t={t} />
                <Field label={t('dataRegion')} value={tenant.data.dataRegion} t={t} />
                <Field
                  label={t('hostedIn')}
                  value={tenant.data.cellId ?? inventory('cellUnassigned')}
                  t={t}
                />
                <Field label={t('planCode')} value={tenant.data.planId} t={t} />
                <Field label={t('isolation')} value={tenant.data.isolationTier} t={t} />
              </dl>
              <p className="text-muted-foreground mt-2 text-xs">{t('planCodeNote')}</p>
              {isConfigurationBehind(tenant.data) ? (
                <Badge variant="secondary" className="mt-2">
                  {inventory('configurationBehind')}
                </Badge>
              ) : null}
            </details>

            {/* 5. WHAT HAS HAPPENED — the story, in steps. */}
            <section className="space-y-2">
              <h2 className="text-sm font-medium">{t('whyTitle')}</h2>
              {operation?.status === 'ready' ? (
                <>
                  {/* Answered from the step that actually sends the mail, rather than at the moment
                      of approval where it would not yet be true — and it now NAMES the address,
                      which it could not before `adminEmail` reached the tenant read. */}
                  <p className="text-muted-foreground flex items-center gap-2 text-sm">
                    <Mail className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
                    {t(
                      invitationMessageKey(
                        invitationOutcome(operation.data),
                        tenant.data.adminEmail,
                      ),
                      { email: tenant.data.adminEmail ?? '' },
                    )}
                  </p>
                  <Timeline
                    operation={operation.data}
                    now={now}
                    t={t}
                    formatInstant={formatInstant}
                    stepLabel={stepLabel}
                    reasonLabel={reasonLabel}
                    durationLabel={durationLabel}
                    progressCopy={progressCopy}
                  />
                </>
              ) : null}
            </section>

            {/* 6. TECHNICAL DETAILS — collapsed, and the ONLY place on this console where a machine
                   token may be the primary text, because quoting it is its purpose. */}
            <details className="rounded-md border p-3">
              <summary className="cursor-pointer text-sm font-medium">
                {t('technicalTitle')}
              </summary>
              <p className="text-muted-foreground mt-2 text-xs">{t('technicalNote')}</p>
              <dl className="mt-2 grid gap-x-6 gap-y-1 font-mono text-xs sm:grid-cols-2">
                <Field label={t('internalId')} value={tenant.data.id} t={t} />
                <Field label={t('operationIdLabel')} value={tenant.data.currentOperationId} t={t} />
                <Field
                  label={t('operationTypeLabel')}
                  value={readOperationData?.operationType}
                  t={t}
                />
                <Field label={t('failureCodeLabel')} value={readOperationData?.failureCode} t={t} />
              </dl>
              {engineeringInput ? (
                <CopyForEngineering report={engineeringInput} className="mt-3 block" />
              ) : null}
            </details>
          </>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * One labelled fact, or the statement that nobody recorded one.
 *
 * `Not recorded` IS GREY AND IS NEVER A BLANK CELL, and that is the whole reason this component
 * gained a branch. Absence on this screen is a fact an operator acts on — there is nobody to phone —
 * and a blank looks like a rendering fault while an em dash looks like a value that did not fit.
 */
function Field({ label, value, t }: { label: string; value: string | undefined; t: Copy }) {
  return (
    <div className="flex gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={value ? '' : 'text-muted-foreground italic'}>{value || t('notRecorded')}</dd>
    </div>
  );
}

type Copy = (key: string, values?: Record<string, string | number>) => string;

/**
 * The verdict. Every branch says WHAT, WHEN, and WHAT NEXT — there is no branch that renders a
 * spinner, and no branch that renders nothing.
 *
 * `{work}` is what stops it calling a suspension a "setup". `operationType` was parsed by the schema
 * and read by no screen, so an operator watching a removal stall read "Setup failed at turning off
 * their access".
 */
function Diagnosis({
  diagnosis,
  work,
  t,
  formatInstant,
  stepLabel,
  reasonLabel,
}: {
  diagnosis: TenantSetupDiagnosis;
  work: string;
  t: Copy;
  formatInstant: (value: string | undefined) => string;
  stepLabel: (step: string | undefined) => string;
  reasonLabel: (code: string | undefined) => string;
}) {
  const nextAction = t(SETUP_NEXT_ACTION_KEYS[diagnosis.kind]);

  const headline =
    diagnosis.kind === 'unreadable'
      ? t('setupUnreadable')
      : diagnosis.kind === 'inFlight'
        ? t('whyInFlight', {
            work,
            step: stepLabel(diagnosis.step),
            since: formatInstant(diagnosis.since),
          })
        : diagnosis.kind === 'waitingApproval'
          ? t('whyWaitingApproval', { since: formatInstant(diagnosis.since) })
          : diagnosis.kind === 'waitingOperator'
            ? t('whyWaitingOperator', {
                step: stepLabel(diagnosis.step),
                since: formatInstant(diagnosis.since),
              })
            : diagnosis.kind === 'failed'
              ? t('whyFailed', {
                  work,
                  step: stepLabel(diagnosis.step),
                  at: formatInstant(diagnosis.at),
                })
              : diagnosis.kind === 'done'
                ? t('whyDone', { work, at: formatInstant(diagnosis.at) })
                : t('whyUnknownState');

  // On a failure the ERROR CODE is a reason in its own right when no detail was recorded, and it is
  // the only one there is.
  const waitingOn =
    diagnosis.kind === 'waitingOperator'
      ? diagnosis.detail
      : diagnosis.kind === 'failed'
        ? (diagnosis.detail ?? diagnosis.code)
        : undefined;

  return (
    <div className="space-y-2 rounded-md border p-3" aria-live="polite">
      <p className="flex items-center gap-2 text-base font-medium">
        {diagnosis.kind === 'failed' ? (
          <AlertTriangle className="text-destructive h-4 w-4 flex-shrink-0" aria-hidden="true" />
        ) : null}
        {headline}
      </p>
      {waitingOn ? (
        <p className="text-muted-foreground text-sm">
          {t('waitingOn', { detail: reasonLabel(waitingOn) })}
        </p>
      ) : diagnosis.kind === 'waitingOperator' || diagnosis.kind === 'failed' ? (
        // It did not say. Better than silence, and better than inventing a cause.
        <p className="text-muted-foreground text-sm">{t('waitingOnUnstated')}</p>
      ) : null}
      <p className="text-sm">{nextAction}</p>
    </div>
  );
}

/**
 * The story, step by step, under the answer.
 *
 * FOUR CHANGES, EACH ANSWERING A QUESTION THE OLD ROW COULD NOT:
 *
 *  - ELAPSED rather than two clock times. `started 14:02, finished 14:05` handed an operator two
 *    timestamps and asked them to subtract; what they want to know is three minutes or three days.
 *  - `attemptCount` is RENDERED, on the failed or parked step only. It was parsed by the schema and
 *    shown nowhere, and on a healthy step it would read as a fault.
 *  - A step's `detailSafe` gets a LABEL. Those sentences are written as narration, so an unlabelled
 *    fragment left nothing on the row saying whether it was a success note or the cause of a stall.
 *  - STEPS NOT YET REACHED ARE NOT RENDERED. Only recorded `stepResults` appear; a greyed future step
 *    implies something is coming, which is exactly the false reassurance a parked operation gives.
 */
function Timeline({
  operation,
  now,
  t,
  formatInstant,
  stepLabel,
  reasonLabel,
  durationLabel,
  progressCopy,
}: {
  operation: PlatformOperationSummary;
  now: number;
  t: Copy;
  formatInstant: (value: string | undefined) => string;
  stepLabel: (step: string | undefined) => string;
  reasonLabel: (code: string | undefined) => string;
  durationLabel: (age: { key: string; count: number } | undefined) => string;
  progressCopy: Copy;
}) {
  if (operation.stepResults.length === 0) {
    return <p className="text-muted-foreground text-sm">{t('timelineEmpty')}</p>;
  }

  const unfinished = (step: TimelineStep) => step.state !== 'SUCCEEDED';

  return (
    <ol className="space-y-3 text-sm">
      {operation.stepResults.map((step, index) => {
        const stateKey = STEP_STATE_MESSAGE_KEYS.get(step.state);
        const age = stepElapsedAge(step, now);
        const running = !step.completedAt;
        const late = running && isWaitingTooLong('settingUp', step.startedAt, now);
        return (
          <li key={`${step.step}-${index}`}>
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="font-medium">{stepLabel(step.step)}</span>
              <span className="text-muted-foreground">
                {stateKey ? t(stateKey) : t('stepStateUnknown')}
              </span>
              <span
                className={
                  late
                    ? 'text-xs text-amber-700 dark:text-amber-400'
                    : 'text-muted-foreground text-xs'
                }
              >
                {step.startedAt
                  ? t(running ? 'timelineSoFar' : 'timelineTook', {
                      started: formatInstant(step.startedAt),
                      duration: durationLabel(age),
                    })
                  : t('timelineStartUnknown')}
                {late ? <span className="ml-1 font-medium">{progressCopy('late')}</span> : null}
              </span>
            </div>
            {step.detailSafe ? (
              <p className="text-muted-foreground text-xs">
                {t(stepReasonPrefixKey(step.state), { detail: reasonLabel(step.detailSafe) })}
              </p>
            ) : null}
            {/* Attempts and the retry clock belong BESIDE THE STEP THEY DESCRIBE. They used to sit in
                the diagnosis panel, divorced from the failure, and the attempt count was never shown
                at all. Only on a step that is not succeeding: on a healthy row it reads as a fault. */}
            {unfinished(step) ? (
              <p className="text-muted-foreground text-xs">
                {operation.attemptCount !== undefined
                  ? `${t('attemptsMade', { count: operation.attemptCount })} · `
                  : ''}
                {operation.nextAttemptAt
                  ? t('retryScheduled', { at: formatInstant(operation.nextAttemptAt) })
                  : t('retryExhausted')}
              </p>
            ) : null}
            {/* The failure code is a REFERENCE TO QUOTE, not an explanation — and it belongs here,
                on the step that failed, rather than in a panel two sections away. */}
            {step.state === 'FAILED' && operation.failureCode ? (
              <p className="text-muted-foreground text-xs">
                {t('failureCode', { code: operation.failureCode })}
              </p>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
