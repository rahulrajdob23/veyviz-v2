# 2026-08-05 L10 gate repair: forensics tenant-isolation rules

## Defect 1 (what made the gate red)

Baseline (`origin/integration/mtp`) was RED: `forensics search reads must use
authenticated tenant`. Cause: `ed2d024d` (2026-08-03) prettier-wrapped the
`getSearch` signature; the rule pinned the single-line form. Only `getSearch` was
wrapped — `startSearch`/`ingestCallback` still matched their old patterns.

## Defect 2 (found by Codex sol xhigh review of the first fix — worse)

The greedy `[\s\S]*` spans crossed method boundaries. The `startSearch` rule's
final clause `const tenantId = this.requireTenant(payload)` no longer exists in
`startSearch` (the refactor moved to `bindVerifiedContext`, which is stronger);
the rule passed only by bleeding into `bindVerifiedContext`'s own body (line 393).
So since 2026-08-03 the startSearch rule pinned nothing: replacing startSearch's
tenant binding with raw `payload.tenantId` kept the gate green. Fail-open, RCA
class 3.

## Fix

All three forensics rules now: (a) tolerate wrapped signatures
(`\(\s*payload: X,?\s*\)`), (b) pin the CURRENT verified shape
(`const { tenantId, principal } = this.bindVerifiedContext(payload, claims)`),
(c) use tempered spans `(?:(?!\n  \})[\s\S])*` that stop at the method's closing
brace, so no clause can be satisfied from a different method.

## Mutation proof (run 2026-08-05, all reverted after)

- M0 intact: `Tenant isolation source gate passed.`
- M1 startSearch binding replaced with `payload.tenantId`: RED, exact rule
  `forensics search start must authenticate purpose and tenant`.
- M2 getSearch store read drops tenantId: RED, exact rule.
- M3 ingestCallback store read drops tenantId: RED, exact rule.
- M4 restored: passed.

## What the temper does and does not guarantee (Codex re-review, resolved by evidence)

The temper is lexical, not an AST method boundary. Codex sol's re-review
demonstrated (in-memory, prettier-clean where noted) that it still passes when:
(a) the binding is moved into an unexecuted nested arrow inside the method;
(b) the full clause sequence appears inside a top-level template literal;
(c) the method's closing brace is re-indented to 4 spaces (prettier would
rewrite this one). It also showed a raw template line of exactly `  }` before a
required clause makes SECURE code fail — a false RED, which is loud, not open.

Disposition: the demonstrated normal-formatting fail-open is closed and
mutation-proven (M1–M3). The counterexamples all require deliberately crafted
code; a regex gate's threat model here is accidental regression, and a
malicious author can edit the gate file itself. Full closure is structural.

## Known open item (L10 backlog, concrete)

**AST-based rewrite of the per-method rules in this 67 KB gate file.** The
cross-method greedy-span pattern exists in many other rules — each a potential
fail-open of the same class. Acceptance tests for the rewrite: Codex's three
counterexamples above must go red, and the template-literal false-RED must go
green.

## Review trail

- Claude adversarial (session, xhigh): first fix approved scope, missed the
  cross-method bleed.
- Codex sol (xhigh, read-only) round 1: changes-required — High (cross-method
  bleed, demonstrated), Low (evidence overstated which signatures were
  wrapped). Closed with measurements in bbe2eac.
- Codex sol round 2: changes-required — High (temper is lexical; crafted
  counterexamples), Lows (template false-RED; overstated comment). Resolved:
  wording de-absolutized in gate comment + this log; AST rewrite backlogged
  with the counterexamples as acceptance tests; no further regex hardening
  (adds false-RED brittleness for no structural gain).

## Round 3 (review of the four follow-on gate repairs)

Five gates were red on the pristine baseline in total; all repaired on this
branch, each mutation-proven: forensics tenant-isolation, reports mongo barrel
rule, recordings mongo barrel rules, 4A alerts deep-health placeholder,
report-settings RPC migration rules. Codex round 3: High — the 4A checker's
companion test still pinned the retired placeholder (fixed: fragment updated;
note this companion test is wired into no umbrella gate, which is why green
umbrella runs missed it — C15 pattern). Medium — "local stub cannot satisfy"
overclaimed (fixed: shadow declarations of requireTenant/withInternalToken now
forbidden by rule, mutation-proven; comment rewritten to state the real lexical
guarantee). 1191915 approved as-is.
