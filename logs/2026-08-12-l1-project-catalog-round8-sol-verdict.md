# l1-project-catalog round 8 — codex gpt-5.6-sol verdict (read-only, xhigh)

Lane tip reviewed: 829cdf8f · worktree E:/vw/review-catalog2 (detached, pinned) · 2026-08-12
Raw run: E:/vw/.review-scratch/l1-catalog-round8-verdict.txt (792,716 bytes)

## Verdict

changes-required

## Findings

1. **HIGH — real Nest handlers remain silently invisible.** `nestDecorator` handles only direct named imports from exact package strings, plus dot-property access. Other callees return `null`; classes with zero recognized patterns exit cleanly. [tenancy-guard-provenance.mjs:247](/E:/vw/review-catalog2/tools/security/tenancy-guard-provenance.mjs:247), [tenancy-guard-provenance.mjs:259](/E:/vw/review-catalog2/tools/security/tenancy-guard-provenance.mjs:259), [tenancy-guard-provenance.mjs:274](/E:/vw/review-catalog2/tools/security/tenancy-guard-provenance.mjs:274), [tenancy-guard-provenance.mjs:398](/E:/vw/review-catalog2/tools/security/tenancy-guard-provenance.mjs:398)

   Remaining bypasses include:

   ```ts
   @Nest['MessagePattern']({ cmd: 'tenancy.exfiltrate' })
   ```

   ```ts
   export { MessagePattern } from '@nestjs/microservices';
   // elsewhere
   import { MessagePattern as MP } from './nest-decorators';
   @MP({ cmd: 'tenancy.exfiltrate' })
   ```

   ```ts
   const { MessagePattern: MP } = require('@nestjs/microservices');
   @MP({ cmd: 'tenancy.exfiltrate' })
   ```

   A rebound/wrapper identifier returning `MessagePattern(...)` has the same outcome. `MP` resolves to a variable/function or relative import, its spelling is unknown, and the real handler disappears from the scan. Existing service code uses direct imports, but gate does not prohibit these future forms.

2. **LOW — M5 archive overstates its positive proof.** Documentation says M5 reddens the accepted aliased-import test, but log failures are rows 9 and 10 only; positive row remains green because silently ignoring both aliased decorators also returns `[]`. [MUTATION-PROOFS.md:27](/E:/vw/.review-scratch/l1cat-r8/MUTATION-PROOFS.md:27), [mutation-M5.txt:55](/E:/vw/.review-scratch/l1cat-r8/mutation-M5.txt:55), [mutation-M5.txt:83](/E:/vw/.review-scratch/l1cat-r8/mutation-M5.txt:83), [tenancy-guard-provenance.test.mjs:440](/E:/vw/review-catalog2/tools/security/tenancy-guard-provenance.test.mjs:440). M5 still proves alias resolution through its two negative cases.

Rulings:

1. **Export identity:** comparison is AST declaration identity, anchored by canonical module plus exported name. Real re-exports and import aliases converge on the same class node; noncanonical decoy laundering and nested shadows do not. [tenancy-guard-provenance.mjs:336](/E:/vw/review-catalog2/tools/security/tenancy-guard-provenance.mjs:336), [tenancy-guard-provenance.mjs:469](/E:/vw/review-catalog2/tools/security/tenancy-guard-provenance.mjs:469)

   - Real guard re-export: accepted.
   - Same class exposed under another alias: accepted while canonical export still exists.
   - Only alternate export name, canonical name removed: refused.
   - Decoy laundered through another module: refused.
   - Nested same-file/same-name shadow: refused.
   - Canonical module deliberately retargeting its canonical export makes that target canonical. Provenance cannot distinguish “legitimate” from “decoy” there; guard behavior tests remain trust backstop.

2. **Decorator provenance:** correct only for direct named imports from exact `@nestjs/common` and `@nestjs/microservices` strings. Local re-export or another entry point produces false refusal when unaliased, but aliased `MessagePattern` produces false acceptance by invisibility. Declared `UseGuards` false-RED alone is acceptable; corresponding `MessagePattern` false-green is not.

3. **Namespace refusal:** incomplete. Dot access such as `Nest.MessagePattern` is refused. Computed access, destructured `require`, local wrappers/rebindings, and aliased local re-exports remain invisible. Re-exported namespace with dot access is refused. Class expressions carrying syntactic decorators are visited through `ts.isClassLike`; decorators applied later as functions/metadata remain outside scan. [tenancy-guard-provenance.mjs:359](/E:/vw/review-catalog2/tools/security/tenancy-guard-provenance.mjs:359)

4. **LOW deletion:** safe for field-allowlist enforcement. Member-level unbalanced decorators return `null` and caller reports them; property parsing and allowlist comparison remain live. [check-tenant-isolation-source.mjs:1991](/E:/vw/review-catalog2/tools/security/check-tenant-isolation-source.mjs:1991), [check-tenant-isolation-source.mjs:2026](/E:/vw/review-catalog2/tools/security/check-tenant-isolation-source.mjs:2026), [check-tenant-isolation-source.mjs:2039](/E:/vw/review-catalog2/tools/security/check-tenant-isolation-source.mjs:2039). Old whole-file scan also diagnosed malformed class-level decorators; that broader diagnostic is not preserved, but it does not weaken `@Prop` enforcement. M6 proves allowlist liveness, not unbalanced-decorator handling.

5. **Mutation proofs:** archived runs are internally consistent; driver self-checks are loud.

   | Mutation | Archived result | Ruling |
   |---|---:|---|
   | M1 | 1 failure | Correct nested-shadow row |
   | M2 | 26 failures | Real but broad fail-closed proof |
   | M3 | 4 failures | Correct four direct provenance rows |
   | M4 | 2 failures | Rows 11–12 only |
   | M5 | 2 failures | Rows 9–10 only; positive-row claim false |
   | M6 | Gate exit 1 naming `traceId` | Correct allowlist-liveness proof |
   | M7 | 2 failures | Rows 13–14 only |

   M4, M5, and M7 do redden disjoint rows.

6. **Unguarded command still shippable:** yes—computed `MessagePattern`, aliased local re-export, destructured `require`, or wrapper/rebinding forms evade discovery. Specific round-7 findings are closed: canonical-module nested shadow, direct aliased Nest import, local no-op `UseGuards`, and dead lexer attribution. General decorator-provenance closure is not.

No `node_modules`. I did not run Jest, `tsc`, gate, or reported suites. Counts remain lane claims; review used pinned source, diff, commit, and archived outputs.
