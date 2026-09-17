import { dirname, resolve, sep } from 'node:path';

import ts from 'typescript';

/**
 * TENANCY GUARD PROVENANCE, DECIDED BY THE TYPESCRIPT CHECKER.
 *
 * Tenancy is the platform control plane: one store holds every tenant, and every command on it is
 * platform-scope. An `@MessagePattern` here that is not covered by a real class-level guard is a
 * cross-tenant breach, not a service-local bug. This module answers one question and answers it
 * exactly: **does the expression inside `@UseGuards(...)` resolve to one of the two guard classes
 * this repository actually declares?**
 *
 * WHY THIS REPLACED A STRING SCAN, and it is the whole justification for taking a dependency.
 * Five rounds of review produced five different ways to satisfy a text rule with a guard that
 * verifies nothing, each closed by another string patch:
 *
 *   round 3  a controller declaring its own `class TenantScopedCommandGuard` in its own file
 *   round 4  importing the name from `./fake/tenant-scoped-command.guard` (specifier ENDED IN the
 *            right basename), and a nested file of that basename treated as the defining module
 *   round 5  `import { TenantScopedCommandGuard as RealGuard } from '<canonical>'` beside a local
 *            `class TenantScopedCommandGuard` — the import proved the FILE, never the BINDING
 *   round 6  the same local class moved inside a namespace, which SHADOWS the import instead of
 *            colliding with it, so the "duplicate identifier cannot compile" argument was false
 *   round 7  `const TenantScopedCommandGuard = class { canActivate() { return true; } }` in a
 *            nested scope beside a canonical unaliased import. The round-6 refusal detected named
 *            `class` DECLARATIONS only, so a class EXPRESSION bound to a `const` walked through
 *            and the gate printed `Tenant isolation source gate passed.` on a controller carrying
 *            a live `@MessagePattern` behind a guard that returns `true`.
 *
 * Every one of those is the same defect: text matching cannot decide identifier provenance. It
 * answers "does this file look like it imported the right thing" when the question is "is this
 * identifier that class". A sixth patch for the class-expression shape would have bought a seventh
 * round. The checker answers the actual question and is shape-independent — it does not care
 * whether the name arrived by import, alias, re-export, namespace, shadow or rebinding, because it
 * resolves the reference to the declaration the compiler itself would bind and compares that
 * declaration to the canonical guard module.
 *
 * ROUND 8 found the checker rewrite had carried the string era's IDEA OF IDENTITY across, in two
 * places, and both were reproduced against the shipped binary before being closed:
 *
 *   - The resolved declaration was compared by (declaring FILE, declared NAME). A nested no-op
 *     `class TenantScopedCommandGuard` declared INSIDE the canonical guard module satisfies both
 *     halves while being a class that module never exports. Identity is now the module's EXPORT
 *     TABLE compared by AST NODE — what a Nest controller actually receives at runtime.
 *   - The two Nest decorators were still found by SPELLING. `import { MessagePattern as MP }`
 *     builds a real handler the gate could not see at all, and a local `function UseGuards() {}`
 *     builds no guard while satisfying the gate. Both decorators are now resolved to the import
 *     they bind to, and a callee merely spelled like one of them is refused.
 *
 * ROUND 9 CHANGED THE DEFAULT, WHICH IS THE ONLY THING THAT ENDS THIS SEQUENCE.
 *
 * Round 8's decorator rule still answered a question ABOUT TWO NAMES: it recognised a direct named
 * import of `MessagePattern` or `UseGuards`, plus a dot-qualified access spelled like one of them,
 * and returned `null` for everything else — and `null` meant IGNORED. So a real Nest handler
 * written any other way was invisible, its class reported zero patterns, and the scan exited
 * cleanly over a live unguarded tenancy command. sol named four (`@Nest['MessagePattern']`, a local
 * re-export imported under an alias, a destructured `require`, a wrapper returning
 * `MessagePattern(...)`); all four were reproduced against the shipped binary at 829cdf8f, and the
 * first was reproduced through `check-tenant-isolation-source.mjs` itself, which printed
 * `Tenant isolation source gate passed.` with exit 0.
 *
 * Four rounds had each closed the shape the previous round thought was the last one. A fifth
 * enumeration buys a fifth round, so the DEFAULT was inverted instead: a decorator on a tenancy
 * class whose callee this gate cannot resolve to an entry of the closed `TENANCY_DECORATOR_MODULES`
 * map below is REFUSED BY NAME. "This gate cannot prove what this is" has stopped being a synonym
 * for "this is not interesting". Every shape above dies on that one rule, and so does the fifth
 * shape nobody has thought of yet — which is the property no enumeration can have.
 *
 * ROUND 10 CLOSED THREE PLACES WHERE THAT INVERSION HAD NOT BEEN APPLIED. sol's round-9 verdict
 * answered the owner's bar — "can an unguarded tenancy command ship today" — with "yes", three
 * times, and all three were reproduced against the SHIPPED BINARY on the REAL tenancy tree before
 * anything was changed: each printed `Tenant isolation source gate passed.` exit 0 over a live
 * `tenancy.tenant.create` with no guard on it
 * (`.review-scratch/l1cat-r10/binary-repro-*-before.txt`).
 *
 *   - DISCOVERY read one extension. The scan accepted names ending in `.ts` while
 *     `services/tenancy/tsconfig.json` includes `src/**\/*`, so `evil.cts` compiled to `evil.cjs`,
 *     shipped, and was never handed to the program at all. Round 10 replaced the extension with
 *     the compiler's own extension list; round 11 replaced the whole rule (see below).
 *   - THE VALUE-POSITION SWEEP had the identical `reason`-means-ignore default the decorator half
 *     had shed: it reported only when `boundImport` SUCCEEDED, so a namespace import, a local
 *     re-export or a destructured `require` made a hand-applied `MessagePattern` invisible. Closed
 *     at the MODULE rather than by naming three more shapes: a decorator package may be reached
 *     only as `import { Name } from 'pkg'`, which is the one shape whose bindings this gate can
 *     follow. Every other route to those packages — present or future — is refused where it enters.
 *   - THE HEALTH EXEMPTION compared SOURCE TEXT. Three local `const HEALTH_*_COMMAND` strings
 *     naming real tenancy commands, on a second class spelled `TenancyHealthController`, were
 *     exempt. It is now pinned to the exemption's own FILE and each command constant must bind to a
 *     direct named import from `@veyviz/contracts` — provenance, the same rule as everything else.
 *
 * ROUND 11 REPLACED TWO OF ROUND 10'S THREE FIXES RATHER THAN PATCHING
 * THEM. An independent review reproduced three more passes over a live unguarded
 * `tenancy.tenant.create`, each against the shipped binary on the real tenancy tree
 * (`.review-scratch/l1cat-r11/`), and both HIGHs were the same mistake round 10 made twice: a rule
 * written HERE standing in for a decision made SOMEWHERE ELSE.
 *
 *   - DISCOVERY still decided for itself what ships. Round 10's extension fix also excluded any
 *     basename ending `.spec`, but `tsconfig.build.json`'s `exclude` names `**\/*.spec.ts` among
 *     four entries, so `src/evil.spec.cts` compiles, emits `dist/evil.spec.cjs` and is importable
 *     from an ordinary `.ts` — invisible to the gate, visible to Nest. The scan is now
 *     `ts.parseJsonConfigFileContent` over that config: not a better guess at the build inputs, the
 *     build inputs. It deleted the extension list, the spec rule and the `src/testing/**` over-scan
 *     together, and round 10's own test for the spec rule asserted `[]` against a live unguarded
 *     command and could not fail — it is now inverted.
 *   - THE MODULE CROSSING could not be closed by enumeration and round 10 claimed it had been.
 *     Three routes walked through it, one of them pure TypeScript with no `require`, no namespace
 *     and no dynamic import: a local `export { MessagePattern };` re-export has no module specifier
 *     for the crossing rule to see. So round 11 closes the APPLICATION instead — a call whose
 *     callee is itself a call is refused wherever it appears, whatever it resolves to. The crossing
 *     rule stays as the complementary half, with its false claim corrected in place.
 *
 * It also pinned the two things the health exemption still took on trust: what its three commands
 * SAY (they were proved to come from `@veyviz/contracts` and never read, so editing that package
 * exempted three real platform commands), and that the exempt class is the one the module actually
 * exports rather than a twin nested inside it.
 *
 * ROUND 11 CORRECTIONS. An independent reviewer EXECUTED the round-11 gate — real compiler, real
 * `services/tenancy`, real `@nestjs/*` — and found three of its answers wrong. All three were
 * reproduced against the shipped binary on the real tenancy tree before anything was changed
 * (`.review-scratch/l1cat-r11b/`), and each is the same mistake in a different place: reading the
 * thing that is easy to reach instead of the thing that decides the outcome.
 *
 *   - DISCOVERY READ THE ROOT FILE LIST, NOT WHAT THE BUILD COMPILES. `parsed.fileNames` is the set
 *     `tsc` STARTS from; what it compiles is the transitive closure of those roots, and `exclude`
 *     removes a file from the roots without removing it from the closure. So an ordinary decorated
 *     Nest controller in a file named `evil-hidden.spec.ts`, imported by `tenancy.module.ts` and
 *     listed in its `controllers`, printed `PASS: 0 issues` — while `tsc -p tsconfig.build.json`
 *     emitted `dist/evil-hidden.spec.js` carrying a live `tenancy.tenant.approve` and
 *     `dist/tenancy.module.js` registered it. Same result for `src/testing/evil-shipped.ts`. The
 *     scan is now the program's own closure under `sourceRoot`, which is what ships.
 *
 *     THAT REVERSES ROUND 11'S LOW 7, and the reasoning it was made on was wrong rather than
 *     outdated. `tsconfig.build.json:12-16` excludes `src/testing/**` so it is not "importable from
 *     production code"; an `exclude` entry does not achieve that and never did — one import pulls
 *     the file straight back into the emit. The exclusion keeps the directory out of the ROOTS. The
 *     measured false-RED cost of scanning the closure instead is ZERO: on the clean tree the roots
 *     and the closure under `src/` are both 31 files, the same 31.
 *
 *   - THE HAND-APPLICATION RULE WAS DEFEATED INSIDE ONE STATEMENT BY ONE TOKEN. It compared AST
 *     node kinds and did not see through a parenthesis, a `!` or an `as`, so `(MP(p))(...)`,
 *     `MP(p)!(...)` and `(MP(p) as Applier)(...)` are calls whose callee is not syntactically a
 *     call. Each printed `PASS: 0 issues` over a live unguarded `tenancy.tenant.create` and each
 *     typechecks (`tsc -p tsconfig.build.json --noEmit`, exit 0). Round 11 was right to reject the
 *     prescribed `.prototype` condition as "one token away from being evaded" and then shipped a
 *     rule with the same property one line over. The callee is now unwrapped first.
 *
 *   - THE HEALTH VALUE PIN PROVED WHAT A LOCAL `const` SAYS, NOT WHAT THE MODULE EXPORTS. It
 *     scanned every top-level `VariableStatement` and never asked whether the binding left the
 *     file, so a contract declaring unexported decoys carrying the sanctioned values while
 *     exporting different constants under those names — `export { LIVE_REAL as HEALTH_LIVE_COMMAND }`
 *     — satisfied it. Measured `PASS: 0 issues` with `TenancyHealthController` exempt over
 *     `tenancy.tenant.create`, `.approve` and `.list`. It now reads the EXPORT TABLE, which is what
 *     the tenancy controller's import actually receives.
 *
 * WHAT WOULD END THIS SEQUENCE INSTEAD OF EXTENDING IT, recorded as a recommendation rather than
 * built, because it belongs to `services/**` and is the owner's call. Load the compiled controllers
 * the way Nest does — `bootstrap-microservice.ts` already builds the module — and ask the runtime
 * what it sees: `ListenerMetadataExplorer` enumerates the handlers Nest will actually register, and
 * `Reflect.getMetadata(GUARDS_METADATA, ...)` reports the guards actually attached to each. That
 * closes this whole family independently of syntax, because every shape above — decorator, hand
 * application, parenthesised, aliased, re-exported, computed — converges on the same metadata.
 *
 * WHAT THIS GATE CAN NO LONGER DO, stated plainly rather than discovered later:
 *
 *   - It NO LONGER RUNS BEFORE `pnpm install`. `check-tenant-isolation-source.mjs` was previously
 *     dependency-free by design and could run on a bare checkout; it now imports `typescript`
 *     (already a repository dependency) and a checkout with no `node_modules` fails on the import
 *     rather than on a finding. That property was deliberately given up: a gate that runs early
 *     and answers the wrong question is worth less than one that runs after install and answers
 *     the right one.
 *   - It is SLOWER. Parsing and binding `services/tenancy/src` costs a fixed second or so instead
 *     of a few milliseconds of regex. Measured runtime is recorded in the round-7 report.
 *
 * WHAT IT STILL CANNOT DO. It reads source, so it is bounded by what source states. A guard class
 * in the canonical module whose body verifies nothing still passes this rule — which is why
 * `check-tenant-isolation-source.mjs` keeps two `requireContains` pins on the guards' own bodies,
 * and why the runtime layers (`PlatformCommandGuard` refusing a non-platform caller on the wire,
 * `tenant.model.spec.ts` asserting the compiled schema paths) remain the backstop. Reflection —
 * `Reflect.defineMetadata('__guards__', ...)` applied at runtime, or `@UseGuards(...)` computed
 * from a value — is outside any source gate; the closed single-identifier rule below is what keeps
 * the accepted surface small enough that such a thing has to be written deliberately and visibly.
 */

