'use client';

import * as React from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { AlertTriangle, CheckCircle2, Loader2, Lock, Ban } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { composeModules, readPlanFeatures } from '@/lib/platform/operator-client';
import type { PlatformReadOutcome, PlatformWriteOutcome } from '@/lib/platform/operator-portal';
import {
  COMPOSE_REFUSAL_MESSAGE_KEYS,
  moduleAccessHasSettled,
  pollModuleAccess,
  buildComposeRequest,
  capabilityProvenance,
  conflictNeedsReread,
  initialSelection,
  planFeatureRows,
  provenanceState,
  restoreDraft,
  selectionDelta,
  selectionIsUnchanged,
  toggleModule,
  type CapabilityOrigin,
  type PlanFeatures,
} from '@/lib/platform/plan-features';
import {
  forgetComposeDraft,
  readComposeDrafts,
  recordComposeDraft,
} from '@/lib/platform/plan-features-store';

/**
 * PLAN & FEATURES — the screen owner decision D15 names: "I compose any module combination for any
 * customer from my console."
 *
 * IT READS AND WRITES ON ITS OWN, separately from the customer detail read it sits inside. That is
 * deliberate: an entitlement resolution is not free, and a cell with no plan catalogue configured
 * would otherwise blank the whole customer page rather than one section of it. A failure here says
 * so here.
 *
 * EVERY DECISION IN THIS FILE IS IMPORTED, NOT MADE. `apps/web`'s jest cannot import a `.tsx` at all
 * — probed on this tree: `jsx: preserve` plus a `node` environment gives `SyntaxError: Unexpected
 * token '<'` on the first tag — so anything that could be got wrong lives in
 * `lib/platform/plan-features.ts`, which the suite can reach, and this file is left with layout and
 * with wiring those functions to the buttons. What is NOT proven by that suite is that these
 * elements are on the screen at all; that is stated in the lane's residuals rather than implied.
 */
