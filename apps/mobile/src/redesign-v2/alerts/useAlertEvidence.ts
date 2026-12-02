import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { NavigationContext } from '@react-navigation/native';

import type { MobileApiResult } from '../../services/mobileApiClient';
import type { AlertEvidenceInput } from '../../services/mobileAlertEvidenceRuntime';
import { useScope } from '../state/ScopeContext';
import { useServices } from '../state/ServicesContext';

export type MediaError = { status?: number; retryable: boolean; message: string };
export type MediaResult<T> =
  | { status: 'idle' }
  | { status: 'preparing' }
  | { status: 'ready'; data: T }
  | { status: 'error'; error: MediaError };

const idle = { status: 'idle' } as const;

type EvidenceRequest = AlertEvidenceInput & { active: boolean };

function useScopedTransfer<T extends { alertId: string; expiresAt: string }>(
  target: EvidenceRequest,
  transfer: (input: AlertEvidenceInput) => Promise<MobileApiResult<T>>,
) {
  const current = useRef(target);
  current.current = target;
  const operation = useRef(0);
  const [last, setLast] = useState<{ target: EvidenceRequest; result: MediaResult<T> }>();
  useEffect(() => () => { operation.current += 1; }, [target]);

  const load = useCallback(() => {
    if (!target.active || current.current !== target) return;
    const request = ++operation.current;
    const publish = (result: MediaResult<T>) => {
      if (current.current === target && operation.current === request) setLast({ target, result });
    };
    publish({ status: 'preparing' });
    void transfer({ session: target.session, alertId: target.alertId }).then(response => {
      if (!response.ok) publish({ status: 'error', error: response.error });
      else if (response.data.alertId === target.alertId) publish({ status: 'ready', data: response.data });
      else publish({ status: 'error', error: { status: 404, retryable: false, message: '' } });
    }).catch(() => publish({ status: 'error', error: { retryable: true, message: '' } }));
  }, [target, transfer]);

  const result = target.active && last?.target === target ? last.result : idle;
  useEffect(() => {
    if (result.status !== 'ready') return;
    const expiration = Date.parse(result.data.expiresAt);
    if (!Number.isFinite(expiration)) return;
    const timeout = setTimeout(() => {
      setLast(value => value?.target === target && value.result === result
        ? { target, result: { status: 'error', error: { retryable: true, message: '' } } }
        : value);
    }, Math.max(0, expiration - Date.now()));
    return () => clearTimeout(timeout);
  }, [result, target]);

  return [result, load] as const;
}

export function useVisibleAlertScreen() {
  const navigation = useContext(NavigationContext);
  const [focused, setFocused] = useState(() => navigation?.isFocused() ?? true);
  // Startup can report unknown until the native state arrives. A fresh owner read can
  // start there, but any subsequent non-active event clears the visible evidence.
  const [foreground, setForeground] = useState(() => {
    const initial = AppState.currentState;
    return initial == null || initial === 'active' || initial === 'unknown';
  });
  useEffect(() => {
    const blur = navigation?.addListener('blur', () => setFocused(false));
    const focus = navigation?.addListener('focus', () => setFocused(true));
    const app = AppState.addEventListener('change', state => setForeground(state === 'active'));
    return () => { blur?.(); focus?.(); app.remove(); };
  }, [navigation]);
  return focused && foreground;
}

export function useAlertEvidence(alertId: string, enabled = true) {
  const { session, activeWorkspaceId, access, evidenceRuntime } = useServices();
  const { scopeGeneration } = useScope();
  const visible = useVisibleAlertScreen();
  const active = enabled && visible;
  const target = useMemo(() => ({ active, alertId, session }),
    [active, alertId, session, activeWorkspaceId, access?.accessRevision, scopeGeneration, evidenceRuntime]);
  const previewTransfer = useCallback((input: AlertEvidenceInput) => evidenceRuntime.loadPreview(input), [evidenceRuntime]);
  const clipTransfer = useCallback((input: AlertEvidenceInput) => evidenceRuntime.prepareClipPlayback(input), [evidenceRuntime]);
  const [preview, loadPreview] = useScopedTransfer(target, previewTransfer);
  const [clip, startClip] = useScopedTransfer(target, clipTransfer);
  return { active, preview, loadPreview, clip, startClip };
}