export const TENANCY_SOURCE_ROOT = 'services/tenancy/src';

/**
 * The guards a tenancy controller may carry, as a CLOSED LIST keyed to the module that declares
 * each one. Closed on purpose: "the class has some guard" would let a guard that checks nothing
 * satisfy the rule. Adding an entry here is the review.
 *
 * The list is no longer mirrored by hand anywhere. `tenancy-command.controller.spec.ts` used to
 * carry a copy of this map AND a copy of the reader that used it; both now import this module, so
 * the two readers cannot drift because there is only one reader.
 */
export const TENANCY_GUARD_MODULES = {
  PlatformCommandGuard: 'platform-command.guard',
  TenantScopedCommandGuard: 'tenant-scoped-command.guard',
};

export const TENANCY_CLASS_LEVEL_GUARDS = Object.keys(TENANCY_GUARD_MODULES);

/**
 * THE ONE EXEMPTION: a liveness probe carries no internal token and no tenant, so it carries no
 * guard either. Pinned by FILE, by class name, and by the PROVENANCE of its three commands.
 *
 * ROUND 10 (sol, HIGH 3). Until now this was pinned by class name and by the SOURCE TEXT of the
 * three `{ cmd: X }` arguments, so it trusted spelling twice over. A second file declaring
 * `const HEALTH_LIVE_COMMAND = 'tenancy.tenant.create'` beside a class of the same name was exempt,
 * and the gate printed a pass over three real platform commands with no guard on them —
 * reproduced against the shipped binary at `.review-scratch/l1cat-r10/`.
 *
 * All three pins are load-bearing and each fails closed on its own: the file pin refuses a second
 * controller anywhere else in the tree even if it imports the real constants; the provenance pin
 * refuses locally declared constants even inside the exemption's own file, where a nested class
 * would otherwise inherit the exemption; and the exact-set pin still refuses a fourth command.
 *
 * ROUND 11 ADDED THE FOURTH AND FIFTH PINS, and they close the two halves round 10 left open.
 *
 *   - THE VALUE (round 11, MEDIUM 4). The three pins above prove WHERE the constants come from and
 *     never WHAT THEY SAY. `@veyviz/contracts` is a bare specifier this program deliberately does
 *     not resolve, so editing `HEALTH_LIVE_COMMAND` in `libs/contracts` to `'tenancy.tenant.create'`
 *     made three real platform commands permanently exempt with nothing red anywhere. The declared
 *     values are now asserted against the contract module's own source.
 *   - THE SCOPE (round 11, LOW 3). `visit` walks class-like nodes at any depth, and a nested twin
 *     inside the exempt file that imports the REAL constants satisfies the file pin, the name pin
 *     and the provenance pin together — measured `PASS: 0 issues`. The exempt class must now be
 *     declared at the top level of its file, which is where the class Nest actually loads is.
 */