export function PlanFeaturesSection({ tenantId }: { tenantId: string }) {
  const t = useTranslations('platform.planFeatures');
  const locale = useLocale();

  const [read, setRead] = React.useState<PlatformReadOutcome<PlanFeatures> | null>(null);
  const [selection, setSelection] = React.useState<string[]>([]);
  const [saving, setSaving] = React.useState(false);
  const [write, setWrite] = React.useState<PlatformWriteOutcome<PlanFeatures> | null>(null);
  /** A draft the operator started before this page was reloaded, and what became of it. */
  const [draftNote, setDraftNote] = React.useState<'restored' | 'discarded' | null>(null);

  /**
   * Read, then restore whatever unsaved edit this operator left behind.
   *
   * THE DRAFT IS RESTORED ONLY AGAINST THE COMPOSITION IT WAS STARTED FROM, and `restoreDraft` is
   * what decides that — see its own note. A draft over somebody else's saved change would have the
   * operator press Save and silently undo work they never saw.
   */
  const load = React.useCallback(async () => {
    const next = await readPlanFeatures(tenantId);
    setRead(next);
    if (next.status !== 'ready') return;
    const restored = restoreDraft(next.data, readComposeDrafts()[tenantId]);
    setSelection(restored.selection);
    setDraftNote(restored.restored ? 'restored' : restored.discarded ? 'discarded' : null);
    if (restored.discarded) forgetComposeDraft(tenantId);
  }, [tenantId]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const features = read?.status === 'ready' ? read.data : null;

  /**
   * KEEP ASKING UNTIL THE CUSTOMER'S ACCESS HAS CAUGHT UP.
   *
   * `moduleAccessState` is a snapshot, and this screen used to render it once and never ask again --
   * so a spinner that appeared stayed forever and the operator had to reload to learn the work had
   * finished. Measured on the cell: the repair settled four seconds after Save, and the owner
   * watched two spinners that were already done.
   *
   * The poll runs whenever the CURRENT state is `applying`, from either source, because a save is
   * not the only way to arrive at one: an operator who opens the page mid-convergence needs the same
   * answer. `cancelled` is read at both ends of every delay so leaving the page or switching tenant
   * stops it, and the result is dropped if either happened while the request was in flight.
   */
  React.useEffect(() => {
    if (moduleAccessHasSettled(features)) return;
    if (!features) return;
    let cancelled = false;
    void pollModuleAccess(features, {
      read: async () => {
        const next = await readPlanFeatures(tenantId);
        return next.status === 'ready' ? next.data : null;
      },
      sleep: (ms) =>
        new Promise((resolve) => {
          setTimeout(resolve, ms);
        }),
      cancelled: () => cancelled,
    }).then((settled) => {
      if (cancelled) return;
      setRead({ status: 'ready', data: settled });
      // The accepted-write notice carries its own copy of the answer, so it has to move too -- it is
      // the spinner the operator is actually looking at after pressing Save.
      setWrite((current) =>
        current?.status === 'accepted' ? { ...current, data: settled } : current,
      );
    });
    return () => {
      cancelled = true;
    };
  }, [features, tenantId]);

  /** A tick, written down so it survives a reload — the same promise the Approve notice makes. */
  const tick = (module: string) => {
    if (!features) return;
    const next = toggleModule(selection, module, features);
    setSelection(next);
    // A save that has been answered is no longer the answer to what is on screen.
    setWrite(null);
    setDraftNote(null);
    if (selectionIsUnchanged(features, next)) forgetComposeDraft(tenantId);
    else recordComposeDraft(tenantId, { moduleSet: next, moduleRevision: features.moduleRevision });
  };

  const discard = () => {
    if (!features) return;
    setSelection(initialSelection(features));
    setWrite(null);
    setDraftNote(null);
    forgetComposeDraft(tenantId);
  };

  /**
   * Save.
   *
   * THE REQUEST IS BUILT BY {@link buildComposeRequest}, which refuses a selection naming a module
   * this deployment cannot sell — the second, independent fence, and the reason it is not merely
   * belt-and-braces is written on that function.
   *
   * A CONFLICT RE-READS, ALWAYS. The operator is shown what is now stored rather than their own
   * ticks over a composition that has moved, because the second thing a person does after "somebody
   * else saved first" is look at what they saved.
   */
  const save = async () => {
    if (!features) return;
    const built = buildComposeRequest(features, selection);
    if (!built.ok) return;
    setSaving(true);
    try {
      const outcome = await composeModules(tenantId, built.request);
      setWrite(outcome);
      if (outcome.status === 'accepted') {
        forgetComposeDraft(tenantId);
        setRead({ status: 'ready', data: outcome.data });
        setSelection(initialSelection(outcome.data));
        setDraftNote(null);
        return;
      }
      if (conflictNeedsReread(outcome)) {
        forgetComposeDraft(tenantId);
        await load();
      }
    } finally {
      setSaving(false);
    }
  };

  const money = (unitPriceMinor: number, currency: string) =>
    new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      // Minor units. `INR 50000` minor is ₹500.00, and the formatter is given the major amount
      // because it is what decides how many decimals a currency has, not this file.
      maximumFractionDigits: 2,
    }).format(unitPriceMinor / 100);

  return (
    // THE TEST HOOKS ON THIS SECTION ARE LOAD-BEARING, not decoration. `apps/web`'s jest cannot
    // import a `.tsx` at all, so NOTHING in this repository proves any of these elements is on the
    // screen — the unit suite proves only that the rules are right. The staging Playwright case
    // (`tests/e2e/platform-plan-features.spec.ts`) is the only thing that does, and it addresses the
    // screen through these ids rather than through copy that translation would move.
    <section className="space-y-3" data-testid="plan-features-section">
      <h2 className="text-sm font-medium">{t('title')}</h2>

      {read === null ? (
        <p className="text-muted-foreground flex items-center gap-2 text-sm">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          {t('loading')}
        </p>
      ) : read.status === 'forbidden' || read.status === 'hidden' ? (
        <p className="text-muted-foreground text-sm">{t('refusedRead')}</p>
      ) : read.status === 'gone' ? (
        <p className="text-muted-foreground text-sm">{t('goneRead')}</p>
      ) : read.status !== 'ready' ? (
        <div className="space-y-2">
          <p className="text-destructive text-sm" role="alert">
            {t('unreachable')}
          </p>
          <p className="text-muted-foreground text-sm">{t('unreachableNext')}</p>
          <Button variant="outline" size="sm" onClick={() => void load()}>
            {t('retry')}
          </Button>
        </div>
      ) : (
        <PlanFeaturesBody
          features={read.data}
          selection={selection}
          saving={saving}
          write={write}
          draftNote={draftNote}
          onTick={tick}
          onSave={() => void save()}
          onDiscard={discard}
          onReread={() => void load()}
          money={money}
          t={t}
        />
      )}
    </section>
  );
}

