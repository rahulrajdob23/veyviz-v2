import 'next-auth';

type AuthMode = 'local-e2e' | 'oidc';

declare module 'next-auth' {
  interface Session {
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
