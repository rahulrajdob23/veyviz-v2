import type { JWTPayload } from 'jose';

export type RequestUser = {
  sub: string;
  principalType?: 'user' | 'client' | 'device';
  authnMethod?:
    | 'bearer'
    | 'dashboard-ticket'
    | 'device-mtls'
    | 'service-client-mtls';
  email?: string;
  principalIds?: string[];
  tenantId: string;
  roles: string[];
  permissions: string[];
  sid?: string;
  jti?: string;
  // Set by OidcGuard after bearer verification and tenant admission.
  verifiedOidcIssuer?: string;
  // Set by OidcGuard after current verified service-client mTLS admission.
  verifiedClientCertificateFingerprint?: string;
  raw: JWTPayload;
};
