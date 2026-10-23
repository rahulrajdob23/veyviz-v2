import 'next-auth';
// Single source of truth: the session store owns the AuthMode union. This file used to keep its
// own copy, which had already drifted (it was missing 'credentials').
import type { AuthMode } from '@/lib/auth/session-store';

declare module 'next-auth' {
  interface Session {
    /** Authenticated subject identifier, without its token or other credentials. */
    subject?: string;
    user?: {
      name?: string | null;
      email?: string | null;
    };
    tenant?: string | null;
    roles?: string[];
    accessToken?: string;
    idToken?: string;
    accessTokenExpires?: number;
    accessTokenIssuedAt?: number;
    sessionHandle?: string;
    authMode?: AuthMode;
    locale?: string | null;
    error?: string;
    /**
     * True when `tenant` is the configured platform operator realm. Derived server-side in the
     * session callback, because `PLATFORM_OPERATOR_REALM` is a runtime value the browser never
     * sees. A UI signal only — every real refusal is the gateway's (LEGAL-001).
     */
    isPlatformOperator?: boolean;
  }
}

declare module 'next-auth/jwt' {
  interface JWT {
    tenant?: string | null;
    roles?: string[];
    accessToken?: string;
    idToken?: string;
    refreshToken?: string;
    accessTokenExpires?: number;
    accessTokenIssuedAt?: number;
    sessionHandle?: string;
    authMode?: AuthMode;
    name?: string | null;
    email?: string | null;
    preferredUsername?: string | null;
    givenName?: string | null;
    familyName?: string | null;
    locale?: string | null;
    error?: string;
  }
}
