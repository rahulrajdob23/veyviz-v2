'use client';

import { signOut } from 'next-auth/react';
import { PWA_CACHE_PREFIX, PWA_CLEAR_RUNTIME_CACHE, PWA_SHELL_CACHE } from '@/lib/pwa/cache-names';
import { clearPwaStorage } from '@/lib/pwa/indexed-db';
import { normalizeInternalRedirectPath } from '@/lib/auth/redirect';
import { SESSION_EXPIRED_NOTICE_STORAGE_KEY, sessionReturnPath } from '@/lib/auth/session-recovery';
import { getBrowserLocale, localizePathname } from '@/lib/i18n';
import { clearRememberedAlertsUrl } from '@/lib/alerts-url-state';
import { clearTaxonomyDraft } from '@/lib/settings-taxonomy-draft';
import { resetLiveMedia } from '@/lib/live/media-cache';

const NEXTAUTH_COOKIE_NAMES = [
  'next-auth.state',
  'next-auth.pkce.code_verifier',
  'next-auth.nonce',
  'next-auth.csrf-token',
  'next-auth.callback-url',
  'next-auth.session-token',
];

function readTenantFromCookie(): string | undefined {
  if (typeof document === 'undefined') return undefined;
  return document.cookie
    .split(';')
    .map((item) => item.trim())
    .find((item) => item.startsWith('vv_tenant='))
    ?.split('=')[1];
}

function resolveTenant(explicit?: string | null): string {
  const cookieTenant = readTenantFromCookie();
  const fallback =
    process.env.NEXT_PUBLIC_DEFAULT_TENANT ?? process.env.NEXT_PUBLIC_KEYCLOAK_REALM ?? 'master';
  return explicit ?? (cookieTenant ? decodeURIComponent(cookieTenant) : undefined) ?? fallback;
}

function clearSessionHints() {
  document.cookie = 'vv_tenant=; path=/; max-age=0';
  const visibleCookieNames = document.cookie
    .split(';')
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => item.split('=')[0] ?? '')
    .filter(Boolean);

  NEXTAUTH_COOKIE_NAMES.forEach((name) => {
    ['', '__Secure-', '__Host-'].forEach((prefix) => {
      const candidate = `${prefix}${name}`;
      document.cookie = `${candidate}=; path=/; max-age=0`;
      visibleCookieNames
        .filter((cookieName) => cookieName === candidate || cookieName.startsWith(`${candidate}.`))
        .forEach((cookieName) => {
          document.cookie = `${cookieName}=; path=/; max-age=0`;
        });
    });
  });
}

async function clearPwaClientState() {
  try {
    await clearPwaStorage();
  } catch {
    // keep logout best-effort
  }

  if (typeof caches !== 'undefined') {
    try {
      const cacheNames = await caches.keys();
      await Promise.all(
        cacheNames
          .filter((name) => name.startsWith(PWA_CACHE_PREFIX) && name !== PWA_SHELL_CACHE)
          .map((name) => caches.delete(name)),
      );
    } catch {
      // keep logout best-effort
    }
  }

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const registrations = await navigator.serviceWorker.getRegistrations();
      registrations.forEach((registration) => {
        // Older workers would also remove an installed update's public shell.
        registration.active?.postMessage({ type: PWA_CLEAR_RUNTIME_CACHE });
      });
    } catch {
      // keep logout best-effort
    }
  }
}

