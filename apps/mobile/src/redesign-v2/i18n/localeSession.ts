import { NativeModules, Platform } from 'react-native';
import type { AuthSession } from '../../services/veyvizPorts';
import { withDeadline } from './language';

type Capture = () => Promise<string | null>;
let capture: Capture | undefined;

export function registerLocaleSessionSource(source: Capture) {
  capture = source;
  return () => { if (capture === source) capture = undefined; };
}

export async function captureLocaleSession() {
  try { return capture ? await withDeadline(capture()) : null; }
  catch { return null; }
}

export function discardLocaleSession() {
  if (Platform.OS !== 'android') return;
  try { NativeModules.VeyvizLocale?.discardApplicationLocaleSession?.(); }
  catch { /* The native handoff still expires. */ }
}

export async function consumeLocaleSession(account: { tenantId: string; email: string } | null, server: string, now: () => number, blocked: () => Promise<boolean>) {
  if (Platform.OS !== 'android') return null;
  try {
    const bridge = NativeModules.VeyvizLocale;
    if (typeof bridge?.consumeApplicationLocaleSession !== 'function') return null;
    const raw: unknown = await withDeadline(bridge.consumeApplicationLocaleSession());
    if (typeof raw !== 'string' || !account || await blocked()) return null;
    const saved = JSON.parse(raw) as { server?: unknown; email?: unknown; session?: AuthSession } | null;
    if (saved?.server !== server || saved.email !== account.email || !saved.session ||
        saved.session.tenantId !== account.tenantId ||
        (saved.session.authMode !== undefined && saved.session.authMode !== 'native-credential') ||
        !(Date.parse(saved.session.expiresAt ?? '') > now())) return null;
    return saved.session;
  } catch { return null; }
}
