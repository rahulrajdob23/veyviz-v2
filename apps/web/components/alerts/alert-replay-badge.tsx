'use client';

import { useLocale } from 'next-intl';
import { isTestReplay, operatorTerm } from '@veyviz/shared/dist/domain/operator-presentation';
import { Badge } from '@/components/ui/badge';

export function AlertReplayBadge({ alert }: { alert: unknown }) {
  const locale = useLocale();
  if (!isTestReplay(alert)) return null;
  return (
    <Badge variant="outline" className="w-fit max-w-full shrink-0 whitespace-normal break-words">
      {operatorTerm('test-replay', locale)}
    </Badge>
  );
}
