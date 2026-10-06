# Local installed-native feasibility

Conditional, not yet a small admitted lease. `apps/mobile/src/services/mobileServerEndpoints.ts:90,436` supports Metro-inlined `EXPO_PUBLIC_API_BASE_URL`, but normalizes its fallback to HTTPS only. Its server-selection comments explicitly identify missing application wiring; do not assume a working runtime selector.

USB reverse can carry `https://127.0.0.1:3443` to the host, but does not provide certificate trust or hostname validity. Dependency workspace Android `apps/mobile/android/app/src/debug/AndroidManifest.xml` permits cleartext; that neither enables the JavaScript HTTPS-only fallback nor trusts a local CA. A trusted certificate matching the chosen phone-visible hostname remains unproved. Do not disable verification or introduce HTTP to evade this.

Real gateway requirements: `services/api-gateway/src/api/mobile/mobile-auth.service.ts:301` requires native-login enablement, tenant admission, native-client secret, genuine human token/session construction; refresh/logout must work. `mobile-experience.client.ts:122` additionally requires the real configured owner RPC, internal authentication and scoped permissions for post-login routes. Existing graph route/provider composition remains unverified here.

After A09, first establish these transport/composition facts read-only. Genuine local human identity is distinct from ingest certificates. Local device proof would not resolve staging deployment readiness.
