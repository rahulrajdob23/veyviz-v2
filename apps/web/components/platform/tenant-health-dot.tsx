'use client';

import * as React from 'react';
import { useTranslations } from 'next-intl';
import { TENANT_HEALTH_MESSAGE_KEYS, type TenantHealth } from '@/lib/platform/operator-portal';

/**
 * One customer's health, at a glance — a dot AND a word.
 *
 * THE WORD IS NOT DECORATION AND THE DOT IS. Colour alone carries no meaning here: the circle is
 * `aria-hidden`, and the sentence beside it is what a screen reader announces and what a
 * colour-blind operator reads. Six answers, one word each — see `DESIGN.md` § 1 for the table and
 * for why `unknown` is not folded into `working`.
 *
 * `showLabel={false}` is for the dense list, where the word would triple the column width. The
 * label is then the element's ACCESSIBLE NAME rather than being dropped: a `title` and an
 * `aria-label` carrying the same sentence, so hovering and screen-reading both still answer.
 * There is no variant of this component where colour is the only signal.
 */
export function TenantHealthDot({
  health,
  showLabel = true,
}: {
  health: TenantHealth;
  showLabel?: boolean;
}) {
  const t = useTranslations('platform.health');
  const label = t(TENANT_HEALTH_MESSAGE_KEYS[health]);

  return (
    <span
      className="inline-flex items-center gap-2 text-xs"
      {...(showLabel ? {} : { title: label, 'aria-label': label, role: 'img' })}
    >
      <span
        aria-hidden="true"
        className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${DOT_CLASSES[health]}`}
      />
      {showLabel ? <span className={TEXT_CLASSES[health]}>{label}</span> : null}
    </span>
  );
}

/**
 * Written out per value rather than built by interpolation, for the reason the plan and region
 * label maps state: Tailwind only ships a class it can see as a literal, so a template string
 * would compile to a dot with no colour at all in a production build.
 */
const DOT_CLASSES: Record<TenantHealth, string> = {
  healthy: 'bg-emerald-500',
  working: 'bg-blue-500 animate-pulse',
  attention: 'bg-amber-500',
  failed: 'bg-destructive',
  // Hollow: deliberately off is not a warning, and a filled grey dot reads as one more thing
  // demanding attention in a column an operator scans for the ones that do.
  stopped: 'border border-muted-foreground bg-transparent',
  // Ringed, so "we do not know" is visibly distinct from "deliberately off" at a glance, which is
  // the single most important difference in this column.
  unknown: 'bg-muted-foreground ring-2 ring-muted-foreground/40',
};

const TEXT_CLASSES: Record<TenantHealth, string> = {
  healthy: 'text-muted-foreground',
  working: 'text-muted-foreground',
  attention: 'text-amber-700 dark:text-amber-400',
  failed: 'text-destructive',
  stopped: 'text-muted-foreground',
  unknown: 'text-muted-foreground',
};