export const TENANCY_HEALTH_CONTROLLER = 'TenancyHealthController';
export const TENANCY_HEALTH_CONTROLLER_FILE = 'health/tenancy-health.controller.ts';
export const TENANCY_HEALTH_COMMAND_MODULES = {
  HEALTH_LIVE_COMMAND: '@veyviz/contracts',
  HEALTH_READY_COMMAND: '@veyviz/contracts',
  HEALTH_DEEP_COMMAND: '@veyviz/contracts',
};
export const TENANCY_HEALTH_COMMANDS = Object.keys(TENANCY_HEALTH_COMMAND_MODULES);

/** What each exempt command must SAY. A health probe carries no tenant; a tenancy command does. */
export const TENANCY_HEALTH_CONTRACT_FILE = 'libs/contracts/src/health/health-contract.ts';
export const TENANCY_HEALTH_COMMAND_VALUES = {
  HEALTH_LIVE_COMMAND: 'health.live',
  HEALTH_READY_COMMAND: 'health.ready',
  HEALTH_DEEP_COMMAND: 'health.deep',
};

/**
 * The exempt commands still say what the exemption was granted for, or why that cannot be shown.
 *
 * Read from the contract module's SOURCE rather than through the program, because `@veyviz/contracts`
 * is a bare specifier `createHost` leaves unresolved on purpose — resolving the whole package to read
 * three string literals would cost seconds on every run of every gate that imports this one. Parsing
 * one file with no program, no checker and no resolution costs a millisecond and answers the same
 * question. `as const` is unwrapped because that is how the contract writes them.
 *
 * ROUND 11 CORRECTION. This used to scan every top-level `VariableStatement` and never ask whether
 * the binding LEFT THE FILE, so it pinned what a local `const` says rather than what the package
 * exports — and the tenancy controller imports the export. A contract declaring unexported decoys
 * carrying `'health.live'` while exporting `LIVE_REAL = 'tenancy.tenant.create'` under that name
 * satisfied every pin: measured `PASS: 0 issues` with `TenancyHealthController` exempt over three
 * real platform commands. The EXPORT TABLE is read instead, in the two forms this file could take —
 * `export const X = ...` and a local `export { A as X };`. A re-export carrying a module specifier
 * (`export { A as X } from './y'`) is refused rather than followed: following it is a resolver, and
 * a resolver here is the thing this function exists to avoid.
 */
function healthContractDrift(root) {
  const path = resolve(root, TENANCY_HEALTH_CONTRACT_FILE);
  const text = ts.sys.readFile(path);
  if (text === undefined) {
    return (
      `${TENANCY_HEALTH_CONTRACT_FILE}: not found, so the ${TENANCY_HEALTH_CONTROLLER} exemption ` +
      `cannot be shown to cover health commands rather than tenancy commands`
    );
  }
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.ES2022, true);
  const declared = new Map();
  // Exported name -> the local name it publishes, or `null` for a re-export this parse cannot see.
  const exported = new Map();
  for (const statement of source.statements) {
    if (ts.isVariableStatement(statement)) {
      const exports = statement.modifiers?.some(
        (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
      );
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name) || !declaration.initializer) continue;
        declared.set(declaration.name.text, declaration.initializer);
        if (exports) exported.set(declaration.name.text, declaration.name.text);
      }
      continue;
    }
    if (
      ts.isExportDeclaration(statement) &&
      statement.exportClause &&
      ts.isNamedExports(statement.exportClause)
    ) {
      for (const specifier of statement.exportClause.elements) {
        exported.set(
          specifier.name.text,
          statement.moduleSpecifier ? null : (specifier.propertyName ?? specifier.name).text,
        );
      }
    }
  }
  for (const [name, value] of Object.entries(TENANCY_HEALTH_COMMAND_VALUES)) {
    const local = exported.get(name);
    const initializer = local == null ? undefined : declared.get(local);
    const literal = initializer && unwrapExpression(initializer);
    if (literal && ts.isStringLiteralLike(literal) && literal.text === value) continue;
    const found =
      local === undefined
        ? 'not exported by this module at all'
        : local === null
          ? 're-exported from another module, which this gate does not follow'
          : literal && ts.isStringLiteralLike(literal)
            ? `'${literal.text}'`
            : 'not a string literal';
    return (
      `${TENANCY_HEALTH_CONTRACT_FILE}: ${name} is ${found}, but the ` +
      `${TENANCY_HEALTH_CONTROLLER} exemption is granted only for '${value}'. The exemption lets ` +
      `three commands ship with no guard; changing what they say changes which three, so this gate ` +
      `pins the value as well as the provenance. Declare it as a top-level ` +
      `\`export const ${name} = '${value}' as const;\` in this exact file — the EXPORT TABLE is ` +
      `read, not the local declarations, because the export is what the tenancy controller imports`
    );
  }
  return null;
}

/**
 * EVERY decorator a tenancy class may carry, keyed to the package that declares it. CLOSED, and
 * THE DEFAULT IS REFUSE — this map is the whole of round 9.
 *
 * PROVENANCE, NOT SPELLING, and it cuts both ways.
 * `import { MessagePattern as MP } from '@nestjs/microservices'` registers a real Nest handler
 * under a name no text rule looks for — the class then reported zero patterns and was never
 * checked at all. A local `function UseGuards() {}` registers nothing under the one name every
 * text rule trusts — the class was accepted because its argument resolved to the real guard while
 * nothing applied it. Both are decided by resolving the decorator's callee to the import it binds
 * to, so the local spelling is irrelevant in either direction.
 *
 * WHY A CLOSED LIST OF THIRTEEN AND NOT A LIST OF PACKAGES. A package allowlist would still accept
 * `import { applyDecorators } from '@nestjs/common'` wrapping a real `MessagePattern`, and would
 * accept any name at all out of a package that re-exports one. The unit that has to be proved is
 * "which decorator is this", so the closed thing is the decorator, exactly as
 * `TENANCY_GUARD_MODULES` closes the guard rather than the guard's directory. Adding a row is the
 * review, and it is a one-line diff plus the reviewer who reads it.
 *
 * THE FALSE-REFUSAL SURFACE, MEASURED RATHER THAN GUESSED. These thirteen names are every
 * decorator `services/tenancy/src` writes today (`@Prop` 90, `@MessagePattern` 10, `@InjectModel`
 * 9, `@Schema` 9, `@Injectable` 7, `@Payload` 6, `@Optional` 4, `@Inject` 4, `@Module` 3,
 * `@Controller` 3, `@UseGuards` 2, `@InjectConnection` 1, `@Catch` 1) — round-10 correction, sol
 * LOW 6: the figures previously written here (`@Prop` 93, `@MessagePattern` 16, `@Schema` 11,
 * `@Optional` 7, `@UseGuards` 6) were simply wrong, and these are re-derived by an AST decorator
 * count over all 32 non-spec files; the thirteen NAMES were complete either way. Every one is
 * already written as a direct named import of that name from that package — so the inversion
 * refuses nothing this service contains. What it WILL refuse, and this is the cost rather than a
 * caveat: a contributor adding any fourteenth decorator (`@Get`, `@Body`, a repo-local
 * `@RequirePermission`), or writing an existing one as `@Nest.Injectable()`, through a local
 * re-export, or without calling it. Each of those is a red build with a message naming the file,
 * the class, the callee, what was found, and the exact edit. A blocked contributor reading a
 * precise message is a better outcome than an unguarded platform command shipping in silence.
 *
 * The Nest packages are BARE specifiers and are deliberately left unresolved (see `createHost`),
 * which costs nothing here: the import declaration is in the AST whether or not `node_modules`
 * exists, and the module it names is a string literal inside that declaration.
 */
export const TENANCY_DECORATOR_MODULES = {
  // The two this gate READS. Everything below is proved and then ignored.
  MessagePattern: '@nestjs/microservices',
  UseGuards: '@nestjs/common',
  Catch: '@nestjs/common',
  Controller: '@nestjs/common',
  Inject: '@nestjs/common',
  Injectable: '@nestjs/common',
  Module: '@nestjs/common',
  Optional: '@nestjs/common',
  Payload: '@nestjs/microservices',
  InjectConnection: '@nestjs/mongoose',
  InjectModel: '@nestjs/mongoose',
  Prop: '@nestjs/mongoose',
  Schema: '@nestjs/mongoose',
};

