import { useTranslation } from 'react-i18next';
import { useCallback, useEffect, useRef, useState } from 'react';
import { canonicalId } from '../../services/canonicalModels';
import type { VeyvizApiPorts } from '../../services/veyvizPorts';
import { useServices } from '../state/ServicesContext';

// Pins share a read/modify/write local document, so writes from grid and detail
// must finish in order for the same authority, without blocking another actor.
const pinWrites = new WeakMap<VeyvizApiPorts, Map<string, Promise<unknown>>>();

export function usePins(active = true) {
  const { t } = useTranslation('live');
  const { api, session, activeWorkspaceId } = useServices();
  const pinAuthority = JSON.stringify([session?.tenantId?.trim(), session?.principalId?.trim() || session?.sessionId?.trim()]);
  const identity = JSON.stringify([pinAuthority, activeWorkspaceId]);
  const current = useRef({ identity, api });
  if (current.current.identity !== identity || current.current.api !== api) current.current = { identity, api };
  const owner = current.current;
  const activeRef = useRef(active);
  activeRef.current = active;
  const request = useRef(0);
  const saving = useRef<typeof owner | null>(null);
  const [held, setHeld] = useState<{
    owner: typeof owner; identity: string; api: typeof api; ids: ReadonlySet<string> | null;
    pending: string | null; error: string | null; failed?: { id: string; selected: boolean };
  } | null>(null);
  const visible = held?.owner === owner ? held : null;
  const isCurrent = useCallback(() => current.current === owner, [owner]);
  useEffect(() => {
    current.current = owner;
    return () => { request.current += 1; if (current.current === owner) current.current = { identity: '', api }; };
  }, [owner, api]);

  const read = useCallback(async () => {
    if (!session?.tenantId?.trim() || !(session.principalId?.trim() || session.sessionId?.trim()) || (activeWorkspaceId && session.tenantId.trim() !== activeWorkspaceId)) throw new Error('Favourites unavailable');
    const result = await api.listPins(session, { targetType: 'camera' });
    if (!result.ok || !Array.isArray(result.data)) throw new Error('Favourites unavailable');
    const ids = new Set<string>();
    for (const pin of result.data) {
      const id = canonicalId({ id: pin?.targetId });
      if (pin?.targetType !== 'camera' || !id) throw new Error('Favourites unavailable');
      ids.add(id);
    }
    return ids;
  }, [api, session, activeWorkspaceId]);
  const reload = useCallback(async () => {
    if (saving.current === owner) return;
    const attempt = ++request.current;
    try {
      await pinWrites.get(api)?.get(pinAuthority);
      if (!isCurrent()) return;
      const ids = await read();
      if (isCurrent() && request.current === attempt) setHeld((previous) => {
        if (previous?.owner === owner && !previous.error && !previous.pending &&
            previous.ids?.size === ids.size && Array.from(ids).every((id) => previous.ids?.has(id))) {
          return previous;
        }
        return { owner, identity, api, ids, pending: null, error: null };
      });
    } catch {
      if (isCurrent() && request.current === attempt) setHeld({ owner, identity, api, ids: null, pending: null, error: 'favouritesReadFailed' });
    }
  }, [read, isCurrent, identity, api, owner, pinAuthority]);
  useEffect(() => { if (active) void reload(); }, [active, reload]);

  const save = useCallback(async (resourceId: string, selected: boolean) => {
    const id = canonicalId({ id: resourceId });
    if (!id || !activeRef.current || saving.current === owner || !visible || (!visible.ids && !visible.failed) || !isCurrent()) return;
    saving.current = owner;
    ++request.current;
    setHeld({ ...visible, pending: id, error: null, failed: undefined });
    let committed = false;
    const queues = pinWrites.get(api) ?? new Map<string, Promise<unknown>>();
    pinWrites.set(api, queues);
    const work = (queues.get(pinAuthority) ?? Promise.resolve()).then(async () => {
      if (!isCurrent()) return;
      const input = { targetType: 'camera' as const, targetId: id };
      const result = selected ? await api.upsertPin(session, input) : await api.deletePin(session, input);
      if (!result.ok) throw new Error('Favourite change unconfirmed');
      committed = true;
      const ids = await read();
      if (ids.has(id) !== selected) throw new Error('Favourite change unconfirmed');
      if (isCurrent()) setHeld({ owner, identity, api, ids, pending: null, error: null });
    });
    const finished = work.catch(() => undefined);
    queues.set(pinAuthority, finished);
    void finished.then(() => { if (queues.get(pinAuthority) === finished) queues.delete(pinAuthority); });
    try { await work; }
    catch {
      if (isCurrent()) setHeld({ ...visible, ids: committed ? null : visible.ids, pending: null, error: 'favouriteSaveFailed', failed: { id, selected } });
    } finally { if (saving.current === owner) saving.current = null; }
  }, [visible, isCurrent, api, session, read, identity, owner, pinAuthority]);
  const toggle = useCallback((resourceId: string) => {
    const id = canonicalId({ id: resourceId });
    if (id && visible?.ids) void save(id, !visible.ids.has(id));
  }, [save, visible]);
  const retry = useCallback(() => {
    if (visible?.failed) void save(visible.failed.id, visible.failed.selected);
    else void reload();
  }, [save, reload, visible]);
  return { ids: visible?.ids ?? null, pending: visible?.pending ?? null, error: visible?.error ? t(visible.error) : null, reload, toggle, retry };
}
