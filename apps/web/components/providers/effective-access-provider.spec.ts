import { readFileSync } from 'node:fs';
import path from 'node:path';

// The provider is a React component and this package's jest runs in a node environment with no
// jsdom and no testing-library, so the wiring is asserted against the source. What matters is that
// something schedules the refresh at the TTL; the cache's own behaviour on an expired entry is
// covered by `effective-access-cache.spec.ts`.
const source = readFileSync(path.join(__dirname, 'effective-access-provider.tsx'), 'utf8');

describe('effective access provider', () => {
  it('refreshes the access summary when its cache TTL expires', () => {
    // Without this, expiry scheduled no refetch: a session that loaded IAM while paying kept its
    // pre-lapse summary for as long as the layout stayed mounted, and went on rendering IAM and
    // Settings after the role behind it was downgraded.
    //
    // The interval is the TTL constant itself, not a second number that can drift from it, and
    // the tick is an unforced `syncAccess()` — a tick landing inside the window returns the
    // cached summary and issues no request, which is what keeps this off a refresh storm.
    expect(source).toMatch(
      /setInterval\(\s*\(\)\s*=>\s*\{\s*void syncAccess\(\);\s*\},\s*EFFECTIVE_ACCESS_CACHE_TTL_MS,?\s*\)/u,
    );
  });

  it('does not tick for a signed-out session, and clears the timer on unmount', () => {
    // This is the only recurring network call the provider makes; left running without a scope it
    // would poll /web-api/iam/me for nobody.
    expect(source).toMatch(/if \(status !== 'authenticated' \|\| !scope\) \{\s*return undefined;/u);
    expect(source).toContain('clearInterval(timer);');
  });
});