/** The subset whose presence changes an answer. The rest only have to be provable. */
const READ_DECORATORS = new Set(['MessagePattern', 'UseGuards']);

const COMPILER_OPTIONS = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.CommonJS,
  moduleResolution: ts.ModuleResolutionKind.Node10,
  experimentalDecorators: true,
  allowJs: false,
  // Nothing here reads a TYPE. Only the binder's answer to "which declaration is this identifier"
  // is used, so the standard library and every `@types` package are skipped: they cost seconds and
  // change no answer this module gives.
  noLib: true,
  skipLibCheck: true,
  types: [],
};

/**
 * Only RELATIVE specifiers are resolved. A tenancy file's `@nestjs/common` and `@veyviz/shared`
 * imports are left unresolved deliberately: pulling `node_modules` into the program costs seconds
 * and cannot change the answer, because both guard modules are relative siblings inside
 * `services/tenancy/src`. An identifier that came from an unresolved bare import binds to nothing
 * and is REFUSED as unresolved, which is the fail-closed direction.
 */
function createHost() {
  const host = ts.createCompilerHost(COMPILER_OPTIONS, true);
  host.resolveModuleNames = (moduleNames, containingFile) =>
    moduleNames.map((name) =>
      name.startsWith('.')
        ? ts.resolveModuleName(name, containingFile, COMPILER_OPTIONS, host).resolvedModule
        : undefined,
    );
  return host;
}

/**
 * WHAT TO SCAN IS THE BUILD'S OWN ANSWER, NOT A SECOND RULE THAT CAN DISAGREE WITH IT.
 *
 * ROUND 11. Rounds 10 and 11 both found the same defect here, one restatement apart, and that is
 * the reason this is now a question put to the compiler rather than an answer written down:
 *
 *   round 10  `child.endsWith('.ts')` — one extension against a tsconfig including `src/**\/*`, so
 *             `evil.cts` compiled to `evil.cjs`, shipped, and was never handed to the program.
 *             Closed by taking the EXTENSION list from `ts.getSupportedExtensions`.
 *   round 11  that fix also excluded any basename ending `.spec`, on the reasoning that a spec is
 *             never in the Nest module graph. `tsconfig.build.json`'s `exclude` names `**\/*.spec.ts`
 *             among four entries, so `src/evil.spec.cts` IS a build input: it compiles, emits
 *             `dist/evil.spec.cjs`, and an ordinary `.ts` can import it. Reproduced against the
 *             shipped binary on the real tenancy tree — `Tenant isolation source gate passed.`
 *             exit 0 over a live unguarded `tenancy.tenant.create`
 *             (`.review-scratch/l1cat-r11/high1-repro-before.txt`).
 *
 * Both are the same class of defect as rounds 3-8, one level further out: a hand-written rule
 * standing in for a decision something else actually makes. `tsconfig.build.json` is what decides
 * whether a file ships — it is the config the service's own `build` script passes to `tsc` — so
 * `ts.parseJsonConfigFileContent` over that file is not a better approximation of the build inputs,
 * it IS the build inputs. Extension, spec exclusion, `src/testing/**` exclusion and `allowJs` are
 * then not four rules here; they are zero rules here.
 *
 * WHAT THIS FUNCTION RETURNS IS THE ROOT SET, WHICH IS NOT THE SAME AS WHAT THE BUILD COMPILES, and
 * round 11 spent a whole HIGH not noticing the difference. `parsed.fileNames` is where `tsc` STARTS;
 * what it EMITS is the transitive closure of those roots, and `exclude` removes a file from the
 * roots without removing it from the closure — one `import` pulls it straight back. The caller
 * therefore scans `program.getSourceFiles()`, not this list; see `findTenancyGuardCoverageIssues`.
 *
 * ROUND 11'S LOW 7 IS REVERSED WITH IT, and on a wrong premise rather than a stale one. It deleted
 * the `services/tenancy/src/testing/**` scan as "a false-RED surface", citing `tsconfig.build.json`
 * — whose own comment says the exclusion exists so the directory is not "importable from production
 * code". An `exclude` entry does not achieve that. It keeps the directory out of the ROOTS; a
 * production file that imports it still compiles it into `dist`, which was reproduced.
 *
 * FAIL-CLOSED: an unreadable or empty config is an issue, not an empty scan.
 */
export const TENANCY_BUILD_CONFIG = 'services/tenancy/tsconfig.build.json';

/** The files `tsc -p tsconfig.build.json` compiles, repo-relative, or `{ error }`. */
function buildInputs(root) {
  // Forward slashes, because TypeScript asserts its own path normalisation when it attaches a
  // diagnostic to a config file — a Windows path throws a Debug Failure out of `readConfigFile`
  // instead of returning the parse error, and only on the malformed-config path where it matters.
  const configPath = resolve(root, TENANCY_BUILD_CONFIG).replace(/\\/g, '/');
  const read = ts.readConfigFile(configPath, ts.sys.readFile);
  if (read.error) {
    return {
      error:
        `${TENANCY_BUILD_CONFIG}: could not be read (` +
        `${ts.flattenDiagnosticMessageText(read.error.messageText, ' ')}), so the set of files ` +
        `this service ships cannot be established`,
    };
  }
  const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, dirname(configPath));
  if (parsed.errors.length > 0) {
    return {
      error: `${TENANCY_BUILD_CONFIG}: ${parsed.errors
        .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, ' '))
        .join('; ')}`,
    };
  }
  return { files: parsed.fileNames.map((fileName) => label(root, fileName)) };
}

/** Repo-relative, forward-slashed, so a message reads the same on either platform. */
function label(root, fileName) {
  const rooted = resolve(root);
  const absolute = resolve(fileName);
  const relative = absolute.startsWith(rooted) ? absolute.slice(rooted.length + 1) : absolute;
  return relative.replace(/\\/g, '/');
}

/**
 * The expression underneath every wrapper that changes NO RUNTIME VALUE — a parenthesis, a `!`, an
 * `as T`, a `satisfies T`, an old-style `<T>x`.
 *
 * ROUND 11 CORRECTION, and it is why this is a shared helper rather than a clause. `handApplication`
 * compared AST node kinds directly, so `(MP(p))(...)`, `MP(p)!(...)` and `(MP(p) as Applier)(...)`
 * were not "a call whose callee is a call" — each printed `PASS: 0 issues` over a live unguarded
 * `tenancy.tenant.create`, and each typechecks. `healthContractDrift` had the same shape one
 * wrapper wide: it unwrapped `as const` alone, so `('health.live' as const)` read as "not a string
 * literal". One helper, both readers, and a wrapper added to TypeScript later is one row here.
 */
