'use client';

import { useEffect, useRef, useState } from 'react';
import { uploadPhotoSubject, readPhotoSubject, revokePhotoSubject, startPhotoSearch } from './forensics-photo-upload';

export function ForensicsPhotoSearch({ recordingId, siteId, disabled, onStarted }: {
  recordingId: string; siteId: string; disabled: boolean; onStarted: (status: unknown) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [authorizationRef, setAuthorizationRef] = useState('');
  const [declared, setDeclared] = useState(false);
  const [subjectRef, setSubjectRef] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const operation = useRef<AbortController | null>(null);
  const storageKey = `forensics-photo:${encodeURIComponent(siteId)}:${encodeURIComponent(recordingId)}`;
  useEffect(() => {
    operation.current?.abort();
    setFile(null); setAuthorizationRef(''); setDeclared(false); setSubjectRef(null); setReady(false); setBusy(false); setMessage('');
    let saved: string | null = null;
    try { saved = window.sessionStorage.getItem(storageKey); } catch { /* Storage is optional. */ }
    const controller = new AbortController();
    if (saved) {
      operation.current = controller; setBusy(true);
      void readPhotoSubject(saved, recordingId, controller.signal).then(state => {
        if (controller.signal.aborted) return;
        if (state === 'revoked') { try { window.sessionStorage.removeItem(storageKey); } catch {} return; }
        setSubjectRef(saved); setReady(state === 'ready');
        setMessage(state === 'ready' ? 'Photo is ready for this recording.' : 'Photo cleanup or upload is pending; you can retry revocation.');
      }).catch(() => { if (!controller.signal.aborted) setMessage('Photo subject could not be restored.'); })
        .finally(() => { if (!controller.signal.aborted) { setBusy(false); operation.current = null; } });
    }
    return () => { operation.current?.abort(); };
  }, [recordingId, siteId, storageKey]);

  async function run(action: (signal: AbortSignal) => Promise<void>) {
    if (busy || operation.current) return;
    const controller = new AbortController(); operation.current = controller;
    setBusy(true); setMessage('');
    try { await action(controller.signal); }
    catch (error) { if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : 'Photo request unavailable'); }
    finally { if (!controller.signal.aborted) { setBusy(false); operation.current = null; } }
  }

  return <section className="mt-4 space-y-3 rounded-lg border p-4" aria-label="Search using a photo">
    <h3 className="font-semibold">Search using a photo</h3>
    <p className="text-sm">Use an authorized photo with the selected recording. Availability and retention follow your organization’s configured policy.</p>
    <label className="block text-sm">Photo (JPEG, PNG or WebP; maximum 25 MB)
      <input className="block w-full" type="file" accept="image/jpeg,image/png,image/webp" disabled={busy || !!subjectRef}
        onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
    </label>
    <label className="block text-sm">Authorization reference
      <input className="block w-full rounded border p-2" maxLength={500} value={authorizationRef} disabled={busy || !!subjectRef}
        onChange={(event) => setAuthorizationRef(event.target.value)} />
    </label>
    <label className="flex gap-2 text-sm"><input type="checkbox" checked={declared} disabled={busy || !!subjectRef}
      onChange={(event) => setDeclared(event.target.checked)} />I declare that this photo is authorized for this search under my organization’s policy.</label>
    {!subjectRef && <button type="button" className="rounded border px-3 py-2" disabled={disabled || busy || !recordingId || !file || !declared || !authorizationRef.trim()}
      onClick={() => void run(async (signal) => {
        if (!file) return;
        await uploadPhotoSubject({ file, recordingId, authorizationRef, signal, onReserved: ref => {
          setSubjectRef(ref); try { window.sessionStorage.setItem(storageKey, ref); } catch { /* Storage is optional. */ }
        } });
        if (!signal.aborted) { setReady(true); setMessage('Photo is ready for this recording.'); }
      })}>Upload photo</button>}
    {subjectRef && <div className="flex gap-2">
      <button type="button" className="rounded border px-3 py-2" disabled={disabled || busy || !ready}
        onClick={() => void run(async (signal) => {
          const status = await startPhotoSearch(subjectRef, recordingId, signal);
          if (!status || typeof status !== 'object' || !('id' in status) || typeof status.id !== 'string' || !status.id) {
            throw new Error('Photo search start could not be confirmed.');
          }
          if (signal.aborted) return;
          onStarted(status);
          setMessage('Photo search started.');
        })}>Start photo search</button>
      <button type="button" className="rounded border px-3 py-2" disabled={busy}
        onClick={() => void run(async (signal) => {
          const state = await revokePhotoSubject(subjectRef, signal);
          if (state === 'revoked') { setSubjectRef(null); setReady(false); setFile(null); setDeclared(false);
            try { window.sessionStorage.removeItem(storageKey); } catch { /* Storage is optional. */ } }
          setMessage(state === 'revoked' ? 'Photo revoked.' : 'Photo revocation is being reconciled.');
        })}>Revoke photo</button>
    </div>}
    {message && <p role="status" className="text-sm">{message}</p>}
  </section>;
}
