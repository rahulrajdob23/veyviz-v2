'use client';
import { useEffect, useRef, useState } from 'react';
import { useLocale } from 'next-intl';
import { z } from 'zod';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
const resultSchema = z.object({ incidentId: z.string().min(1).max(200), eventId: z.string().min(1).max(200), manual: z.literal(true) }).strict();
type Attempt = { commandId: string; registryId: string; summary: string; severity: 'low' | 'medium' | 'high' | 'critical' };
export function ManualIncidentEntry({ owner, cameraId, cameraName, onCreated }: { owner: string; cameraId: string; cameraName: string; onCreated: (incidentId: string, eventId: string) => void }) {
  const scope = useAuthenticatedScope(); const ar = useLocale().startsWith('ar');
  const [open, setOpen] = useState(false); const [summary, setSummary] = useState(''); const [severity, setSeverity] = useState<Attempt['severity']>('high');
  const [pending, setPending] = useState<Attempt>(); const [busy, setBusy] = useState(false); const [error, setError] = useState(false);
  const request = useRef<AbortController>(); const current = useRef(true);
  useEffect(() => { current.current = true; return () => { current.current = false; request.current?.abort(); }; }, []);
  async function submit() {
    if (!scope || !owner || !cameraId || busy || (!pending && !summary.trim())) return;
    const attempt: Attempt = pending ?? { commandId: crypto.randomUUID(), registryId: cameraId, summary: summary.trim(), severity };
    if (attempt.registryId !== cameraId) return;
    setPending(attempt); setBusy(true); setError(false); const controller = new AbortController(); request.current = controller;
    try {
      const response = await authenticatedFetch(scope, '/web-api/alerts/incidents/manual', { method: 'POST', cache: 'no-store', signal: controller.signal, headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(attempt) });
      if (!response.ok) throw new Error('Manual incident unavailable');
      const result = resultSchema.parse(await response.json());
      if (!current.current || controller.signal.aborted) return;
      setPending(undefined); setOpen(false); setSummary(''); onCreated(result.incidentId, result.eventId);
    } catch { if (current.current && !controller.signal.aborted) setError(true); }
    finally { if (current.current && !controller.signal.aborted) setBusy(false); }
  }
  if (!scope || !owner || !cameraId || !cameraName.trim()) return null;
  return <section aria-label={ar ? 'بلاغ يدوي' : 'Manual incident'}>
    {!open ? <button type="button" onClick={() => setOpen(true)}>{ar ? 'إنشاء بلاغ يدوي' : 'Create manual incident'}</button> : <>
      <p>{ar ? 'بلاغ موظف للكاميرا' : 'Staff report for camera'}: {cameraName}</p>
      <label>{ar ? 'الوصف' : 'Description'} <textarea maxLength={500} value={summary} disabled={busy || Boolean(pending)} onChange={event => setSummary(event.target.value)} /></label>
      <label>{ar ? 'الخطورة' : 'Severity'} <select value={severity} disabled={busy || Boolean(pending)} onChange={event => setSeverity(event.target.value as Attempt['severity'])}>
        <option value="low">{ar ? 'منخفضة' : 'Low'}</option><option value="medium">{ar ? 'متوسطة' : 'Medium'}</option><option value="high">{ar ? 'مرتفعة' : 'High'}</option><option value="critical">{ar ? 'حرجة' : 'Critical'}</option></select></label>
      <p>{ar ? 'لا يرسل هذا البلاغ إشعاراً تلقائياً.' : 'This report does not send an automated notification.'}</p>
      {error && <p role="alert">{ar ? 'تعذر تأكيد البلاغ؛ أعد المحاولة بالطلب نفسه.' : 'The report could not be confirmed. Retry the same request.'}</p>}
      <button type="button" disabled={busy || (!pending && !summary.trim())} onClick={() => void submit()}>{pending ? (ar ? 'إعادة المحاولة' : 'Retry report') : (ar ? 'إرسال البلاغ' : 'Submit report')}</button>
      {!pending && <button type="button" disabled={busy} onClick={() => setOpen(false)}>{ar ? 'إلغاء' : 'Cancel'}</button>}
    </>}
  </section>;
}