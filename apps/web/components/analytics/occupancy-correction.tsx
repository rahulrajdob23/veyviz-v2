'use client';

import { useEffect, useState } from 'react';
import { useLocale } from 'next-intl';
import {
  OccupancyCorrectionContextSchema,
  OccupancyCorrectionInputSchema,
} from '@veyviz/contracts/dist/operator-facts';
import { localDateTimeInstant } from '@/lib/site-operator-facts';
import type { OperatorSiteFacts } from '@/lib/operator-facts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export function OccupancyCorrection({
  facts,
  onSaved,
}: {
  facts: OperatorSiteFacts;
  onSaved: () => void;
}) {
  const ar = useLocale() === 'ar';
  const [target, setTarget] = useState('');
  const [context, setContext] = useState<ReturnType<
    typeof OccupancyCorrectionContextSchema.parse
  > | null>(null);
  const [value, setValue] = useState('');
  const [time, setTime] = useState('');
  const [reason, setReason] = useState('');
  const [evidence, setEvidence] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [refresh, setRefresh] = useState(0);
  const timezone = facts.reportingTime.ianaTimezone;
  useEffect(() => {
    setContext(null);
    if (!target) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ siteId: facts.siteId, boundarySetId: target });
    void fetch(`/web-api/analytics/operator-facts/correction?${query}`, {
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(String(response.status));
        const next = OccupancyCorrectionContextSchema.parse(await response.json());
        if (!controller.signal.aborted) setContext(next);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setMessage(
            ar ? 'تعذر تحميل السجل. أعد المحاولة.' : 'Could not load correction history. Retry.',
          );
      });
    return () => controller.abort();
  }, [target, facts.siteId, refresh, ar]);

  if (!timezone || !facts.boundaries.length) return null;
  return (
    <details className="rounded-xl border p-4" data-testid="occupancy-correction">
      <summary className="cursor-pointer font-medium">
        {ar ? 'تسجيل عدد أشخاص تم التحقق منه' : 'Record a verified occupancy observation'}
      </summary>
      <p className="text-muted-foreground my-3 text-sm">
        {ar
          ? 'سجل العدد المرصود ووقت التحقق والدليل. يبقى هذا التصحيح في السجل ولا يعيد ضبط العد يومياً.'
          : 'Record an observed count, verification time and evidence. This creates an audited correction, not a daily reset.'}
      </p>
      <form
        className="grid gap-3"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!context) return;
          const effectiveAt = localDateTimeInstant(time, timezone, 'reject');
          const input = OccupancyCorrectionInputSchema.safeParse({
            siteId: facts.siteId,
            boundarySetId: target,
            correctionId: crypto.randomUUID(),
            expectedRevision: context.revision,
            configurationVersion: context.configurationVersion,
            value: value.trim() ? Number(value) : NaN,
            effectiveAt,
            reason,
            evidence,
          });
          if (!input.success || !effectiveAt || Date.parse(effectiveAt) > Date.now()) {
            setMessage(
              ar
                ? 'تحقق من العدد والوقت المحلي والسبب والدليل.'
                : 'Check the count, local observation time, reason and evidence.',
            );
            return;
          }
          setBusy(true);
          setMessage('');
          try {
            const response = await fetch('/web-api/analytics/operator-facts/correction', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(input.data),
            });
            if (!response.ok) throw new Error(String(response.status));
            setMessage(ar ? 'تم تسجيل التصحيح.' : 'Correction recorded.');
            setRefresh((current) => current + 1);
            onSaved();
          } catch {
            setMessage(
              ar
                ? 'تعذر التسجيل. حدّث السجل وتحقق من البيانات قبل إعادة المحاولة.'
                : 'Could not record correction. Reload history and verify the details before retrying.',
            );
            setContext(null);
          } finally {
            setBusy(false);
          }
        }}
      >
        <label>
          {ar ? 'المكان المقاس' : 'Measured place'}
          <select
            className="bg-background block w-full rounded border p-2"
            value={target}
            onChange={(event) => {
              setTarget(event.target.value);
              setMessage('');
            }}
            disabled={busy}
            required
          >
            <option value="">{ar ? 'اختر المكان' : 'Choose a place'}</option>
            {facts.boundaries.map((boundary) => (
              <option key={boundary.boundarySetId} value={boundary.boundarySetId}>
                {boundary.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {ar ? 'عدد الأشخاص المرصود' : 'Observed people count'}
          <Input
            type="number"
            min="0"
            step="1"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            disabled={busy}
            required
          />
        </label>
        <label>
          {ar ? 'وقت التحقق' : 'Observation time'} ({timezone})
          <Input
            type="datetime-local"
            value={time}
            onChange={(event) => setTime(event.target.value)}
            disabled={busy}
            required
          />
        </label>
        <label>
          {ar ? 'سبب التصحيح' : 'Reason for correction'}
          <Input
            value={reason}
            maxLength={1000}
            onChange={(event) => setReason(event.target.value)}
            disabled={busy}
            required
          />
        </label>
        <label>
          {ar ? 'دليل التحقق' : 'Verification evidence'}
          <Input
            value={evidence}
            maxLength={2000}
            onChange={(event) => setEvidence(event.target.value)}
            disabled={busy}
            required
          />
        </label>
        {context?.latest ? (
          <p className="text-muted-foreground text-sm">
            {ar ? 'آخر تصحيح' : 'Last correction'}: {context.latest.value} · {context.latest.actor}{' '}
            · {context.latest.effectiveAt} · {context.latest.reason}
          </p>
        ) : null}
        <div className="flex gap-2">
          <Button type="submit" disabled={busy || !context}>
            {ar ? 'تسجيل التصحيح' : 'Record correction'}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={busy || !target}
            onClick={() => setRefresh((current) => current + 1)}
          >
            {ar ? 'تحديث السجل' : 'Reload history'}
          </Button>
        </div>
        {message ? <p role="status">{message}</p> : null}
      </form>
    </details>
  );
}
