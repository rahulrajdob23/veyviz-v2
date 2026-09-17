# l1-project-catalog round 7 — codex gpt-5.6-sol verdict (read-only, xhigh)

Lane tip reviewed: b154e795 · worktree E:/vw/review-catalog2 (detached, pinned) · 2026-08-12
Raw run: E:/vw/.review-scratch/l1-catalog-round7-verdict.txt (700,162 bytes)
Completed on the fourth attempt; three prior foreground runs were killed at the launcher timeout.

## Verdict

changes-required

## Findings

- HIGH — Canonical identity remains file-and-name identity, not declaration identity. A nested no-op `class TenantScopedCommandGuard` inside the canonical guard file resolves to one class declaration; its file and name satisfy the map, so the gate accepts it as the real exported guard. Registering a controller from that nested scope recreates an unguarded live command. Compare against the canonical module’s actual exported declaration/symbol, and add the round-6 nested-shadow probe inside the canonical file. [tenancy-guard-provenance.mjs:226](/E:/vw/review-catalog2/tools/security/tenancy-guard-provenance.mjs:226) [tenancy-guard-provenance.mjs:345](/E:/vw/review-catalog2/tools/security/tenancy-guard-provenance.mjs:345)

- HIGH — Decorator discovery still uses spelling, not provenance. `import { MessagePattern as MP } ...; @MP(...)` creates a real Nest handler, but `decoratorCall` ignores it and `checkClass` returns with zero patterns. Existing controllers satisfy the global liveness floor, so the new unguarded handler is silently invisible. Conversely, a local no-op function named `UseGuards` is accepted when its argument resolves to the canonical guard. Resolve or strictly validate both Nest decorator bindings, and regression-test both shapes. [tenancy-guard-provenance.mjs:197](/E:/vw/review-catalog2/tools/security/tenancy-guard-provenance.mjs:197) [tenancy-guard-provenance.mjs:265](/E:/vw/review-catalog2/tools/security/tenancy-guard-provenance.mjs:265) [tenancy-guard-provenance.mjs:270](/E:/vw/review-catalog2/tools/security/tenancy-guard-provenance.mjs:270)

- LOW — Residual lexer attribution code is dead. `readClasses` still builds and attaches decorator metadata and returns `decorators`/`code`; its sole consumer reads only `classes` and `problems`. Remove the unused attribution path so future readers do not mistake it for enforced behavior. [check-tenant-isolation-source.mjs:1914](/E:/vw/review-catalog2/tools/security/check-tenant-isolation-source.mjs:1914) [check-tenant-isolation-source.mjs:1925](/E:/vw/review-catalog2/tools/security/check-tenant-isolation-source.mjs:1925) [check-tenant-isolation-source.mjs:2051](/E:/vw/review-catalog2/tools/security/check-tenant-isolation-source.mjs:2051)

Round-6 nested-`const` blocking ground: discharged.

Other rulings:

- Re-export handling: correct for distinct files.
- No explicit `declaredIn === file` exemption remains.
- Namespace-qualified guard refusal: acceptable, documented fail-closed ceiling.
- Merged-symbol refusal: acceptable, documented fail-closed ceiling.
- Four copied lexer tests: acceptable removal; they tested no shipped reader.
- Suite spawn, `NODE_TEST_CONTEXT` removal, TAP pin, messages, LOW-3 wording, and 182/29 sweep: verified by reading.
- Rewrite identity: old `ff2d8bd7` and `b154e795` share tree `05d287a1ab1e022ea0a68d131825b2d9e0148c29`.

No `node_modules` or `typescript` exists here. New gate and regression were not run; review was source-only. Tree remained clean.