type Copy = ReturnType<typeof useTranslations<'platform.planFeatures'>>;

function PlanFeaturesBody({
  features,
  selection,
  saving,
  write,
  draftNote,
  onTick,
  onSave,
  onDiscard,
  onReread,
  money,
  t,
}: {
  features: PlanFeatures;
  selection: string[];
  saving: boolean;
  write: PlatformWriteOutcome<PlanFeatures> | null;
  draftNote: 'restored' | 'discarded' | null;
  onTick: (module: string) => void;
  onSave: () => void;
  onDiscard: () => void;
  onReread: () => void;
  money: (unitPriceMinor: number, currency: string) => string;
  t: Copy;
}) {
  const rows = planFeatureRows(features, selection);
  const delta = selectionDelta(features, selection);
  const built = buildComposeRequest(features, selection);
  const unchanged = selectionIsUnchanged(features, selection);
  const provenance = capabilityProvenance(features);
  const provenanceKind = provenanceState(features);

  const baseRows = rows.filter((row) => row.kind === 'base');
  const moduleRows = rows.filter((row) => row.kind === 'module');
  const unsellableRows = rows.filter((row) => row.kind === 'unsellable');

  return (
    <div className="space-y-4">
      {/* THE PLAN, AND WHAT A PLAN IS NOW. D15: a tier carries capacity and service level, never a
          feature — so the sentence under it says so, or an operator reads the plan name as the
          feature set it used to be. */}
      <div className="space-y-1 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground">{t('planLabel')}</span>
          <span className="font-medium">{features.planDisplayName ?? features.planId}</span>
        </div>
        {features.planDisplayName === null ? (
          <p className="text-destructive text-xs" role="alert">
            {t('planUnknown')}
          </p>
        ) : null}
        <p className="text-muted-foreground text-xs">{t('planNote')}</p>
        {/* THREE ORIGINS ARE THREE DIFFERENT SENTENCES TO A HUMAN, and collapsing any two of them
            tells an operator something false. `operator_composed` is a SALE — somebody chose this.
            `d15_tier_migration` is an INHERITANCE — the platform guessed on the customer's behalf
            from the tier they were on before features were separated from plans. `plan_default` is
            neither: the customer was created after that separation and took the plan's default
            because nobody has composed them. The fourth line is for a plan that has no default at
            all, where the honest answer is that nothing was recorded either way. */}
        <p className="text-muted-foreground text-xs">
          {features.moduleSetOrigin === 'operator_composed'
            ? t('originComposed')
            : features.moduleSetOrigin === 'd15_tier_migration'
              ? t('originMigrated')
              : features.moduleSetOrigin === 'plan_default'
                ? t('originPlanDefault')
                : t('originNone')}
        </p>
        {/* HAS IT ACTUALLY REACHED THE CUSTOMER? Shown on every read, not only after a save, because
            the operator who comes back to this page tomorrow needs the same answer as the one who
            pressed the button — and a convergence that failed stays failed until somebody sees it.
            `converged` says nothing, deliberately: a banner on the healthy state is noise, and noise
            is what stops the other two being read. */}
        {features.moduleAccessState === 'applying' ? (
          <p className="text-muted-foreground flex items-center gap-2 text-xs">
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            {t('accessApplying')}
          </p>
        ) : null}
        {features.moduleAccessState === 'failed' ? (
          <p className="text-destructive flex items-center gap-2 text-xs" role="alert">
            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
            {t('accessFailed')}
          </p>
        ) : null}
      </div>

      {/* BASE TOOLS — shown, and with no checkbox anywhere near them (D15b). */}
      <div className="space-y-1">
        <h3 className="text-xs font-medium uppercase tracking-wide">{t('baseTitle')}</h3>
        <ul className="flex flex-wrap gap-2">
          {baseRows.map((row) => (
            <li key={row.module} data-testid={`plan-features-base-${row.module}`}>
              <Badge variant="secondary" className="gap-1">
                <Lock className="h-3 w-3" aria-hidden="true" />
                {row.module}
              </Badge>
            </li>
          ))}
        </ul>
        <p className="text-muted-foreground text-xs">{t('baseNote')}</p>
      </div>

      {/* THE MODULES — the ticks. */}
      <div className="space-y-2">
        <h3 className="text-xs font-medium uppercase tracking-wide">{t('offersTitle')}</h3>
        {moduleRows.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t('offersNone')}</p>
        ) : (
          <ul className="space-y-1">
            {moduleRows.map((row) => {
              if (row.kind !== 'module') return null;
              return (
                <li key={row.module} data-testid={`plan-features-module-${row.module}`}>
                  <label
                    className={`flex cursor-pointer items-center gap-2 rounded-md border p-2 text-sm ${
                      row.stranded ? 'border-destructive' : ''
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={row.selected}
                      onChange={() => onTick(row.module)}
                      disabled={saving}
                      className="h-4 w-4"
                    />
                    {/* THE OWNER'S SPELLING, NEVER THE PACK ID. `lnpr` is an internal key and D15
                        calls it `lpr`; the label is decided in `planFeatureRows` from what the
                        server sent, so this file cannot invent one. */}
                    <span className="flex-1">{row.label}</span>
                    {row.changed ? (
                      <Badge variant="outline" className="text-xs">
                        {t('unsaved')}
                      </Badge>
                    ) : null}
                    <span className="text-muted-foreground text-xs">
                      {row.price.kind === 'amount'
                        ? t('priceMonthly', {
                            amount: money(row.price.unitPriceMinor, row.price.currency),
                          })
                        : t('priceAbsent')}
                    </span>
                  </label>
                  {/* HELD AND NO LONGER SOLD. This tick is the ONLY way out: while it is set, the
                      whole entitlement resolution is refused and the customer reaches nothing. */}
                  {row.stranded ? (
                    <p className="text-destructive mt-1 text-xs" role="alert">
                      {t('strandedNote')}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
        <p className="text-muted-foreground text-xs">{t('priceNote')}</p>
      </div>

      {/* WHAT THIS DEPLOYMENT CANNOT SELL — present, named, and never a tick. */}
      {unsellableRows.length > 0 ? (
        <div className="space-y-1">
          <h3 className="text-xs font-medium uppercase tracking-wide">{t('unsellableTitle')}</h3>
          <ul className="space-y-1">
            {unsellableRows.map((row) => {
              if (row.kind !== 'unsellable') return null;
              return (
                <li key={row.module} className="rounded-md border border-dashed p-2 text-sm">
                  <div className="flex items-center gap-2">
                    <Ban className="text-muted-foreground h-4 w-4" aria-hidden="true" />
                    <span className="flex-1">{row.module}</span>
                  </div>
                  {/* TWO REASONS, TWO SENTENCES. "Nothing grants it" and "there is no product
                      around it" send an operator to different people. */}
                  <p className="text-muted-foreground mt-1 text-xs">
                    {row.reason === 'no_product_surface'
                      ? t('unsellableNoSurface')
                      : t('unsellableNoPack')}
                  </p>
                  {row.decisionSpelling !== row.module ? (
                    <p className="text-muted-foreground text-xs">
                      {t('unsellableNamedAs', { name: row.decisionSpelling })}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {/* SAVE — and everything that can be true about the last attempt. */}
      <div className="space-y-2 border-t pt-3">
        {draftNote === 'restored' ? (
          <p className="text-muted-foreground text-xs">{t('draftRestored')}</p>
        ) : null}
        {draftNote === 'discarded' ? (
          <p className="text-xs" role="alert">
            {t('draftDiscarded')}
          </p>
        ) : null}

        {unchanged ? (
          <p className="text-muted-foreground text-sm">{t('nothingChanged')}</p>
        ) : (
          <div className="space-y-1 text-sm">
            {delta.added.length > 0 ? (
              <p>{t('adding', { modules: delta.added.join(', ') })}</p>
            ) : null}
            {delta.removed.length > 0 ? (
              <p>{t('removing', { modules: delta.removed.join(', ') })}</p>
            ) : null}
          </div>
        )}

        {/* THE REFUSAL THE SCREEN MAKES ITSELF, before anything is sent. */}
        {!built.ok && built.reason === 'unsellable' ? (
          <p className="text-destructive text-sm" role="alert">
            {t('blockedUnsellable', { modules: built.modules.join(', ') })}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            onClick={onSave}
            disabled={saving || !built.ok}
            data-testid="plan-features-save"
          >
            {saving ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                {t('saving')}
              </>
            ) : (
              t('save')
            )}
          </Button>
          {unchanged ? null : (
            <Button variant="outline" size="sm" onClick={onDiscard} disabled={saving}>
              {t('discard')}
            </Button>
          )}
        </div>

        {write ? <WriteOutcomeNotice write={write} onReread={onReread} t={t} /> : null}
      </div>

      {/* WHY — the provenance, straight from the resolver. */}
      <details className="rounded-md border p-3">
        <summary className="cursor-pointer text-sm font-medium">{t('whyTitle')}</summary>
        {/* NO RETRY BUTTON ON EITHER BRANCH, and that is the owner's own disposition rather than a
            layout choice: the composition refusal is marked non-retryable because a stored module
            set does not become sellable by asking again, and a "try again" on a permanent refusal is
            how one bad value turns into eight saga attempts. The composition sentence points at the
            ticks above instead, which really are the remedy. */}
        {provenanceKind.kind === 'unresolved' ? (
          <p className="text-muted-foreground mt-2 text-sm" role="alert">
            {provenanceKind.fixableHere ? t('whyUnresolvedComposition') : t('whyUnresolved')}
          </p>
        ) : provenance.length === 0 ? (
          <p className="text-muted-foreground mt-2 text-sm">{t('whyNone')}</p>
        ) : (
          <dl className="mt-2 space-y-2 text-sm">
            {provenance.map((entry) => (
              <div key={entry.capability} className="flex flex-wrap gap-2">
                <dt className="font-medium">{entry.capability}</dt>
                <dd className="text-muted-foreground flex flex-wrap gap-2">
                  {entry.origins.map((origin) => (
                    <span key={`${entry.capability}:${originKey(origin)}`}>
                      {originSentence(origin, t)}
                    </span>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </details>
    </div>
  );
}

/**
 * The React key for one origin. Not `originIdentity` — that one is the DE-DUPLICATION rule and this
 * is a rendering detail; tying a list key to a security-shaped decision is how a later edit to one
 * silently changes the other.
 */
function originKey(origin: CapabilityOrigin): string {
  return origin.kind === 'grant' ? `grant:${origin.grantId}` : origin.kind;
}

/**
 * One reason, in a sentence.
 *
 * A `switch` over the discriminated union rather than a lookup, so a new origin kind added to the
 * contract is a compile error here instead of a blank row on the screen.
 */
function originSentence(origin: CapabilityOrigin, t: Copy): string {
  switch (origin.kind) {
    case 'base_tool':
      return t('whyBase');
    case 'tier_attribute':
      return t('whyTier');
    case 'module':
      return t('whyModule');
    case 'subscription':
      return t('whySubscription');
    case 'degraded':
      return t('whyDegraded');
    case 'grant':
      return origin.expiresAt ? t('whyGrant', { expires: origin.expiresAt }) : t('whyGrantForever');
  }
}

/**
 * What the last save answered.
 *
 * `unavailable` IS ITS OWN BRANCH AND IT DOES NOT SAY THE SAVE FAILED. The owner persists before it
 * replies, so an answer this console never received is an outcome nobody here can know — and telling
 * an operator "it failed" would have them press Save again over a composition that may already have
 * changed. It tells them to read it again instead, which is the only true instruction.
 */
function WriteOutcomeNotice({
  write,
  onReread,
  t,
}: {
  write: PlatformWriteOutcome<PlanFeatures>;
  onReread: () => void;
  t: Copy;
}) {
  if (write.status === 'accepted') {
    // THE COMPOSITION BEING STORED AND THE CUSTOMER BEING ABLE TO USE IT ARE TWO DIFFERENT FACTS.
    // The owner opens a role convergence and reports where it got to; one flat "saved" sentence
    // asserted the second fact on the strength of the first, which is how an operator ends up
    // telling a customer they have Forensics while the customer stares at a screen they cannot open.
    const applied = write.data.moduleAccessState;
    if (applied === 'failed') {
      return (
        <p className="text-destructive flex items-center gap-2 text-sm" role="alert">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          {t('savedNotApplied')}
        </p>
      );
    }
    return (
      <p className="flex items-center gap-2 text-sm">
        {applied === 'applying' ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : (
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
        )}
        {applied === 'applying' ? t('savedApplying') : t('savedConverged')}
      </p>
    );
  }
  if (write.status === 'refused') {
    return <p className="text-sm">{t('refusedForbidden')}</p>;
  }
  if (write.status === 'hidden') {
    return <p className="text-sm">{t('refusedGone')}</p>;
  }
  if (write.status === 'unavailable') {
    return (
      <div className="space-y-2">
        <p className="text-destructive flex items-center gap-2 text-sm" role="alert">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          {t('unknownOutcome')}
        </p>
        <Button variant="outline" size="sm" onClick={onReread}>
          {t('rereadNow')}
        </Button>
      </div>
    );
  }

  // `rejected` and `conflict`. The owner's own code picks the sentence; a code this build has no
  // sentence for degrades to the general one rather than putting a machine token on the screen.
  const key = write.code ? COMPOSE_REFUSAL_MESSAGE_KEYS.get(write.code) : undefined;
  return (
    <div className="space-y-2">
      <p className="text-sm" role="alert">
        {key === 'refusedNotSellable'
          ? t('refusedNotSellable')
          : key === 'refusedConflict'
            ? t('refusedConflict')
            : key === 'refusedLifecycle'
              ? t('refusedLifecycle')
              : key === 'refusedGone'
                ? t('refusedGone')
                : key === 'refusedInvalid'
                  ? t('refusedInvalid')
                  : t('refusedOther')}
      </p>
      {write.status === 'conflict' ? (
        <Button variant="outline" size="sm" onClick={onReread}>
          {t('rereadNow')}
        </Button>
      ) : null}
    </div>
  );
}
