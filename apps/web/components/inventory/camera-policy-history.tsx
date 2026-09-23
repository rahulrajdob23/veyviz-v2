'use client';
import { useEffect, useState } from 'react';
import { useLocale } from 'next-intl';
import { useSession } from 'next-auth/react';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { hasAccess } from '@/lib/access-control';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
type Entry = {
  id: string;
  actorId: string;
  createdAt: string;
  outcome: string;
  policy?: { sdMode?: string; aiHdEnabled?: boolean; aiHdDelivery?: string };
};
export function CameraPolicyHistory({ cameraId, version }: { cameraId: string; version?: number }) {
  const { access } = useEffectiveAccess();
  const { data: session } = useSession();
  const locale = useLocale();
  const allowed =
    Boolean(session?.roles?.includes('admin')) && hasAccess(access, { any: ['iam.audit.read'] });
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  useEffect(() => {
    if (!open || !allowed) return;
    let cancelled = false;
    setState('loading');
    fetch(`/web-api/cameras/${encodeURIComponent(cameraId)}/stream-policy/history`, {
      cache: 'no-store',
    })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        return response.json();
      })
      .then((payload) => {
        if (cancelled) return;
        if (!Array.isArray(payload.items)) throw new Error();
        setEntries(payload.items);
        setState('ready');
      })
      .catch(() => {
        if (!cancelled) setState('failed');
      });
    return () => {
      cancelled = true;
    };
  }, [open, allowed, cameraId, version]);
  if (!allowed) return null;
  const title = locale === 'ar' ? 'سجل سياسة البث' : 'Stream policy history';
  return (
    <>
      <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(true)}>
        {title}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          {state === 'loading' ? (
            <p>{locale === 'ar' ? 'جار التحميل…' : 'Loading…'}</p>
          ) : state === 'failed' ? (
            <p role="alert">{locale === 'ar' ? 'تعذر تحميل السجل.' : 'History unavailable.'}</p>
          ) : entries.length === 0 ? (
            <p>
              {locale === 'ar'
                ? 'لا توجد تغييرات مسجلة.'
                : 'No recorded changes. Older changes may predate this history.'}
            </p>
          ) : (
            <ul className="space-y-3">
              {entries.map((entry) => (
                <li key={entry.id} className="rounded border p-3 text-sm">
                  <p>
                    {entry.outcome === 'saved' ? 'Saved' : 'Requested'} ·{' '}
                    {new Date(entry.createdAt).toLocaleString(locale)}
                  </p>
                  <p>{entry.actorId}</p>
                  <p>
                    {entry.policy?.sdMode === 'always'
                      ? 'Always on'
                      : entry.policy?.sdMode === 'on_demand'
                        ? 'On demand'
                        : ''}{' '}
                    {entry.policy?.aiHdEnabled === true
                      ? '· AI HD enabled'
                      : entry.policy?.aiHdEnabled === false
                        ? '· AI HD disabled'
                        : ''}{' '}
                    {entry.policy?.aiHdDelivery === 'direct'
                      ? '· Direct AI'
                      : entry.policy?.aiHdDelivery === 'cloud'
                        ? '· Cloud AI'
                        : ''}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