export async function performLogout({
  tenant,
  idToken,
  redirectTo = '/login',
  useKeycloakLogout = true,
  skipLocalSignOutRequest = false,
  preserveTaxonomyDraft = false,
}: {
  tenant?: string | null;
  idToken?: string | null;
  redirectTo?: string;
  useKeycloakLogout?: boolean;
  skipLocalSignOutRequest?: boolean;
  preserveTaxonomyDraft?: boolean;
}) {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return;
  }

  resetLiveMedia();

  const redirectPath = localizePathname(
    normalizeInternalRedirectPath(redirectTo, '/login'),
    getBrowserLocale(),
  );
  const redirectUrl = new URL(redirectPath, window.location.origin).toString();
  const redirectTarget = new URL(redirectUrl);
  const recoveryPath = redirectTarget.searchParams.get('callbackUrl');
  const sessionExpired = redirectTarget.searchParams.get('error') === 'SessionExpired'
    && (redirectTarget.searchParams.size === 1 || (
      redirectTarget.searchParams.size === 2 && recoveryPath !== null
    ));
  let redirected = false;
  const finalizeLogout = () => {
    if (redirected) return;
    redirected = true;
    window.location.replace(redirectUrl);
  };
  const hardTimeout = window.setTimeout(finalizeLogout, 3000);

  const rememberedAlertsTenant = tenant?.trim();
  const cookieTenant = rememberedAlertsTenant ? undefined : readTenantFromCookie();
  if (rememberedAlertsTenant) {
    clearRememberedAlertsUrl(rememberedAlertsTenant);
  } else if (cookieTenant) {
    try {
      clearRememberedAlertsUrl(decodeURIComponent(cookieTenant));
    } catch {
      clearRememberedAlertsUrl(cookieTenant);
    }
  }
  clearSessionHints();
  if (!preserveTaxonomyDraft) clearTaxonomyDraft();
  const pwaCleanup = clearPwaClientState().catch(() => {
    // keep logout best-effort
  });
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('vv_force_login');
      localStorage.removeItem('veyviz-notification-recipients');
    }
  } catch {
    // Storage is optional; continue to the identity-provider logout.
  }
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem('vv_force_login');
      sessionStorage.removeItem('veyviz-notification-recipients');
      sessionStorage.removeItem('veyviz-analytics-persistence');
      if (sessionExpired) {
        sessionStorage.setItem(
          SESSION_EXPIRED_NOTICE_STORAGE_KEY,
          sessionReturnPath(recoveryPath, window.location.origin) ?? '1',
        );
      }
    }
  } catch {
    // Storage is optional; the local fallback still carries the error query.
  }

  if (!skipLocalSignOutRequest) {
    try {
      await signOut({ redirect: false });
    } catch {
      // Local sign-out can fail in unstable auth states; continue with explicit redirect path.
    }
  }

  const idpLogoutEnabled =
    useKeycloakLogout && Boolean(idToken) && process.env.NEXT_PUBLIC_ENABLE_IDP_LOGOUT !== 'false';

  if (!idpLogoutEnabled) {
    await pwaCleanup;
    clearTimeout(hardTimeout);
    finalizeLogout();
    return;
  }

  const resolvedTenant = resolveTenant(tenant);
  if (!resolvedTenant) {
    await pwaCleanup;
    clearTimeout(hardTimeout);
    finalizeLogout();
    return;
  }

  const baseUrl = process.env.NEXT_PUBLIC_KEYCLOAK_BASE_URL?.trim() || '/keycloak';
  const clientId = process.env.NEXT_PUBLIC_KEYCLOAK_CLIENT_ID?.trim() || 'hub-web';
  try {
    const base = `${baseUrl.replace(/\/+$/, '')}/`;
    const logoutUrl = new URL(
      `${base}realms/${encodeURIComponent(resolvedTenant)}/protocol/openid-connect/logout`,
      window.location.origin,
    );
    if (sessionExpired) {
      redirectTarget.search = '';
      redirectTarget.hash = '';
    }
    logoutUrl.searchParams.set('post_logout_redirect_uri', redirectTarget.toString());
    logoutUrl.searchParams.set('client_id', clientId);
    if (idToken) {
      logoutUrl.searchParams.set('id_token_hint', idToken);
    }
    await pwaCleanup;
    clearTimeout(hardTimeout);
    window.location.assign(logoutUrl.toString());
  } catch {
    await pwaCleanup;
    clearTimeout(hardTimeout);
    finalizeLogout();
  }
}
