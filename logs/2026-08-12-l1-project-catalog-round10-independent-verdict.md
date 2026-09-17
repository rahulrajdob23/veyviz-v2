# l1-project-catalog round 10 — independent review verdict

Lane tip reviewed: `c076c107` · `E:/vw/review-catalog2` (detached, pinned) · 2026-08-12 · verdict:
**not sound**

Reviewer: fresh Claude opus subagent with no session context. **Not** `codex gpt-5.6-sol` — that run
was terminated mid-flight by OpenAI's cyber-content classifier after 222k tokens, with
`ERROR: This content was flagged for possible cybersecurity risk` at the tail and no `## Verdict`
heading. It still exited 0. Raw partial: `E:/vw/.review-scratch/l1-catalog-round10-verdict.txt`
(807,676 bytes) — do not read it as a verdict.

Every finding below was **reproduced by executing `findTenancyGuardCoverageIssues` over a copy of the
real `services/tenancy/src`** with a `typescript` shim resolving to the repo's own 5.9.3, not
asserted from reading. Baseline `PASS: 0 issues` confirmed first.

## Answer to the owner's bar

**Yes. An unguarded tenancy command handler can still be registered, three ways, on this tree.**

## Findings

- **[HIGH 1] `.spec.cts` is a build input that ships, and the new basename rule skips it.**
  `tenancy-guard-provenance.mjs:271-276` strips the extension and excludes anything whose remaining
  basename ends `.spec`. The build does not: `services/tenancy/tsconfig.build.json` excludes
  `**/*.spec.ts` only. Measured with the service's real options: `src/evil.spec.cts` compiles, emits
  `dist/evil.spec.cjs`, and `import { X } from './evil.spec.cjs'` in an ordinary `.ts` resolves and
  emits `require("./evil.spec.cjs")` in `dist/tenancy.module.js`. Gate over the real tree with that
  file planted: `PASS: 0 issues`. This is round 10's own `.cts` finding reopened one basename over —
  the exact failure the fix's comment at `:742-744` claims it avoided.
  `check-tenant-isolation-source.mjs:2103` and `generate-architecture-inventory.mjs:305` both filter
  `endsWith('.ts')`, so the handler is invisible to the governed command catalog too.
  **The new test pins the hole open and cannot fail.** `tenancy-guard-provenance.test.mjs:746-751`
  asserts `issuesFor({'evil.spec.cts': EVIL_CONTROLLER, ...})` deep-equals `[]` where
  `EVIL_CONTROLLER` is a live unguarded `tenancy.tenant.create`. Before the change `.spec.cts` was
  not scanned; after it, it is excluded by basename. Same answer either way — tautological, and it
  encodes the wrong invariant.

- **[HIGH 2] The "module crossing" is not closed, and the design cannot close it.**
  `tenancy-guard-provenance.mjs:688-689` still reports only `if (!bound.reason && ...)`, so a
  `reason` is an ignore. Round 10 compensated by refusing the crossing (`decoratorModuleMisuse`,
  `:519-555`) instead of inverting that half. Three measured evasions, each `PASS: 0 issues`:
  (a) non-literal specifier — `decoratorPackage` reads string literals only (`:495-497`), so
  `require(['@nestjs','microservices'].join('/'))` passes;
  (b) aliased loader — `:547` matches a callee spelled literally `require`, so `const load = require`
  passes;
  (c) **pure TypeScript, no `require`, no namespace, no dynamic import** — a local
  `import { MessagePattern } from '@nestjs/microservices'; export { MessagePattern };` re-export
  module, then `import { MessagePattern as MP } from './nest-alias'` and a hand application on
  `.prototype`. Every statement is the one accepted shape. `:534` returns `null` because the
  `ExportDeclaration` has no `moduleSpecifier`, and the test at `:806` covers only the one-statement
  `export { X } from 'pkg'` form.
  So the claim at `:478-485` — *"Every other route to those packages — present or future — is
  refused where it enters"* — is false, and so is the same claim in the commit message and at
  `test.mjs:768-773`. Enumerating the crossing is the same enumeration game rounds 3-8 played, one
  level up. It also fails for any handler reached through a bare package the gate does not resolve.

