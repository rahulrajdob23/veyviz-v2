# D10/D11 taxonomy workflow preparation

Prepared 2026-10-03. This is fixture preparation only; no browser/runtime workflow has been run.

## Owned artifacts

- `D10-D11-taxonomy-connected-browser.cjs` — isolated native fixture, fresh UUID tenant/database per `D10` or `D11` invocation, compiled Next process, actual API Gateway and Topology/Alerts owners, Playwright launch, cold owner endpoint, and per-run immutable receipt names. Invoke with exactly one mode argument: `D10` or `D11`.
- `apps/web/tests/e2e/drawing-d10-d11-taxonomy-connected-owner.spec.ts` — D10 denial/retry and D11 Settings/create/return assertions.

The runner uses the existing connected Drawing fixture shape: native Mongo-backed camera/frame/draft and alert-type owner, local-only identity, actual Gateway/BFF routes, and independent cold reads. The `D10` invocation creates an enabled Alert Type through the native Alerts owner, saves a mapped rule through the Topology owner with the actual TaxonomyFence and Alerts RPC authority, and then delays/rejects only the initial taxonomy read (403) at the fixture Gateway provider method. Retry and owner verification use actual implementations. `D11` is a separate invocation with its own UUID tenant/database and initially empty taxonomy/count-only draft; its Settings creation and owner verification use actual routes/services. No route response is fulfilled or replaced with a success fixture, and no successful D10 row is reset/deleted to manufacture D11's starting state.

## Acceptance sequence

1. D10 opens a fresh Drawing page with the actual enabled mapped type already saved at the owner, waits through the delayed taxonomy read, selects the mapped line, edits its name without saving, and records whether mapping and publication are disabled during loading and after the real 403. It requires no draft or publication write, retries, verifies the actual mapped taxonomy response and readable recovery state, then compares the unsaved field and full cold owner state.
2. D11 starts in its own tenant/database with an independently cold-confirmed empty taxonomy and usable `count_net` line. It follows the actual Settings link, creates an enabled type through the existing Settings editor and real POST, cold-reads the new type, returns with Back, asserts the unsaved name survived and the type was not auto-selected, saves the draft, then verifies the count-only rule and new type independently from Mongo.

Each mode uses a new tenant/database, a private QA cold-read token, and random loopback owner ports. Fixed Web/Gateway ports are 3100/3001. Launch remains held until the runtime lease is released; no runtime process is currently claimed by this preparation.

## Current source observations and limits

- The empty-state and Settings-link labels in `VideoCanvasOverlay.tsx` match D11's locators. The Settings manager has an actual Add type action and the existing Alert Type editor's Save changes button.
- `canSaveCriteria` checks taxonomy loading/error, while `canPublishCalibration` currently does not. D10 records and asserts the publication state at both loading and failure. A failure is an acceptance finding; this preparation makes no product edit.
- D11's browser Back preservation and actual owner writes remain unverified until the authorized browser run.
- This is not proof of Keycloak/IAM, external delivery, inference, PostgreSQL, deployment, or broader taxonomy behavior.

## Source/build guards

Before execution the runner records hashes for its spec, compiled Web BUILD_ID and page/component/i18n files; it also fingerprints every loaded native source/dist pair and rechecks them at closure. The most recent already-reviewed Web BUILD_ID was `6951wJyIPSaFH0tg7xIwm`; root must confirm the exact run's source/build lease before execution. R04's Topology camera service and A04's Alerts app-service revisions are separate qualifications; the actual loaded-module manifest in the run receipt determines which pairs are required. No existing proof or source artifact is overwritten.

## Local checks

- Runner parser check: `node --check` passed.
- TypeScript parser check: passed with zero diagnostics using the installed TypeScript parser (no output emitted).
- No test, build, browser, database mutation, or product source edit was performed during preparation.

## Execution update — 2026-10-03

The fixture has since run. D10's real mapped-taxonomy failure/retry reproduced the publication-eligibility gap; retain its immutable run receipt and cold-owner result. Two initial D11 runs stopped at the Settings URL assertion, but source tracing showed those were harness dialog failures, not evidence of a broken link: the spec dirties the drawing first, the same-tab link targets `/${locale}/settings`, and the component's capture-phase dirty-navigation guard prompts `window.confirm`. With no Playwright dialog listener, the confirmation was auto-dismissed, so the guard canceled navigation. Preserve both D11 receipts as dialog-handling fixture failures.

The owned D11 spec now explicitly records and dismisses the first confirmation (asserting the dirty field remains and navigation is canceled), then accepts the second confirmation and records the message, same-tab page count, and Settings navigation. On return, it opens a fresh Drawing page before asserting persisted owner state and exercising/saving the count-only draft. This corrected D11 sequence has not yet been rerun; the shared browser lease is held by DA05. No product source has been edited.