function unwrapExpression(expression) {
  let current = expression;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isTypeAssertionExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

function where(root, declaration) {
  const file = declaration.getSourceFile();
  const { line } = file.getLineAndCharacterOfPosition(declaration.getStart());
  return `${label(root, file.fileName)}:${line + 1}`;
}

const DECLARATION_KINDS = new Map([
  [ts.SyntaxKind.VariableDeclaration, 'variable'],
  [ts.SyntaxKind.FunctionDeclaration, 'function'],
  [ts.SyntaxKind.InterfaceDeclaration, 'interface'],
  [ts.SyntaxKind.TypeAliasDeclaration, 'type alias'],
  [ts.SyntaxKind.EnumDeclaration, 'enum'],
  [ts.SyntaxKind.ModuleDeclaration, 'namespace'],
  [ts.SyntaxKind.Parameter, 'parameter'],
  [ts.SyntaxKind.PropertyDeclaration, 'property'],
  [ts.SyntaxKind.NamespaceImport, 'namespace import'],
  [ts.SyntaxKind.BindingElement, 'destructured binding'],
  [ts.SyntaxKind.ImportClause, 'default import'],
  [ts.SyntaxKind.ClassDeclaration, 'class'],
]);

function describeKind(declaration) {
  return DECLARATION_KINDS.get(declaration.kind) ?? ts.SyntaxKind[declaration.kind];
}

/**
 * The declaration the compiler binds this expression to, following import and re-export aliases
 * all the way to the end of the chain.
 *
 * `getAliasedSymbol` is what closes the round-3 re-export ceiling. That ceiling was "an import
 * naming the canonical module is TRUSTED to export the real class"; here the trust is unnecessary,
 * because the chain is followed to the declaration and the declaration's own file is what gets
 * compared. A module that re-exports a decoy under the canonical name resolves to the decoy's file
 * and is refused; a module that re-exports the real class resolves to the canonical file and is
 * accepted, which is the correct answer rather than a widened one — at runtime that binding IS the
 * real guard class.
 */
function resolveDeclarations(checker, expression) {
  let symbol = checker.getSymbolAtLocation(expression);
  if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
  return symbol?.declarations ?? [];
}

/**
 * THE HEALTH COMMANDS THESE `@MessagePattern` CALLS REGISTER, BY PROVENANCE — the names
 * `@veyviz/contracts` exports, never the names this file happens to spell.
 *
 * ROUND 10 (sol, HIGH 3). This replaces a `commandOf` that returned each `{ cmd: X }` argument's
 * SOURCE TEXT, so the exemption was satisfied by any three constants spelled `HEALTH_LIVE_COMMAND`,
 * `HEALTH_READY_COMMAND` and `HEALTH_DEEP_COMMAND` — including three `const`s declared two lines
 * above, carrying `tenancy.tenant.create`, `tenancy.tenant.approve` and `tenancy.tenant.list`.
 *
 * Anything that is not `{ cmd: <identifier bound to a named import of that constant> }` yields a
 * set that cannot match, so the caller refuses. Deliberately returns the empty set rather than a
 * reason: the exemption's own refusal message already names what would satisfy it, and every
 * non-matching shape is the same answer — this is not the health controller.
 */
function importedHealthCommands(checker, root, patternCalls) {
  const names = [];
  for (const call of patternCalls) {
    const [argument] = call.arguments;
    if (!argument || !ts.isObjectLiteralExpression(argument)) return [];
    const cmd = argument.properties.find(
      (property) => ts.isPropertyAssignment(property) && property.name.getText() === 'cmd',
    );
    if (!cmd || !ts.isIdentifier(cmd.initializer)) return [];
    const bound = boundImport(checker, root, cmd.initializer, TENANCY_HEALTH_COMMAND_MODULES);
    if (bound.reason) return [];
    names.push(bound.imported);
  }
  return names;
}

/**
 * WHAT THIS DECORATOR APPLIES, OR WHY THIS GATE CANNOT PROVE IT.
 *
 * Returns `{ name }` — the entry of `TENANCY_DECORATOR_MODULES` the callee binds to, `null` for a
 * proved decorator this gate does not read — or `{ text, reason }`, which is a REFUSAL.
 *
 * THE DEFAULT IS THE REFUSAL, and that is the round-9 change. Round 8 returned `null` for any
 * callee it did not recognise and `null` was ignored, so four separate ways of writing a real
 * `@MessagePattern` were invisible to the scan. There is exactly ONE accepted shape now —
 * `@Name(...)` where `Name` binds to a single `ImportSpecifier` naming an entry of the map — and
 * every other shape, named or unnamed, past or future, produces a refusal that reports the fact
 * the checker found rather than the rule that fired.
 *
 * The shapes sol enumerated are not rows here; they are consequences:
 *   `@Nest['MessagePattern'](...)`      the callee is not an identifier
 *   `@Nest.MessagePattern(...)`         the callee is not an identifier
 *   local re-export, aliased import     an ImportSpecifier, but its module is not the package
 *   `const { MessagePattern: MP } = require(...)`  a destructured binding, not an import
 *   `const MP = (p) => MessagePattern(p)`          a variable, not an import
 *
 * DECLARED CEILINGS, both false-RED rather than false-green: a Nest decorator re-exported through
 * a local module (`export { UseGuards } from '@nestjs/common'`) is refused, because the alias
 * chain ends at a BARE specifier this program deliberately does not resolve; and a decorator used
 * uncalled (`@Injectable`) is refused, because one accepted shape is a smaller surface than two.
 * Neither is written anywhere in this service.
 */
function classifyDecorator(checker, root, decorator) {
  const { expression } = decorator;
  if (!ts.isCallExpression(expression)) {
    return { text: expression.getText(), reason: 'it is not called' };
  }

  const callee = expression.expression;
  const text = callee.getText();
  if (!ts.isIdentifier(callee)) {
    return {
      text,
      reason: `the callee is a ${describeKind(callee)} rather than a plain identifier`,
    };
  }

  const bound = boundImport(checker, root, callee);
  if (bound.reason) return { text, reason: bound.reason };
  return {
    name: READ_DECORATORS.has(bound.imported) ? bound.imported : null,
    call: expression,
    callee,
  };
}

/**
 * The `TENANCY_DECORATOR_MODULES` entry this IDENTIFIER binds to, as `{ imported }`, or a
 * `{ reason }` naming what the checker found instead.
 *
 * Shared by the two halves of the round-9 rule so they cannot disagree about what "is a decorator"
 * means: `classifyDecorator` uses it on a decorator's callee, and the value-position sweep in
 * `findTenancyGuardCoverageIssues` uses it on every other identifier in the file.
 */
function boundImport(checker, root, identifier, modules = TENANCY_DECORATOR_MODULES) {
  const declarations = checker.getSymbolAtLocation(identifier)?.declarations ?? [];
  if (declarations.length !== 1) {
    return {
      reason:
        declarations.length === 0
          ? 'the callee resolves to no declaration at all'
          : `the callee resolves to ${declarations.length} merged declarations`,
    };
  }

  const [declaration] = declarations;
  if (!ts.isImportSpecifier(declaration)) {
    return {
      reason: `the callee resolves to a ${describeKind(declaration)} declared at ${where(root, declaration)}`,
    };
  }

  // `import { MessagePattern as MP }` — `propertyName` is the name the package exports, `name` is
  // the local one. The package's name is the only one that decides what Nest applies.
  const imported = (declaration.propertyName ?? declaration.name).text;
  // ImportSpecifier -> NamedImports -> ImportClause -> ImportDeclaration.
  const { moduleSpecifier } = declaration.parent.parent.parent;
  const module = ts.isStringLiteral(moduleSpecifier)
    ? moduleSpecifier.text
    : moduleSpecifier.getText();
  if (modules[imported] !== module) {
    return { reason: `the callee binds to ${imported} imported from '${module}'` };
  }
  return { imported };
}

function sameSet(actual, expected) {
  return [...actual].sort().join(' ') === [...expected].sort().join(' ');
}

/**
 * THE PACKAGES A DECORATOR MAY COME FROM, AND THE ONE SHAPE IN WHICH THEY MAY BE REACHED.
 *
 * ROUND 10 (sol, HIGH 2), and it is the value-position half finally getting the round-9 inversion.
 * That sweep called `boundImport` and reported ONLY when it succeeded — so a namespace import, a
 * local re-export or a destructured `require` returned a `reason`, the sweep dropped it on the
 * floor, and this ordinary `.ts` code was invisible while registering a real Nest handler:
 *
 *     Nest.MessagePattern({ cmd: 'tenancy.tenant.create' })(C.prototype, 'hidden', descriptor)
 *
 * The class carries zero syntactic patterns, both liveness floors are satisfied by other files, and
 * the gate passes. Reproduced against the shipped binary on the real tenancy tree.
 *
 * It narrows how the decorator packages may be REACHED, and round 11 measured that narrowing it is
 * all this rule does. THE CLAIM THAT USED TO STAND HERE — "every other route to those packages,
 * present or future, is refused where it enters" — IS FALSE, and the same sentence in round 10's
 * commit message is false with it. Three routes were measured straight through it, each ending in
 * `PASS: 0 issues` over a live unguarded `tenancy.tenant.create`, archived under
 * `.review-scratch/l1cat-r11/high2-all3-repro-before.txt`:
 *
 *   - a non-literal specifier — `decoratorPackage` reads string literals, so
 *     `require(['@nestjs', 'microservices'].join('/'))` names no module it can see;
 *   - an aliased loader — `const load = require`, because the `require()` arm matches a callee
 *     spelled literally `require`;
 *   - and the one that needs no loader at all: a local module writing
 *     `import { MessagePattern } from '@nestjs/microservices'; export { MessagePattern };` — an
 *     `ExportDeclaration` with NO module specifier, so there is no crossing here to see — then
 *     `import { MessagePattern as MP } from './nest-alias'` and a hand application. Every single
 *     statement is the one accepted shape.
 *
 * Enumerating a fourth, fifth and sixth crossing is the rounds 3-8 game one level up. What closes
 * the family instead is `handApplication` below, which does not ask where the function came from.
 * This rule stays because the two are complementary rather than redundant — it keeps the module
 * object out of the file, that one keeps the application out of it — and because it is what makes
 * `boundImport` able to follow the names that remain.
 *
 * MEASURED COST: zero. All 31 build inputs in `services/tenancy/src` reach `@nestjs/common`,
 * `@nestjs/microservices` and `@nestjs/mongoose` by named import today, `import type` included.
 * DECLARED CEILING: a legitimate `import * as Nest from '@nestjs/common'` for some non-decorator
 * purpose is refused, and the contributor names the imports instead. A side-effect-only
 * `import 'pkg'` is accepted, because it binds nothing.
 */
const TENANCY_DECORATOR_PACKAGES = new Set(Object.values(TENANCY_DECORATOR_MODULES));

function moduleTextOf(specifier) {
  return specifier && ts.isStringLiteralLike(specifier) ? specifier.text : null;
}

/**
 * The decorator package this specifier reaches, INCLUDING BY SUBPATH, or `null`.
 *
 * `@nestjs/microservices/decorators` is a real, importable path that exports the real
 * `MessagePattern`. An exact-string set would have missed it in both directions — the crossing rule
 * would not have fired, and a named import from it satisfies neither the decorator rule (whose
 * (name, package) pair wants the package root) nor the value-position rule, so a hand application
 * through a subpath would have been invisible. Prefix matching closes the whole subtree, and a
 * named import must therefore come from the package ROOT, which is what all 32 non-spec files write.
 */
function decoratorPackage(specifier) {
  const module = moduleTextOf(specifier);
  if (!module) return null;
  const owner = [...TENANCY_DECORATOR_PACKAGES].find(
    (candidate) => module === candidate || module.startsWith(`${candidate}/`),
  );
  return owner ? module : null;
}

/** What this node does to a decorator package that is not a plain named import, or `null`. */
function decoratorModuleMisuse(node) {
  if (ts.isImportDeclaration(node)) {
    const module = decoratorPackage(node.moduleSpecifier);
    if (!module) return null;
    // ROUND 11, LOW 6: the SUBPATH test used to run first, so
    // `import '@nestjs/common/some/thing';` was refused while the ceiling two paragraphs up
    // promised it was accepted "because it binds nothing". Binding nothing is the whole test —
    // no clause, no identifier, nothing for anything to apply — so it is checked first.
    const clause = node.importClause;
    if (!clause) return null;
    if (!TENANCY_DECORATOR_PACKAGES.has(module)) {
      return `imports from '${module}', a SUBPATH of a decorator package`;
    }
    if (clause.name) return `binds a DEFAULT import of '${module}'`;
    if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)) {
      return `binds a NAMESPACE import of '${module}'`;
    }
    return null;
  }
  if (ts.isExportDeclaration(node)) {
    const module = decoratorPackage(node.moduleSpecifier);
    return module && `RE-EXPORTS '${module}'`;
  }
  if (ts.isImportEqualsDeclaration(node)) {
    const reference = node.moduleReference;
    if (!ts.isExternalModuleReference(reference)) return null;
    const module = decoratorPackage(reference.expression);
    return module && `binds '${module}' through an import-equals declaration`;
  }
  if (ts.isCallExpression(node)) {
    const loader =
      node.expression.kind === ts.SyntaxKind.ImportKeyword
        ? 'import()'
        : ts.isIdentifier(node.expression) && node.expression.text === 'require'
          ? 'require()'
          : null;
    if (!loader) return null;
    const module = decoratorPackage(node.arguments[0]);
    return module && `loads '${module}' with ${loader}`;
  }
  return null;
}

