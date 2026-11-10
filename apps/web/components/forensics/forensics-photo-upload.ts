import CryptoJS from 'crypto-js';

const MAX_BYTES = 25 * 1024 * 1024;
const TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const SUBJECT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,179}$/;

export function photoTransportMd5(bytes: ArrayBuffer): string {
  return CryptoJS.MD5(CryptoJS.lib.WordArray.create(bytes)).toString(CryptoJS.enc.Base64);
}

async function command(path: string, body: unknown, signal: AbortSignal): Promise<any> {
  const response = await fetch(`/web-api/forensics/${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body), cache: 'no-store', signal,
  });
  const value = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(typeof value?.message === 'string' ? value.message : 'Photo request unavailable');
  }
  return value?.data ?? value;
}

export async function uploadPhotoSubject(input: {
  file: File; recordingId: string; authorizationRef: string; signal: AbortSignal;
  onReserved: (subjectRef: string) => void;
}): Promise<string> {
  const { file, recordingId, authorizationRef, signal } = input;
  if (!TYPES.has(file.type) || file.size < 1 || file.size > MAX_BYTES || !recordingId || !authorizationRef.trim()) {
    throw new Error('Select a JPEG, PNG or WebP photo up to 25 MB and provide an authorization reference.');
  }
  const bytes = await file.arrayBuffer();
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
  if (bytes.byteLength !== file.size) throw new Error('Photo upload unavailable');
  const grant = await command('photo-subjects', { requestId: crypto.randomUUID(), recordingId,
    authorizationRef: authorizationRef.trim(), authorizationDeclared: true,
    content: { contentType: file.type, byteLength: file.size, md5: photoTransportMd5(bytes) } }, signal);
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
  if (typeof grant?.subjectRef !== 'string' || !SUBJECT.test(grant.subjectRef)) throw new Error('Photo reservation unavailable');
  input.onReserved(grant.subjectRef);
  if (grant.state === 'ready') return grant.subjectRef;
  if (grant.state !== 'issued' || grant.method !== 'PUT' || typeof grant.uploadUrl !== 'string' ||
      !Number.isSafeInteger(grant.expiresAt) || grant.expiresAt <= Date.now() ||
      !grant.headers || typeof grant.headers !== 'object' || Array.isArray(grant.headers)) throw new Error('Photo upload unavailable');
  let url: URL;
  try { url = new URL(grant.uploadUrl); } catch { throw new Error('Photo upload unavailable'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw new Error('Photo upload unavailable');
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(grant.headers)) {
    const name = key.toLowerCase();
    if (typeof value !== 'string' || !['content-type', 'content-length', 'content-md5', 'content-range'].includes(name)) throw new Error('Photo upload unavailable');
    if (name === 'content-length') {
      if (value !== String(file.size)) throw new Error('Photo upload unavailable');
    } else headers[name] = value;
  }
  if (headers['content-type'] !== file.type || headers['content-md5'] !== photoTransportMd5(bytes)) throw new Error('Photo upload unavailable');
  let response: Response;
  try { response = await fetch(url.toString(), { method: 'PUT', headers, body: file, signal, credentials: 'omit', redirect: 'error' }); }
  catch (error) { if (signal.aborted) throw error; throw new Error('Photo upload unavailable'); }
  if (!response.ok) throw new Error('Photo upload unavailable');
  const completed = await command(`photo-subjects/${encodeURIComponent(grant.subjectRef)}/complete`, {}, signal);
  if (completed?.state !== 'ready' || completed.subjectRef !== grant.subjectRef) throw new Error('Photo completion is pending reconciliation');
  return grant.subjectRef;
}

export async function revokePhotoSubject(subjectRef: string, signal: AbortSignal): Promise<string> {
  if (!SUBJECT.test(subjectRef)) throw new Error('Photo subject unavailable');
  const result = await command(`photo-subjects/${encodeURIComponent(subjectRef)}/revoke`, {}, signal);
  if (!['revoked', 'reconciling'].includes(result?.state) || result.subjectRef !== subjectRef) throw new Error('Photo revocation unavailable');
  return result.state;
}

export async function readPhotoSubject(subjectRef: string, recordingId: string, signal: AbortSignal): Promise<string> {
  if (!SUBJECT.test(subjectRef)) throw new Error('Photo subject unavailable');
  const response = await fetch(`/web-api/forensics/photo-subjects/${encodeURIComponent(subjectRef)}`, { cache: 'no-store', signal });
  if (!response.ok) throw new Error('Photo subject unavailable');
  const raw = await response.json(), result = raw?.data ?? raw;
  if (result?.subjectRef !== subjectRef || result.recordingId !== recordingId ||
      !['reserved', 'initializing', 'issued', 'completing', 'ready', 'reconciling', 'revoked', 'unavailable'].includes(result.state))
    throw new Error('Photo subject unavailable');
  return result.state;
}

export async function startPhotoSearch(subjectRef: string, recordingId: string, signal: AbortSignal): Promise<unknown> {
  if (!SUBJECT.test(subjectRef) || !recordingId) throw new Error('Photo search unavailable');
  return command('searches', { photoSubjectRef: subjectRef, source: { type: 'recording', recordingId } }, signal);
}
