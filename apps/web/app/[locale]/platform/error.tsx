'use client';

import { useTranslations } from 'next-intl';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

/**
 * THE OPERATOR CONSOLE'S OWN ERROR BOUNDARY, and its absence was the gap.
 *
 * Every READ failure on these screens is already handled in words — `forbidden`, `gone`,
 * `unreachable`, each with its own sentence. What had no handler was an unexpected THROW: a reply in
 * a shape nothing anticipated, a render that hit an undefined, a browser API that is not there. Next
 * answers that with the nearest error boundary, and with none under `/platform` the nearest one is
 * the root — so the operator's console became a blank white page with no way back.
 *
 * It covers both screens because it sits at the segment root, and it says the one thing an operator
 * needs to know before they try again: nothing they were looking at has been changed. A read that
 * threw wrote nothing.
 *
 * The `error` object is deliberately NOT rendered. Its message is whatever threw — an upstream
 * string, a stack, a bundler-mangled name — and this console's standing rule is that a machine token
 * never reaches a person. `reset` is the whole affordance.
 */
export default function PlatformError({ reset }: { error: Error; reset: () => void }) {
  const t = useTranslations('platform.inventory');

  return (
    <Card className="m-4">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <AlertTriangle className="text-destructive h-5 w-5" aria-hidden="true" />
          {t('errorTitle')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-muted-foreground text-sm" role="alert">
          {t('errorDescription')}
        </p>
        <Button variant="outline" size="sm" onClick={() => reset()}>
          {t('retry')}
        </Button>
      </CardContent>
    </Card>
  );
}