/**
 * A DECORATOR APPLIED BY HAND, DECIDED ON THE APPLICATION AND NOT ON WHERE THE FUNCTION CAME FROM.
 *
 * ROUND 11, HIGH 2. Every route above narrows how `MessagePattern` may be OBTAINED, and every one
 * of them can be walked around, because a module boundary has many crossings and a gate can only
 * refuse the ones it can name. The APPLICATION has one shape and cannot be written another way: a
 * Nest decorator factory returns the decorator, so applying one by hand is always
 *
 *     factory(pattern)(Target.prototype, 'handler', descriptor)
 *
 * — a call whose callee is itself a call. That is refused here whatever the callee resolves to, or
 * fails to resolve to, which is the round-9 inversion ("refuse what I cannot resolve") applied to
 * the half that never got it. All three round-11 evasions die on this one clause, and so does the
 * fourth nobody has written, because none of them can register a handler without applying one.
 *
 * DELIBERATE DEVIATION FROM THE PRESCRIBED FIX, with the measurement that decided it. The round-10
 * verdict prescribed refusing this shape only when the first argument is a `.prototype` property
 * access. That extra condition is one token away from being evaded — `const proto = C.prototype`
 * defeats it — and buys nothing: over the 31 real build inputs, `f(...)(...)` occurs ZERO times and
 * `f(...)(X.prototype, ...)` also occurs zero times, so the narrower rule has exactly the same
 * measured cost as the broader one and strictly less reach
 * (`.review-scratch/l1cat-r11/high2-falsered-cost.txt`). One condition, not two.
 *
 * ROUND 11 CORRECTION, and the deviation above was right about the principle while the rule shipped
 * had the same property one line over. Comparing AST node kinds meant a parenthesis, a `!` or an
 * `as` broke the match, so all three of these pass `tsc -p tsconfig.build.json --noEmit` and all
 * three printed `PASS: 0 issues` over a live unguarded `tenancy.tenant.create`
 * (`.review-scratch/l1cat-r11b/fix2-repro-*-before.txt`):
 *
 *     (MP({ cmd })) (C.prototype, 'handle', d);
 *     MP({ cmd })!  (C.prototype, 'handle', d);
 *     (MP({ cmd }) as Applier)(C.prototype, 'handle', d);
 *
 * The callee is unwrapped through every value-preserving wrapper before the kind test — see
 * `unwrapExpression`. Note what makes those three reachable at all: `MP` arrives through the local
 * re-export in the ceiling below, so the value-position sweep cannot follow it and this clause is
 * the only thing standing there. With a plain `import { MessagePattern }` the sweep refuses them
 * anyway, which is why the reproduction needs both halves.
 *
 * DECLARED CEILING, as what fails: this reads the APPLICATION, so splitting it across two
 * statements — `const apply = MP({ cmd }); apply(C.prototype, 'h', d);` — is not a call whose
 * callee is a call, and passes. It also passes `decoratorModuleMisuse` when `MP` arrives through a
 * local re-export. That is not a theoretical residue: the reviewer confirmed at the runtime that
 * the split form REGISTERS A REAL HANDLER — `Reflect.getMetadata(PATTERN_METADATA, ...)` carries
 * the pattern and Nest's own `ListenerMetadataExplorer` reports it — so an unguarded tenancy
 * command written that way SHIPS. Closing it needs the value-position sweep to follow alias chains
 * (`ImportSpecifier -> ExportSpecifier -> ImportSpecifier`) to their end rather than one hop, which
 * is a different change to `boundImport`; the runtime gate recommended in this module's header
 * closes it and the whole family with it.
 *
 * MEASURED FALSE-RED SURFACE: the one occurrence of `f(...)(...)` anywhere under
 * `services/tenancy/src` is `guardWith({ ... })()` at `tenancy-command.controller.spec.ts:1015`,
 * which `tsconfig.build.json` excludes from its roots and nothing imports, so it is not in the
 * compiled closure this gate scans.
 */
function handApplication(node) {
  return ts.isCallExpression(node) && ts.isCallExpression(unwrapExpression(node.expression));
}