- **[MEDIUM 4] The health exemption pins constants to a package the gate never resolves.**
  `createHost` (`:237-242`) resolves relative specifiers only, so `@veyviz/contracts` is unresolved
  by design, and `importedHealthCommands` (`:355-369`) checks the imported **name** and the module
  **string**, never the value. Change the three exports in
  `libs/contracts/src/health/health-contract.ts:5` and three real platform commands become
  permanently exempt with nothing red anywhere.

- **[MEDIUM 5] `ts.getSupportedExtensions` is not public API.** Absent from `typescript.d.ts` in
  5.9.3; it exists only on the runtime namespace object. If it disappears, `SOURCE_EXTENSIONS`
  (`:268`) throws at module load and takes the whole `check:tenant-isolation` bundle out. The comment
  at `:256-259` states the durable half and not the fragile half.

- **[LOW 3] A nested health twin using the REAL imported constants still inherits the exemption.**
  Appending a nested `@Controller() class TenancyHealthController` inside an exported function in
  `services/tenancy/src/health/tenancy-health.controller.ts`, carrying the file's real
  `@veyviz/contracts` imports: `PASS: 0 issues`. File pin, name pin and provenance pin all satisfied.
  Bounded — the twin can only register the three `health.*` commands, which are unguarded by design.
  `test.mjs:1312` covers only the locally-declared-constants shape, which is the one that fails.

- **[LOW 6] A declared ceiling is contradicted by the code.** `:490-491` says a side-effect-only
  `import 'pkg'` is accepted "because it binds nothing"; `:523-525` checks the subpath **before** the
  import clause, so `import '@nestjs/common/some/thing';` is refused as a SUBPATH. False red, one
  clause reorder.

- **[LOW 7] Scan/build asymmetry the other way.** The gate scans `services/tenancy/src/testing/**`,
  which `tsconfig.build.json` excludes. False-red surface only.

- **[LOW 8] Nit.** `:537-541` returns `false` rather than `null` when the `import =` reference is not
  an external module reference. Falsy either way, no behaviour change.

## Confirmed sound

- **Prefix matching does not over-accept.** `:513` guards with `` `${candidate}/` ``, so
  `@nestjs/commonwealth` does not match; and `decoratorPackage` only ever triggers refusals, so an
  over-match would be a false red rather than a hole. `@nestjs/core` re-exports neither
  `MessagePattern` nor `UseGuards`; `@nestjs/microservices/decorators` and `@nestjs/common/decorators`
  do. The three-package set is complete for the direct route. The gap is HIGH 2, not the prefix.
- **Most tests are load-bearing.** The extension rows (`test.mjs:731`) and the seven module-crossing
  rows (`:894`) go through `refusals(files, 1)`, which asserts an exact count, so reverting the fix
  yields 0 issues and throws. The health-exemption rows (`:1284`) assert exactly 2 and go to 0 if
  either pin is removed. The exception is `:746-751`, above.

## Prescribed closures, both structural rather than another enumeration

- **HIGH 1:** take discovery from the compiler too, not just the extension list —
  `ts.parseJsonConfigFileContent` over `services/tenancy/tsconfig.build.json` returns exactly the
  files the build compiles. Closes discovery, the spec question, the `src/testing/**` over-scan
  (LOW 7) and the `allowJs` ceiling in one call, uses only public API (so MEDIUM 5 becomes moot), and
  removes `sourceFilesUnder`/`isBuildInput` entirely.
- **HIGH 2:** close on the **application**, not the import. Refuse any `CallExpression` whose own
  callee is a `CallExpression` and whose first argument is a `.prototype` property access, anywhere
  in `services/tenancy/src`, regardless of what the gate can resolve about the callee. Structurally
  distinctive, nothing legitimate in this service writes it, and it is one clause rather than seven.

## What the reviewer could not check

No `node_modules` in the pinned worktree, so no `pnpm --filter @veyviz/tenancy test`, no
`node --test` on the gate's own suite, no `tsc`, eslint or prettier there, and
`check-tenant-isolation-source.mjs` was not run end to end. The measurements above came from copying
the gate module and the real `services/tenancy/src` into a scratch probe with a `typescript` shim
pointing at the repo's own compiler — same function, same tree, same compiler, different invocation.
The `.review-scratch/l1cat-r10/binary-repro-*.txt` archives the commit cites were not verified.
