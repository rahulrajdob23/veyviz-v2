# Exact ownership — Reports UI repair

Base: candidate `6d719c83e979f575fd2cee88fc4d15ce2a5c3244`, read-only integration checkout verified at that HEAD.

This lane owns copied originals, patched copies, patch and focused control only under `reports-independent-20261007/implementation/`.

Proposed application paths: `apps/web/components/layout/top-bar.tsx` (only site-picker selected-value overflow); `apps/web/app/[locale]/reports/page.tsx` (only error announcement and action focus restoration after loading). No shared Select component, API, identity, owner-service or other worker files edited. Other changes in copied candidate retained exactly. Parent performs integration.

Already fixed in candidate; do not reimplement: top-bar accessible name; Site/window/timezone/idempotency preview-link propagation; report history/download/refresh controls; PDF metadata/tagging changes. Deployed behavior remains separately unqualified.