/**
 * Every `@MessagePattern` under `sourceRoot` is either carried by a class whose `@UseGuards`
 * resolves to a canonical guard class, or is one of the pinned health commands.
 *
 * Returns repo-relative issue strings; an empty array is a pass.
 */
export function findTenancyGuardCoverageIssues({
  root = process.cwd(),
  sourceRoot = TENANCY_SOURCE_ROOT,
} = {}) {
  const issues = [];
  // WHY THERE IS NO `files.length === 0` CHECK HERE, stated accurately rather than more strongly
  // than the measurement supports (round 11 correction). TypeScript reports TS18003 ("No inputs
  // were found in config file") when `include` matches nothing, when `exclude` eats everything, and
  // when the directory is missing — but NOT for an explicit `"files": []`, which returns zero files
  // and zero errors. That path is still caught, just not here: an empty scan finds no guarded
  // pattern and no exempt class, so the `guardedPatterns < 2` and `exemptClassSeen` floors at the
  // bottom of this function both fire. There is no silent-empty route; the reason above was simply
  // incomplete.
  const { files, error } = buildInputs(root);
  if (error) return [error];

  const drift = healthContractDrift(root);
  if (drift) issues.push(drift);

  const accepted = Object.entries(TENANCY_GUARD_MODULES)
    .map(([guard, module]) => `${guard} (${sourceRoot}/${module}.ts)`)
    .sort()
    .join(' or ');

  // A refusal has to be actionable without opening this file, so it names every decorator that
  // would satisfy it and the package each one comes from.
  const acceptedDecorators = Object.entries(TENANCY_DECORATOR_MODULES)
    .map(([name, module]) => `${name} (${module})`)
    .sort()
    .join(', ');

  const program = ts.createProgram(
    files.map((file) => resolve(root, file)),
    COMPILER_OPTIONS,
    createHost(),
  );
  const checker = program.getTypeChecker();

  /**
   * THE ACCEPTED GUARD CLASSES, AS AST NODES, taken from each canonical module's EXPORT TABLE.
   *
   * Round 8 (sol, HIGH 1): the comparison this replaces was `(declaring file, declared name)`,
   * which is FILE identity wearing the checker's clothes. A nested no-op
   * `class TenantScopedCommandGuard` declared INSIDE the canonical guard module satisfies both
   * halves — right file, right name — while being a class the module never exports, so a
   * controller registered from that nested scope shipped a live `@MessagePattern` behind a guard
   * returning `true`. Reproduced against the shipped binary before this change.
   *
   * A controller receives the module's EXPORT, so that is the thing to compare against, and it is
   * compared by node identity rather than by any property of the node. `getAliasedSymbol` follows
   * an `export { X } from './y'` chain the same way the reference side does, so the two sides meet
   * at the same declaration whichever route each took.
   *
   * An empty map is deliberately not an error of its own: nothing can then be accepted, every
   * guarded controller is refused by name, and the `guardedPatterns` floor below turns the scan
   * red. A canonical module that is missing or has stopped exporting its guard fails closed.
   */
  const acceptedDeclarations = new Map();
  for (const [guard, module] of Object.entries(TENANCY_GUARD_MODULES)) {
    const moduleFile = program.getSourceFile(resolve(root, `${sourceRoot}/${module}.ts`));
    const moduleSymbol = moduleFile && checker.getSymbolAtLocation(moduleFile);
    if (!moduleSymbol) continue;
    for (const exported of checker.getExportsOfModule(moduleSymbol)) {
      if (exported.name !== guard) continue;
      const resolved =
        exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
      for (const declaration of resolved.declarations ?? []) {
        if (ts.isClassDeclaration(declaration)) acceptedDeclarations.set(declaration, guard);
      }
    }
  }

  // A ROOT THAT DID NOT PARSE MUST NOT VANISH. The closure below only contains files the program
  // actually loaded, so a root missing from it would simply be skipped — the fail-open direction.
  for (const file of files) {
    if (!program.getSourceFile(resolve(root, file))) issues.push(`${file}: could not be parsed`);
  }

  /**
   * WHAT THE BUILD COMPILES, WHICH IS THE CLOSURE OF ITS ROOTS AND NOT THE ROOT LIST.
   *
   * ROUND 11 CORRECTION, reproduced against the shipped binary before it was changed. Round 11
   * correctly stopped guessing the build inputs and asked `tsconfig.build.json` — then iterated
   * `parsed.fileNames`, which is only where `tsc` STARTS. `exclude` takes a file out of the roots;
   * it does not take it out of the emit, because one `import` puts it back. So an ordinary
   * decorated Nest controller in `src/evil-hidden.spec.ts`, imported by `tenancy.module.ts` and
   * listed in its `controllers`, was invisible here while `tsc -p tsconfig.build.json` emitted
   * `dist/evil-hidden.spec.js` carrying a live unguarded `tenancy.tenant.approve` and
   * `dist/tenancy.module.js` registered it. `Dockerfile:38` copies that `dist` into the runner and
   * `CMD` is `node dist/main.js`. Same result for `src/testing/evil-shipped.ts`.
   *
   * The program's own file list is the answer, because the program is built from the same roots the
   * build uses and resolves the same imports. Roots are kept even if one ever sits outside
   * `sourceRoot`, so narrowing to `sourceRoot` can only drop files this gate never claimed.
   *
   * MEASURED FALSE-RED COST: zero. On the clean tree the roots and the closure under `src/` are both
   * 31 files and they are the same 31 (`.review-scratch/l1cat-r11b/fix1-falsered-cost-clean.txt`).
   */
  const scanRoot = resolve(root, sourceRoot);
  const rootFiles = new Set(files.map((file) => resolve(root, file)));
  const scanned = program.getSourceFiles().filter((sourceFile) => {
    const absolute = resolve(sourceFile.fileName);
    return rootFiles.has(absolute) || absolute.startsWith(`${scanRoot}${sep}`);
  });

  let guardedPatterns = 0;
  let exemptClassSeen = false;

  for (const sourceFile of scanned) {
    const file = label(root, sourceFile.fileName);

    // EVERY class-like node in the file, at any depth. The round-6 and round-7 bypasses both lived
    // in a nested scope that a top-level-only walk never reached.
    const decoratorCallees = new Set();
    const visit = (node) => {
      if (ts.isClassLike(node)) checkClass(node);
      ts.forEachChild(node, visit);
    };
    ts.forEachChild(sourceFile, visit);

    /**
     * THE OTHER HALF OF THE SAME INVERSION, and it is an addition beyond sol's four shapes rather
     * than one of them — sol's round-8 ruling 3 named it as remaining outside the scan.
     *
     * `MessagePattern({ cmd: 'x' })(Controller.prototype, 'handler', descriptor)` registers exactly
     * the metadata `@MessagePattern` registers, with no decorator syntax anywhere. A rule that
     * reads only decorator positions is therefore fail-open by construction in precisely the way
     * the old `null`-means-ignore default was, and closing the decorator half alone would have left
     * the identical hole one syntax over. So the two names this gate READS may appear ONLY as a
     * decorator callee; anywhere else in tenancy source is a refusal.
     *
     * MEASURED COST: zero today. `MessagePattern` and `UseGuards` appear in `services/tenancy/src`
     * only in decorator position and in prose comments, which are not in the AST. What it refuses
     * is the Nest `applyDecorators` helper idiom — and that idiom is already refused at the
     * decorator site by the map above, so the two rules agree rather than compete.
     *
     * ROUND 10 (sol, HIGH 2) ADDED THE SECOND CLAUSE, and it is the one that makes this half
     * complete rather than a fourth enumeration. The rule above only fires when `boundImport`
     * SUCCEEDS, which is the same `reason`-means-ignore default the decorator half shed in round 9:
     * a namespace import, a local re-export or a destructured `require` returns a reason, and
     * `Nest.MessagePattern({...})(C.prototype, 'hidden', descriptor)` was invisible. So the module
     * CROSSING is refused too — see `decoratorModuleMisuse`. The two clauses divide cleanly: this
     * one catches a name this gate CAN follow being called by hand, that one catches every route
     * that would stop it following the name at all.
     */
    const inspect = (node) => {
      const misuse = decoratorModuleMisuse(node);
      if (misuse) {
        issues.push(
          `${where(root, node)}: this ${misuse} — a decorator package may be reached only as ` +
            `\`import { Name } from '<package>'\`, because that is the only shape whose bindings ` +
            `this gate can resolve; any other route hands the module object to code that can apply ` +
            `@MessagePattern or @UseGuards with no decorator for this gate to read. Name the ` +
            `imports you need instead.`,
        );
      }
      if (handApplication(node)) {
        issues.push(
          `${where(root, node)}: this calls the result of a call — \`factory(...)(...)\` is how a ` +
            `Nest decorator factory is applied by hand, and a hand application registers exactly ` +
            `the metadata @MessagePattern or @UseGuards registers with no decorator for this gate ` +
            `to read. It is refused whatever the callee turns out to be, because proving what it ` +
            `is means resolving every route into the decorator packages and there is always one ` +
            `more. If this IS a decorator, apply it as @Name(...); if it is not — a curried helper, ` +
            `\`promisify(fn)(x)\`, a factory returning a function — bind the intermediate result to ` +
            `a name first (\`const f = promisify(fn); f(x);\`), which this rule reads as an ` +
            `ordinary call.`,
        );
      }
      if (
        ts.isIdentifier(node) &&
        !decoratorCallees.has(node) &&
        !ts.isImportSpecifier(node.parent) &&
        !ts.isExportSpecifier(node.parent)
      ) {
        const bound = boundImport(checker, root, node);
        if (!bound.reason && READ_DECORATORS.has(bound.imported)) {
          issues.push(
            `${file}: ${bound.imported} is referenced at ${where(root, node)} outside a decorator ` +
              `position; calling it by hand registers the same Nest metadata with no decorator for ` +
              `this gate to read, so it is refused — apply it as @${bound.imported}(...)`,
          );
        }
      }
      ts.forEachChild(node, inspect);
    };
    ts.forEachChild(sourceFile, inspect);

    function checkClass(node) {
      const className = node.name?.text ?? '<anonymous class expression>';
      const patternCalls = [];
      const guards = [];
      let unprovable = false;

      // EVERY decorator this class carries: the class itself, its members, and its members'
      // parameters. Parameters cost nothing to include — `@InjectModel`, `@Inject`, `@Optional`
      // and `@Payload` are already in the map — and including them removes the argument that some
      // decorator position was left unproved.
      const decorated = [node];
      for (const member of node.members) decorated.push(member, ...(member.parameters ?? []));

      for (const owner of decorated) {
        for (const decorator of ts.getDecorators(owner) ?? []) {
          const found = classifyDecorator(checker, root, decorator);
          if (found.reason) {
            // THE ROUND-9 INVERSION. An unresolvable callee used to return `null` and be ignored,
            // which made four separate ways of writing a real `@MessagePattern` invisible. It is
            // now a refusal, so the shape nobody has enumerated fails the same way the four
            // enumerated ones do.
            unprovable = true;
            issues.push(
              `${file}: class ${className} carries decorator @${found.text} — ${found.reason}, ` +
                `so this gate cannot prove which decorator is applied; it refuses what it cannot ` +
                `prove, because a Nest handler it cannot see is a tenancy command with no guard. ` +
                `Write @Name(...) where Name is a direct named import, aliased or not, of one ` +
                `of: ${acceptedDecorators}`,
            );
            continue;
          }
          decoratorCallees.add(found.callee);
          if (found.name === 'MessagePattern') patternCalls.push(found.call);
          // Only a CLASS-level `@UseGuards` puts a guard in force for every handler on the class.
          else if (found.name === 'UseGuards' && owner === node) guards.push(found.call);
        }
      }

      // Checked BEFORE the no-patterns exit: a class whose only handler decorator is unprovable
      // has no visible pattern, which is exactly the shape that must not pass quietly.
      if (unprovable) return;

      if (patternCalls.length === 0) return;

      if (guards.length === 0) {
        // THE HEALTH EXEMPTION, PINNED FIVE WAYS. File, class name, command provenance and the
        // exact set are round 10's; the value of each command (`healthContractDrift`, checked once
        // above) and the SCOPE below are round 11's.
        //
        // ROUND 11, LOW 3: a nested twin inside the exempt file that imports the REAL constants
        // satisfies the file, name and provenance pins together — measured `PASS: 0 issues`. Nest
        // loads the class the module exports, so the exempt class must be declared at the top level
        // of that module; a class built inside a function is something else wearing its name.
        if (
          ts.isSourceFile(node.parent) &&
          file === `${sourceRoot}/${TENANCY_HEALTH_CONTROLLER_FILE}` &&
          className === TENANCY_HEALTH_CONTROLLER &&
          sameSet(importedHealthCommands(checker, root, patternCalls), TENANCY_HEALTH_COMMANDS)
        ) {
          exemptClassSeen = true;
          return;
        }
        issues.push(
          `${file}: class ${className} declares @MessagePattern without a class-level ` +
            `@UseGuards(${TENANCY_CLASS_LEVEL_GUARDS.join(' or ')}) and is not the pinned health exemption`,
        );
        return;
      }

      const references = guards.flatMap((call) => [...call.arguments]);
      if (references.length !== 1) {
        issues.push(
          `${file}: class ${className} carries @UseGuards with ${references.length} guard ` +
            `references; exactly one is accepted, so that the one guard in force is unambiguous`,
        );
        return;
      }

      const [reference] = references;
      const text = reference.getText();
      // A PLAIN IDENTIFIER, decided on the AST node and not on its spelling. `@UseGuards(G.Guard)`
      // after `import * as G from '<canonical>'` would resolve correctly and is refused anyway:
      // nothing in this service writes it, declining it keeps the accepted surface to one shape,
      // and a fail-closed decline reddens for whoever writes it rather than passing quietly.
      if (!ts.isIdentifier(reference)) {
        issues.push(
          `${file}: class ${className} carries @UseGuards(${text}) but ${text} is a ` +
            `${describeKind(reference)} rather than a plain identifier; name the guard directly ` +
            `so its declaration can be resolved`,
        );
        return;
      }

      const declarations = resolveDeclarations(checker, reference);
      if (declarations.length === 0) {
        issues.push(
          `${file}: class ${className} carries @UseGuards(${text}) but ${text} resolves to no ` +
            `declaration at all — the accepted guards are ${accepted}`,
        );
        return;
      }
      // A MERGED SYMBOL is refused rather than picked from, and this is a DECLARED CEILING with a
      // real cost: a guard class legitimately merged with a namespace or an interface reddens here
      // even though it is the real guard. Picking one declaration would be a guess, and the guess
      // is exactly what is under review — a decoy that merges with the canonical name would decide
      // the answer by declaration order. Neither guard merges with anything today.
      if (declarations.length > 1) {
        issues.push(
          `${file}: class ${className} carries @UseGuards(${text}) but ${text} resolves to ` +
            `${declarations.length} merged declarations (${declarations
              .map((each) => `${describeKind(each)} at ${where(root, each)}`)
              .join(', ')}); a guard must resolve to exactly one class declaration`,
        );
        return;
      }
      const [declaration] = declarations;
      if (!ts.isClassDeclaration(declaration)) {
        issues.push(
          `${file}: class ${className} carries @UseGuards(${text}) but ${text} resolves to a ` +
            `${describeKind(declaration)} declared at ${where(root, declaration)}, not to a guard ` +
            `class — the accepted guards are ${accepted}`,
        );
        return;
      }

      const declaredName = declaration.name?.text ?? '<anonymous>';
      if (!acceptedDeclarations.has(declaration)) {
        issues.push(
          `${file}: class ${className} carries @UseGuards(${text}) but ${text} resolves to class ` +
            `${declaredName} declared at ${where(root, declaration)}, which is not a guard this ` +
            `gate accepts — the accepted guards are ${accepted}`,
        );
        return;
      }

      guardedPatterns += patternCalls.length;
    }
  }

  // A scan that finds nothing must not read as a pass. Comments contribute nothing to this floor:
  // a commented-out `@MessagePattern` is not in the AST at all.
  if (guardedPatterns < 2) {
    issues.push(`${sourceRoot}: no guarded tenancy @MessagePattern found at all`);
  }
  if (!exemptClassSeen) {
    issues.push(`${sourceRoot}: ${TENANCY_HEALTH_CONTROLLER} health exemption not found`);
  }
  return issues;
}
