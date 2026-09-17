'use client';

import * as React from 'react';
import { useTranslations } from 'next-intl';
import { Check, ClipboardCopy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { engineeringReport, type EngineeringReportInput } from '@/lib/platform/operator-portal';

/**
 * HOW A BROKEN CUSTOMER'S STORY LEAVES THIS CONSOLE.
 *
 * Named seven times in `docs/platform/operator-console-design.md` — in states 6, 7 and 9, in the
 * action table, and as "the entire buildable value of this tab for a broken row" — and implemented
 * nowhere. What an operator actually did instead was read a snake_case code off the screen and
 * retype it into a chat window by eye.
 *
 * `navigator.clipboard.writeText` and nothing else. A clipboard library for one call is the kind of
 * dependency this repository pays for later.
 *
 * IT REFUSES QUIETLY RATHER THAN SILENTLY. A browser that denies clipboard permission, or a page
 * served without a secure context, rejects the promise — and a button that appears to have worked
 * and has not is worse than one that says so. The failure sentence tells the operator to select the
 * text themselves, which always works.
 *
 * WHAT IT COPIES is decided by {@link engineeringReport}, next door, where a test drives it: the
 * rendered sentences AND the references, and never the administrator email, phone or postal address.
 * That string gets pasted into a chat window, which is a wider audience than this screen.
 */
export function CopyForEngineering({
  report,
  className,
}: {
  report: EngineeringReportInput;
  className?: string;
}) {
  const t = useTranslations('platform.detail');
  const [state, setState] = React.useState<'idle' | 'copied' | 'failed'>('idle');

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(engineeringReport(report));
      setState('copied');
    } catch {
      setState('failed');
    }
  };

  return (
    <span className={className}>
      <Button type="button" variant="outline" size="sm" onClick={() => void copy()}>
        {state === 'copied' ? (
          <Check className="mr-2 h-4 w-4" aria-hidden="true" />
        ) : (
          <ClipboardCopy className="mr-2 h-4 w-4" aria-hidden="true" />
        )}
        {state === 'copied' ? t('copyForEngineeringDone') : t('copyForEngineering')}
      </Button>
      {state === 'failed' ? (
        <span className="text-destructive mt-1 block text-xs" role="alert">
          {t('copyForEngineeringFailed')}
        </span>
      ) : null}
    </span>
  );
}
