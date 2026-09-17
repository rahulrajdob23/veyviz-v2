# l1-project-catalog round 9 — codex gpt-5.6-sol verdict (read-only, xhigh)

Lane tip: 7cb359ac · E:/vw/review-catalog2 (detached, pinned) · 2026-08-12 · verdict: block
Answered the owner's bar directly: an unguarded tenancy command CAN ship today.

## Verdict

block

## Findings

Yes. An unguarded tenancy command can ship today. No such malicious handler is currently committed, but three gate bypasses remain.

1. **HIGH — compiler-emitted `.cts` files are never scanned.** Source discovery accepts only filenames ending in `.ts`, while tenancy’s build includes `src/**/*`. TypeScript resolves `./evil.cjs` to `evil.cts` and emits legacy decorators from it. A registered `.cts` controller carrying direct `@MessagePattern` and no guard bypasses both this gate and the architecture inventory. [Gate discovery](E:/vw/review-catalog2/tools/security/tenancy-guard-provenance.mjs:209), [tenancy tsconfig](E:/vw/review-catalog2/services/tenancy/tsconfig.json:14).

2. **HIGH — hand-application sweep has the same provenance hole the decorator inversion closed.** `inspect` reports only when `boundImport` succeeds. Namespace imports, local re-exports, destructured `require`, and similar sources return `bound.reason`, which `inspect` silently ignores. Thus this normal `.ts` code remains invisible:

   `Nest.MessagePattern({...})(Controller.prototype, 'handler', descriptor)`

   The class has zero syntactic patterns, existing liveness floors are satisfied elsewhere, and the gate passes. M10 proves only direct named-import hand application. [Hand sweep](E:/vw/review-catalog2/tools/security/tenancy-guard-provenance.mjs:485), [binding rule](E:/vw/review-catalog2/tools/security/tenancy-guard-provenance.mjs:344).

3. **HIGH — health exemption trusts identifier spelling, not command provenance or file identity.** `commandOf` returns `HEALTH_LIVE_COMMAND` as source text; exemption checks only class name plus those three texts. A second `TenancyHealthController`, registered under an import alias, can bind those local constants to arbitrary tenancy command strings and pass without `@UseGuards`. [Exemption decision](E:/vw/review-catalog2/tools/security/tenancy-guard-provenance.mjs:547).

4. **Decorator inversion itself is fail-closed within scanned `.ts` files.** Non-call expressions, non-identifiers, missing/merged declarations, non-import declarations, wrong modules, and unknown names all produce a refusal before the zero-pattern exit. Parameter decorators are covered. No remaining `null`-means-ignore path found inside that boundary.

5. **LOW — “eleven mutations” needs qualification.** Eleven red-then-green executions exist. M3 is genuine: the positive aliased-import row is `not ok 27` under mutation and `ok 27` after restoration. M7 is not a behavioral proof: it crashes with `TypeError: Cannot read properties of undefined (reading 'getText')`. The driver accepts any failing row, and its expected-name check can match the TAP test name itself. Therefore: ten meaningful behavioral mutations plus one crash-based fail-closed result. [M3 log](E:/vw/.review-scratch/l1cat-r9/mutation-M3.txt:222), [M7 log](E:/vw/.review-scratch/l1cat-r9/mutation-M7.txt:90).

6. **LOW — decorator-count claim is inaccurate.** Actual non-spec AST counts are `MessagePattern 10` not 16, `UseGuards 2` not 6, `Prop 90` not 93, `Schema 9` not 11, and `Optional 4` not 7. All thirteen names are still complete; only the claimed measurement is wrong.

7. **LOW — refusal messages are mostly actionable.** Uncalled, re-exported, unusual, and `applyDecorators` cases name the location, resolved fact, and supported direct imports. A legitimate fourteenth decorator gets no instruction to request/add a reviewed `TENANCY_DECORATOR_MODULES` entry; it is only told to use an unrelated accepted decorator.

This checkout has no `node_modules`; no repository tests or gates were run here. Archived raw TAP/binary evidence was inspected. A clean sibling worktree pinned at `7cb359ac` supplied TypeScript for read-only, in-memory AST/compiler probes. The reported tenancy 296/296, guardrails 91/91, i18n result, and 210 ms runtime remain lane claims rather than independently rerun results.
