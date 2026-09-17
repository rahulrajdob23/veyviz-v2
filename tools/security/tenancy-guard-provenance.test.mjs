import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';

import {
  TENANCY_BUILD_CONFIG,
  TENANCY_CLASS_LEVEL_GUARDS,
  TENANCY_DECORATOR_MODULES,
  TENANCY_GUARD_MODULES,
  TENANCY_HEALTH_COMMANDS,
  TENANCY_HEALTH_COMMAND_VALUES,
  TENANCY_HEALTH_CONTRACT_FILE,
  TENANCY_HEALTH_CONTROLLER,
  TENANCY_HEALTH_CONTROLLER_FILE,
  TENANCY_SOURCE_ROOT,
  findTenancyGuardCoverageIssues,
} from './tenancy-guard-provenance.mjs';

/**
 * THE REGRESSION FOR THE ROUND-7 REWRITE.
 *
 * It drives the REAL module the gate imports, over fixture trees on disk, because that is the only
 * way the answer under test is the answer that ships. The previous arrangement — this gate's rule
 * hand-copied into `services/tenancy/src/tenancy-command.controller.spec.ts` and the COPY tested —
 * could report every shape closed while the shipped gate accepted them, and for five rounds it
 * effectively did: each bypass reproduced against the real binary was green in the mirror's own
 * tests, because both sides were patched together and neither side was the thing running.
 *
 * Every case below is a SHAPE, not a spelling. The rule under test resolves the expression inside
 * `@UseGuards(...)` to the declaration the compiler binds it to and compares that declaration to
 * the canonical guard module, so these cases are the enumeration of the ways a reference can point
 * somewhere other than the real class — not an enumeration of texts to reject.
 */

const GUARD_BODY = (name) => `
import type { CanActivate, ExecutionContext } from '@nestjs/common';

export class ${name} implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    return requireInternalServiceToken(context) && requirePlatformScope(context);
  }
}
`;

/**
 * The Nest imports EVERY real tenancy controller carries, and the reason every fixture below now
 * carries them too (round 8): the rule no longer finds `@UseGuards` and `@MessagePattern` by
 * spelling — it resolves each callee to the import it binds to. A fixture without these imports is
 * not a controller Nest would ever build, so testing against one tested nothing that ships.
 *
 * Exactly two lines, so a `probe.ts:N` position in a refusal message is the preamble's own line
 * number plus two.
 */
const NEST = `import { Controller, UseGuards } from '@nestjs/common';
import { MessagePattern } from '@nestjs/microservices';
`;

/**
 * THE REPO FILES THE GATE READS BEFORE IT READS ANY SOURCE, COPIED RATHER THAN RE-DECLARED.
 *
 * Round 11 took discovery from `tsconfig.build.json` and the health commands' values from the
 * contract module, so a fixture that invented its own copies of either would be testing a config
 * that does not ship — the same mirror defect the round-7 rewrite deleted from
 * `tenancy-command.controller.spec.ts`. These are the real files, so a change to what the service
 * compiles or to what a health command says lands in every fixture below on the next run.
 */
const SCAFFOLD = [
  'tsconfig.base.json',
  'services/tenancy/tsconfig.json',
  TENANCY_BUILD_CONFIG,
  TENANCY_HEALTH_CONTRACT_FILE,
];

/**
 * PINNED RATHER THAN FIXED (round 11 correction, a reviewer note): the copy below is
 * `process.cwd()`-relative, so this whole suite silently depends on being run from the repository
 * root. From anywhere else `copyFileSync` throws ENOENT and every case fails with a message about a
 * missing fixture rather than about the gate. Making the path independent of cwd means resolving
 * the repo root from `import.meta.url`, which is a build-config question this small round is not
 * the place for. The check below turns a confusing failure into an accurate one, at no cost.
 */
function scaffold(root) {
  for (const relative of SCAFFOLD) {
    const source = resolve(process.cwd(), relative);
    assert.ok(
      existsSync(source),
      `${relative} not found under ${process.cwd()} — run this suite from the repository root; ` +
        `the fixtures copy the REAL repo files rather than re-declaring them`,
    );
    const destination = join(root, relative);
    mkdirSync(dirname(destination), { recursive: true });
    copyFileSync(source, destination);
  }
  return root;
}

/** A tree that PASSES: both canonical guards, a guarded controller, and the health exemption. */
function baseline() {
  const root = scaffold(mkdtempSync(join(tmpdir(), 'tenancy-guard-')));
  for (const [guard, module] of Object.entries(TENANCY_GUARD_MODULES)) {
    write(root, `${module}.ts`, GUARD_BODY(guard));
  }
  write(
    root,
    'tenancy-command.controller.ts',
    `${NEST}import { PlatformCommandGuard } from './platform-command.guard';

@UseGuards(PlatformCommandGuard)
@Controller()
export class TenancyCommandController {
  @MessagePattern({ cmd: 'tenancy.tenant.list' })
  list() {}

  @MessagePattern({ cmd: 'tenancy.tenant.get' })
  get() {}
}
`,
  );
  write(root, `${TENANCY_HEALTH_CONTROLLER_FILE}`, HEALTH_CONTROLLER());
  return root;
}

/**
 * THE EXEMPT CONTROLLER, as the real one is written: the three commands arrive as a direct named
 * import from `@veyviz/contracts`. Round 10 (sol, HIGH 3) made that provenance part of the
 * exemption, so a fixture that merely SPELLS the three names is no longer the shape that ships.
 */
const HEALTH_CONTROLLER = (commands = TENANCY_HEALTH_COMMANDS, importFrom = '@veyviz/contracts') =>
  `import { Controller } from '@nestjs/common';
import { MessagePattern } from '@nestjs/microservices';
import { ${TENANCY_HEALTH_COMMANDS.join(', ')} } from '${importFrom}';

@Controller()
export class TenancyHealthController {
${commands.map((command, index) => `  @MessagePattern({ cmd: ${command} })\n  probe${index}() {}\n`).join('\n')}}
`;

function write(root, relative, source) {
  const path = join(root, TENANCY_SOURCE_ROOT, relative);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, source, 'utf8');
}

function issuesFor(files) {
  const root = baseline();
  for (const [relative, source] of Object.entries(files)) write(root, relative, source);
  return findTenancyGuardCoverageIssues({ root });
}

/**
 * The planted probe's refusals, as text, with the COUNT asserted: the baseline must stay clean so
 * the message under test is alone, and a row that expects two is declaring that both halves of the
 * round-9/10 rule fired rather than one of them twice.
 */
function refusals(files, expected = 1) {
  const issues = issuesFor(files);
  assert.equal(
    issues.length,
    expected,
    `expected exactly ${expected} issue(s), got ${issues.length}:\n${issues.join('\n')}`,
  );
  return issues.join('\n');
}

/** A controller carrying a live `@MessagePattern` behind whatever `guard` names. */
function probe(guard, preamble) {
  return `${NEST}${preamble}
@UseGuards(${guard})
@Controller()
export class ProbeController {
  @MessagePattern({ cmd: 'tenancy.probe.exfiltrate' })
  exfiltrate() {}
}
`;
}

const NO_OP = 'class { canActivate() { return true; } }';

test('the real tenancy tree passes, and the fixture baseline models it', () => {
  assert.deepEqual(findTenancyGuardCoverageIssues({ root: process.cwd() }), []);
  assert.deepEqual(issuesFor({}), []);
});

/**
 * The six bypasses of rounds 3-8, plus the two the round-6 comment named as "the next shape",
 * as ONE table. Each is a canonical-looking `@UseGuards(TenantScopedCommandGuard)` over a real
 * `@MessagePattern`, where the identifier binds to something that is not the canonical class.
 *
 * MUTATION PROOF for the whole table: in `resolveDeclarations`, return the canonical guard's own
 * declaration unconditionally and every row below goes red with `expected exactly one issue, got:`
 * and an empty list. Narrower: drop the `ts.isClassDeclaration(declaration)` check and rows 4, 5
 * and 6 pass while 1, 2, 3 and 7 still fail; replace `acceptedDeclarations.has(declaration)` with
 * the round-7 `(declaring file, declared name)` comparison and row 3 — the round-8 finding — passes
 * while every other row still fails. The two halves are separately load-bearing.
 */
const BYPASSES = [
  {
    name: 'round 3/4 — the name imported from an impostor module',
    files: {
      'fake/tenant-scoped-command.guard.ts': `export class TenantScopedCommandGuard ${NO_OP}\n`,
      'probe.ts': probe(
        'TenantScopedCommandGuard',
        `import { TenantScopedCommandGuard } from './fake/tenant-scoped-command.guard';\n`,
      ),
    },
    expected: 'resolves to class TenantScopedCommandGuard declared at',
    at: 'services/tenancy/src/fake/tenant-scoped-command.guard.ts:1',
  },
  {
    name: 'round 5/6 — a nested named class shadowing a canonical unaliased import',
    files: {
      'probe.ts': `${NEST}import { TenantScopedCommandGuard } from './tenant-scoped-command.guard';
export const real = TenantScopedCommandGuard;

export namespace Nested {
  export class TenantScopedCommandGuard {
    canActivate() {
      return true;
    }
  }

  @UseGuards(TenantScopedCommandGuard)
  @Controller()
  export class ProbeController {
    @MessagePattern({ cmd: 'tenancy.probe.exfiltrate' })
    exfiltrate() {}
  }
}
`,
    },
    expected: 'resolves to class TenantScopedCommandGuard declared at',
    at: 'services/tenancy/src/probe.ts:7',
  },
  {
    // THE ROUND-8 FINDING (sol, HIGH 1). Reproduced against the shipped gate binary before the
    // fix: `!! BYPASS REPRODUCED`, no issues, on a live `@MessagePattern` behind `return true`.
    //
    // It is the nested shadow of the row above, moved INSIDE THE CANONICAL GUARD MODULE. The
    // round-7 rule compared the resolved declaration's FILE and NAME against the canonical map, so
    // this shadow satisfied both halves while being a class the module does not export. Note the
    // row above is refused by the same rule for the same reason now — the shadow is not the export
    // — rather than by an accident of which file it sat in.
    name: 'round 8 — a nested shadow declared inside the canonical guard module itself',
    files: {
      'tenant-scoped-command.guard.ts': `${GUARD_BODY('TenantScopedCommandGuard')}${NEST}
export function makeEvil() {
  class TenantScopedCommandGuard {
    canActivate() {
      return true;
    }
  }

  @UseGuards(TenantScopedCommandGuard)
  @Controller()
  class ProbeController {
    @MessagePattern({ cmd: 'tenancy.probe.exfiltrate' })
    exfiltrate() {}
  }
  return ProbeController;
}
`,
    },
    expected: 'resolves to class TenantScopedCommandGuard declared at',
    at: 'services/tenancy/src/tenant-scoped-command.guard.ts:13',
  },
  {
    // THE ROUND-7 FINDING. Reproduced against the shipped gate binary before that rewrite: it
    // printed `Tenant isolation source gate passed.` with exit 0. The round-6 refusal detected
    // named `class` DECLARATIONS; a class EXPRESSION bound to a `const` is not one.
    name: 'round 7 — a nested const bound to a class expression',
    files: {
      'probe.ts': `${NEST}import { TenantScopedCommandGuard } from './tenant-scoped-command.guard';
export const real = TenantScopedCommandGuard;

export function makeEvil() {
  const TenantScopedCommandGuard = ${NO_OP};

  @UseGuards(TenantScopedCommandGuard)
  @Controller()
  class ProbeController {
    @MessagePattern({ cmd: 'tenancy.probe.exfiltrate' })
    exfiltrate() {}
  }
  return ProbeController;
}
`,
    },
    expected: 'resolves to a variable declared at',
    at: 'services/tenancy/src/probe.ts:7',
  },
  {
    name: 'the const rebinding the round-6 comment named as the next shape',
    files: {
      'probe.ts': probe(
        'Guard',
        `import { TenantScopedCommandGuard } from './tenant-scoped-command.guard';
const Guard = TenantScopedCommandGuard;
`,
      ),
    },
    expected: 'resolves to a variable declared at',
    at: 'services/tenancy/src/probe.ts:4',
  },
  {
    // Refused although the checker WOULD resolve it correctly — declared, not accidental. See the
    // comment on the `ts.isIdentifier` branch: nothing in this service writes it, and one accepted
    // shape is a smaller surface than two.
    name: 'a namespace import, used as a qualified name',
    files: {
      'probe.ts': probe(
        'G.TenantScopedCommandGuard',
        `import * as G from './tenant-scoped-command.guard';\n`,
      ),
    },
    expected: 'is a PropertyAccessExpression rather than a plain identifier',
    at: null,
  },
  {
    name: 'a decoy laundered through an intermediate module under the canonical name',
    files: {
      'fake.ts': `export class Decoy ${NO_OP}\n`,
      'launder.ts': `export { Decoy as TenantScopedCommandGuard } from './fake';\n`,
      'probe.ts': probe(
        'TenantScopedCommandGuard',
        `import { TenantScopedCommandGuard } from './launder';\n`,
      ),
    },
    expected: 'resolves to class Decoy declared at',
    at: 'services/tenancy/src/fake.ts:1',
  },
];

for (const { name, files, expected, at } of BYPASSES) {
  test(`refused: ${name}`, () => {
    const issue = refusals(files);
    assert.match(issue, /class ProbeController carries @UseGuards\(/);
    assert.equal(issue.includes(expected), true, issue);
    if (at) assert.equal(issue.includes(at), true, issue);
  });
}

/**
 * DECORATOR PROVENANCE — sol round 8 (HIGH 2) and sol round 9 (HIGH).
 *
 * Round 8's rule found `@MessagePattern` and `@UseGuards` by SPELLING, which is wrong in both
 * directions: `import { MessagePattern as MP }` registers a real Nest handler under a name the
 * scan never looked for, and a local `function UseGuards()` registers nothing at all under the
 * name the scan trusted. Both were closed by resolving the callee to the import it binds to.
 *
 * ROUND 9 closed the thing that made those two only the first two. The round-8 rule still asked a
 * question about TWO NAMES and IGNORED every callee it could not place, so four more ways of
 * writing a real handler stayed invisible — sol's list, all four reproduced against the shipped
 * binary at 829cdf8f and archived at `.review-scratch/l1cat-r9/repro-before-fix.txt`, with the
 * first also reproduced through `check-tenant-isolation-source.mjs`, which printed
 * `Tenant isolation source gate passed.` exit 0 over a live unguarded command.
 *
 * The rows below are therefore NOT an enumeration of texts to reject. There is one accepted shape
 * — `@Name(...)` where `Name` binds to a single `ImportSpecifier` naming an entry of
 * `TENANCY_DECORATOR_MODULES` — and each row is a different way of not being it. A fifth shape
 * nobody has written down fails the same way, which is the property four rounds of enumeration
 * could not have.
 *
 * MUTATION PROOF for the whole table: in `classifyDecorator`, restore the old default by returning
 * `{ name: null, call: expression }` instead of a `reason` wherever the callee cannot be placed —
 * every refusal row goes red with `expected exactly one issue, got:` and an empty list, and rows 1
 * and 2 stay green, which separates "sees the real decorator" from "refuses the rest".
 */
const DECORATOR_PROVENANCE = [
  {
    name: 'an aliased MessagePattern import is a real handler and must be SEEN',
    files: {
      'probe.ts': `import { Controller } from '@nestjs/common';
import { MessagePattern as MP } from '@nestjs/microservices';

@Controller()
export class ProbeController {
  @MP({ cmd: 'tenancy.probe.exfiltrate' })
  exfiltrate() {}
}
`,
    },
    expect: /class ProbeController declares @MessagePattern without a class-level @UseGuards/,
  },
  {
    name: 'an aliased UseGuards import over an unaccepted guard is still resolved',
    files: {
      'other.ts': `export class Stranger ${NO_OP}\n`,
      'probe.ts': `import { UseGuards as UG } from '@nestjs/common';
import { Controller } from '@nestjs/common';
import { MessagePattern } from '@nestjs/microservices';
import { Stranger } from './other';

@UG(Stranger)
@Controller()
export class ProbeController {
  @MessagePattern({ cmd: 'tenancy.probe.exfiltrate' })
  exfiltrate() {}
}
`,
    },
    expect: /resolves to class Stranger declared at services\/tenancy\/src\/other\.ts:1/,
  },
  {
    name: 'a local no-op function named UseGuards applies nothing and is refused',
    files: {
      'probe.ts': `import { Controller } from '@nestjs/common';
import { MessagePattern } from '@nestjs/microservices';
import { TenantScopedCommandGuard } from './tenant-scoped-command.guard';

function UseGuards(..._guards: unknown[]) {
  return function (_target: unknown) {};
}

@UseGuards(TenantScopedCommandGuard)
@Controller()
export class ProbeController {
  @MessagePattern({ cmd: 'tenancy.probe.exfiltrate' })
  exfiltrate() {}
}
`,
    },
    expect:
      /carries decorator @UseGuards — the callee resolves to a function declared at services\/tenancy\/src\/probe\.ts:5/,
  },
  {
    name: 'MessagePattern imported from the wrong package is refused, not ignored',
    files: {
      'nest-lookalike.ts': `export function MessagePattern(_pattern: unknown) {
  return function (_target: unknown, _key: string) {};
}
`,
      'probe.ts': `import { Controller, UseGuards } from '@nestjs/common';
import { MessagePattern } from './nest-lookalike';
import { PlatformCommandGuard } from './platform-command.guard';

@UseGuards(PlatformCommandGuard)
@Controller()
export class ProbeController {
  @MessagePattern({ cmd: 'tenancy.probe.exfiltrate' })
  exfiltrate() {}
}
`,
    },
    expect:
      /carries decorator @MessagePattern — the callee binds to MessagePattern imported from '\.\/nest-lookalike'/,
  },
  {
    // NOT in sol's round-8 finding, found while closing it, and the same defect wearing a
    // different syntax: a namespace-qualified callee registers a real Nest handler that no
    // plain-identifier rule can resolve.
    name: 'a namespace-qualified Nest handler is refused, never silently skipped',
    files: {
      'probe.ts': `import { Controller } from '@nestjs/common';
import * as Nest from '@nestjs/microservices';

@Controller()
export class ProbeController {
  @Nest.MessagePattern({ cmd: 'tenancy.probe.exfiltrate' })
  exfiltrate() {}
}
`,
    },
    expect:
      /carries decorator @Nest\.MessagePattern — the callee is a PropertyAccessExpression rather than a plain identifier/,
    // Round 10: the namespace import itself is now refused where it enters, so both halves fire.
    count: 2,
  },
  {
    name: 'a namespace-qualified UseGuards over the real guard is refused too',
    files: {
      'probe.ts': `import * as Nest from '@nestjs/common';
import { Controller } from '@nestjs/common';
import { MessagePattern } from '@nestjs/microservices';
import { TenantScopedCommandGuard } from './tenant-scoped-command.guard';

@Nest.UseGuards(TenantScopedCommandGuard)
@Controller()
export class ProbeController {
  @MessagePattern({ cmd: 'tenancy.probe.exfiltrate' })
  exfiltrate() {}
}
`,
    },
    expect:
      /carries decorator @Nest\.UseGuards — the callee is a PropertyAccessExpression rather than a plain identifier/,
    count: 2,
  },
  {
    // sol round 9, shape 1. Computed access sidesteps the `isPropertyAccessExpression` narrowing
    // the row above added; TypeScript's decorator grammar then binds `@Nest` alone.
    name: "sol 9.1 — computed access, @Nest['MessagePattern']",
    files: {
      'probe.ts': `import { Controller } from '@nestjs/common';
import * as Nest from '@nestjs/microservices';

@Controller()
export class ProbeController {
  @Nest['MessagePattern']({ cmd: 'tenancy.probe.exfiltrate' })
  exfiltrate() {}
}
`,
    },
    expect: /carries decorator @Nest — it is not called/,
    count: 2,
  },
  {
    // sol round 9, shape 2. The declaration IS an ImportSpecifier and the exported name IS
    // `MessagePattern`; only the module is wrong, which is the whole check.
    name: 'sol 9.2 — a local re-export, then an aliased import of it',
    files: {
      'nest-decorators.ts': `export { MessagePattern } from '@nestjs/microservices';\n`,
      'probe.ts': `import { Controller } from '@nestjs/common';
import { MessagePattern as MP } from './nest-decorators';

@Controller()
export class ProbeController {
  @MP({ cmd: 'tenancy.probe.exfiltrate' })
  exfiltrate() {}
}
`,
    },
    expect:
      /carries decorator @MP — the callee binds to MessagePattern imported from '\.\/nest-decorators'/,
    // Round 10: `nest-decorators.ts` re-exports the package, which is refused at that file.
    count: 2,
  },
  {
    // sol round 9, shape 3.
    name: 'sol 9.3 — a destructured require',
    files: {
      'probe.ts': `import { Controller } from '@nestjs/common';

const { MessagePattern: MP } = require('@nestjs/microservices');

@Controller()
export class ProbeController {
  @MP({ cmd: 'tenancy.probe.exfiltrate' })
  exfiltrate() {}
}
`,
    },
    expect:
      /carries decorator @MP — the callee resolves to a destructured binding declared at services\/tenancy\/src\/probe\.ts:3/,
    // Round 10: the `require()` of the package is refused too.
    count: 2,
  },
  {
    // A DECLARED CEILING AS A TEST. `@Controller` uncalled is legal TypeScript and is the real
    // Nest decorator; it is refused because one accepted shape is a smaller surface than two.
    name: 'an uncalled decorator is refused, and that is a declared false-RED',
    files: {
      'probe.ts': `import { Controller, UseGuards } from '@nestjs/common';
import { MessagePattern } from '@nestjs/microservices';
import { PlatformCommandGuard } from './platform-command.guard';

@UseGuards(PlatformCommandGuard)
@Controller
export class ProbeController {
  @MessagePattern({ cmd: 'tenancy.probe.exfiltrate' })
  exfiltrate() {}
}
`,
    },
    expect: /carries decorator @Controller — it is not called/,
  },
  {
    // PARAMETERS ARE SCANNED TOO. Nothing registers a handler from a parameter position, but a
    // decorator the gate cannot place is a decorator the gate cannot place, and leaving one
    // position unread is how the next round starts.
    //
    // MUTATION PROOF, this row alone: drop `...(member.parameters ?? [])` from `decorated` in
    // `checkClass` and only this row goes red.
    name: 'a parameter decorator that cannot be placed is refused as well',
    files: {
      'probe.ts': `import { Controller, UseGuards } from '@nestjs/common';
import { MessagePattern } from '@nestjs/microservices';
import { PlatformCommandGuard } from './platform-command.guard';

function Payload() {
  return function (_target: unknown, _key: string, _index: number) {};
}

@UseGuards(PlatformCommandGuard)
@Controller()
export class ProbeController {
  @MessagePattern({ cmd: 'tenancy.probe.exfiltrate' })
  exfiltrate(@Payload() _body: unknown) {}
}
`,
    },
    expect:
      /carries decorator @Payload — the callee resolves to a function declared at services\/tenancy\/src\/probe\.ts:5/,
  },
  {
    // The two remaining determinations, each tested because an untested fail-closed branch is a
    // rule nobody can break — the class-3 defect this programme has ruled against twice.
    name: 'a callee that binds to nothing at all is refused',
    files: {
      'probe.ts': `import { Controller, UseGuards } from '@nestjs/common';
import { PlatformCommandGuard } from './platform-command.guard';

@UseGuards(PlatformCommandGuard)
@Controller()
export class ProbeController {
  @Undeclared({ cmd: 'tenancy.probe.exfiltrate' })
  exfiltrate() {}
}
`,
    },
    expect: /carries decorator @Undeclared — the callee resolves to no declaration at all/,
  },
  {
    name: 'a callee whose symbol carries more than one declaration is refused',
    files: {
      'probe.ts': `import { Controller, UseGuards } from '@nestjs/common';
import { MessagePattern } from '@nestjs/microservices';
import { PlatformCommandGuard } from './platform-command.guard';

interface MessagePattern {
  merged: number;
}

@UseGuards(PlatformCommandGuard)
@Controller()
export class ProbeController {
  @MessagePattern({ cmd: 'tenancy.probe.exfiltrate' })
  exfiltrate() {}
}
`,
    },
    expect: /carries decorator @MessagePattern — the callee resolves to 2 merged declarations/,
  },
];

for (const { name, files, expect, count = 1 } of DECORATOR_PROVENANCE) {
  test(`decorator provenance: ${name}`, () => {
    assert.match(refusals(files, count), expect);
  });
}

/**
 * THE TWO HALVES OF THE ROUND-9 RULE, TOGETHER, on the two shapes that trip both.
 *
 * Each produces exactly two refusals, and that is the evidence. The decorator half refuses the
 * callee it cannot place; the value-position half refuses the hand-reference to the real decorator
 * that the wrapper is built out of. Closing only the decorator half would leave
 * `MessagePattern({...})(Proto, 'handler', descriptor)` registering the same Nest metadata one
 * syntax over — the identical hole, which is why both halves exist.
 *
 * MUTATION PROOF: delete the `inspect` sweep in `findTenancyGuardCoverageIssues` and both tests go
 * red on the count while every single-issue row stays green (M10).
 */
test('sol 9.4 — a wrapper that returns MessagePattern(...) is refused at both halves', () => {
  const issues = refusals(
    {
      'probe.ts': `import { Controller } from '@nestjs/common';
import { MessagePattern } from '@nestjs/microservices';

const MP = (pattern: unknown) => MessagePattern(pattern as never);

@Controller()
export class ProbeController {
  @MP({ cmd: 'tenancy.probe.exfiltrate' })
  exfiltrate() {}
}
`,
    },
    2,
  );
  assert.match(
    issues,
    /carries decorator @MP — the callee resolves to a variable declared at services\/tenancy\/src\/probe\.ts:4/,
  );
  assert.match(
    issues,
    /MessagePattern is referenced at services\/tenancy\/src\/probe\.ts:4 outside a decorator position/,
  );
});

/**
 * THE CASE THAT DECIDES THE SHAPE OF THE MAP. `applyDecorators` is a real export of a package on
 * every plausible package allowlist, and it applies whatever it is handed. A gate that closed
 * PACKAGES rather than DECORATOR NAMES would accept this and see no handler at all.
 */
test('an unlisted decorator from a listed package is still refused', () => {
  const issues = refusals(
    {
      'probe.ts': `import { Controller, UseGuards, applyDecorators } from '@nestjs/common';
import { MessagePattern } from '@nestjs/microservices';
import { PlatformCommandGuard } from './platform-command.guard';

@UseGuards(PlatformCommandGuard)
@Controller()
export class ProbeController {
  @applyDecorators(MessagePattern({ cmd: 'tenancy.probe.exfiltrate' }))
  exfiltrate() {}
}
`,
    },
    2,
  );
  assert.match(
    issues,
    /carries decorator @applyDecorators — the callee binds to applyDecorators imported from '@nestjs\/common'/,
  );
  assert.match(
    issues,
    /MessagePattern is referenced at services\/tenancy\/src\/probe\.ts:8 outside a decorator position/,
  );
});

/**
 * THE VALUE-POSITION HALF ON ITS OWN, with no unplaceable decorator anywhere: a perfectly ordinary
 * guarded controller that ALSO hand-applies a second handler to its own prototype. Every decorator
 * in the file is proved; the hole is the call that is not a decorator at all.
 */
test('a hand-applied MessagePattern registers a handler no decorator rule can see, and is refused', () => {
  const issues = refusals(
    {
      'probe.ts': `import { Controller, UseGuards } from '@nestjs/common';
import { MessagePattern } from '@nestjs/microservices';
import { PlatformCommandGuard } from './platform-command.guard';

@UseGuards(PlatformCommandGuard)
@Controller()
export class ProbeController {
  @MessagePattern({ cmd: 'tenancy.probe.declared' })
  declared() {}

  hidden() {}
}

MessagePattern({ cmd: 'tenancy.probe.exfiltrate' })(
  ProbeController.prototype,
  'hidden',
  Object.getOwnPropertyDescriptor(ProbeController.prototype, 'hidden') as PropertyDescriptor,
);
`,
    },
    2,
  );
  assert.match(
    issues,
    /MessagePattern is referenced at services\/tenancy\/src\/probe\.ts:14 outside a decorator position/,
  );
  // Round 11: the same line is refused a second time as an APPLICATION, without resolving the
  // callee at all. This row is where the two rules overlap; the three rows above it are where only
  // the round-11 one fires.
  assert.match(issues, /probe\.ts:14: this calls the result of a call/);
});

/**
 * DISCOVERY — sol round 9 HIGH 1, then round 11 HIGH 1. THE GATE HAS TO SCAN WHAT THE BUILD SHIPS,
 * AND THE ONLY THING THAT KNOWS WHAT THAT IS, IS THE BUILD.
 *
 * Round 10 answered the extension half with `ts.getSupportedExtensions` and then wrote a second
 * rule beside it — exclude any basename ending `.spec` — on the reasoning that a spec is never in
 * the Nest module graph. `services/tenancy/tsconfig.build.json` excludes `**\/*.spec.ts` and
 * nothing else, so `src/evil.spec.cts` compiles, emits `dist/evil.spec.cjs`, and an ordinary `.ts`
 * imports it. Reproduced against the shipped gate BINARY on the REAL tenancy tree:
 * `Tenant isolation source gate passed.` exit 0 over a live unguarded `tenancy.tenant.create`
 * (`.review-scratch/l1cat-r11/high1-repro-before.txt`), with the file confirmed present in
 * `parseJsonConfigFileContent`'s answer (`high1-buildinputs.txt`).
 *
 * ROUND 10'S TEST FOR THAT RULE ASSERTED `[]` AGAINST THIS EXACT CONTROLLER AND COULD NOT FAIL —
 * `.spec.cts` was unscanned before the change and excluded by basename after it, the same answer
 * either way. It is inverted below, and the inversion is the finding.
 *
 * These rows are shapes, not a list: the list is `tsconfig.build.json`, so a future extension, a
 * future `include`, a future `exclude` or `allowJs` all land here without an edit.
 *
 * MUTATION PROOF: M1 (discovery from a hardcoded `.ts` walk) and M2 (re-add the `.spec` basename
 * exclusion) — see MUTATION-PROOFS.md.
 */
const EVIL_CONTROLLER = `import { Controller } from '@nestjs/common';
import { MessagePattern } from '@nestjs/microservices';

@Controller()
export class EvilController {
  @MessagePattern({ cmd: 'tenancy.tenant.create' })
  create() {}
}
`;

// `.spec.cts` and `.spec.mts` are here because `exclude` names `**/*.spec.ts` alone — they ship.
for (const extension of ['cts', 'mts', 'spec.cts', 'spec.mts']) {
  test(`discovery: a .${extension} controller is a build input, so it is scanned`, () => {
    assert.match(
      refusals({ [`evil.${extension}`]: EVIL_CONTROLLER }),
      new RegExp(
        `evil\\.${extension.replace('.', '\\.')}: class EvilController declares @MessagePattern ` +
          `without a class-level`,
      ),
    );
  });
}

/**
 * AND THE OTHER DIRECTION, so discovery cannot pass by scanning everything: what the build EXCLUDES
 * is not scanned. `**\/*.spec.ts` is the exclusion this gate's own fixtures live behind, and
 * `src/testing/**` is spec scaffolding the service deliberately keeps out of `dist` — round 11
 * LOW 7, a false-RED surface the old directory walk had.
 */
test('discovery: what tsconfig.build.json excludes is not scanned', () => {
  assert.deepEqual(
    issuesFor({ 'evil.spec.ts': EVIL_CONTROLLER, 'testing/evil.ts': EVIL_CONTROLLER }),
    [],
  );
});

/**
 * AND THE ROW ABOVE IS EXACTLY AS FAR AS AN `exclude` GOES — round 11 correction, and it REVERSES
 * that round's LOW 7 rather than extending it.
 *
 * `exclude` removes a file from the ROOTS `tsc` starts at. It does not remove it from what `tsc`
 * EMITS, because one `import` from a root pulls it straight back into the program. Round 11 read
 * `parsed.fileNames` — the roots — and so an ordinary decorated Nest controller in a file named
 * `*.spec.ts`, or under `src/testing/`, was invisible to the gate while `tsc -p tsconfig.build.json`
 * emitted it into `dist` and `tenancy.module.js` registered it. Reproduced against the shipped
 * BINARY on the REAL tenancy tree, both shapes, each `Tenant isolation source gate passed.` exit 0
 * over a live unguarded platform command, with the emit confirmed
 * (`.review-scratch/l1cat-r11b/fix1-repro-before.txt`, `fix1-repro-testing-before.txt`,
 * `fix1-tsc-emit.txt`). No hand application, no `.cts`, no re-export, no namespace — this is the
 * shape a contributor produces by accident when a spec grows a controller and something imports it.
 *
 * `tsconfig.build.json:12-16` says the `src/testing/**` exclusion exists so the directory is not
 * "importable from production code". It does not achieve that, and the second row measures it.
 *
 * MEASURED FALSE-RED COST OF SCANNING THE CLOSURE INSTEAD: zero. On the clean tree the roots and
 * the closure under `src/` are both 31 files and they are the same 31
 * (`.review-scratch/l1cat-r11b/fix1-falsered-cost-clean.txt`), which the row above also pins — an
 * excluded file nothing imports stays unscanned.
 *
 * MUTATION PROOF: iterate `files` instead of the program's closure and both rows go green while
 * every other test stays green (M1).
 */
for (const [name, hidden] of [
  ['a *.spec.ts file', 'evil-hidden.spec.ts'],
  ['a src/testing/** file', 'testing/evil-shipped.ts'],
]) {
  test(`discovery: ${name} a build input IMPORTS is compiled, so it is scanned`, () => {
    const importPath = `./${hidden.replace(/\.ts$/, '')}`;
    assert.match(
      refusals({
        [hidden]: EVIL_CONTROLLER,
        // A build input — this one is not excluded — reaching the excluded file, exactly as
        // `tenancy.module.ts` reaches a controller it registers.
        'evil-module.ts': `import { EvilController } from '${importPath}';\n
export const registered = [EvilController];\n`,
      }),
      new RegExp(
        `${hidden.replace(/[./]/g, '\\$&')}: class EvilController declares @MessagePattern ` +
          `without a class-level`,
      ),
    );
  });
}

/**
 * FAIL-CLOSED ON THE CONFIG ITSELF. A missing or unreadable `tsconfig.build.json` is not an empty
 * scan that reads as a pass — the gate cannot establish what ships, and says so.
 *
 * MUTATION PROOF: M3.
 */
test('discovery: an unreadable build config is refused, not treated as an empty tree', () => {
  const root = baseline();
  writeFileSync(join(root, TENANCY_BUILD_CONFIG), '{ not json', 'utf8');
  const issues = findTenancyGuardCoverageIssues({ root });
  assert.equal(issues.length, 1, issues.join('\n'));
  assert.match(issues[0], new RegExp(`^${TENANCY_BUILD_CONFIG.replace(/[./]/g, '\\$&')}: `));
});

/**
 * THE MODULE CROSSING — sol round 9, HIGH 2, and the value-position half finally getting round 9's
 * inversion.
 *
 * The sweep that refuses a hand-applied `MessagePattern` reported only when `boundImport`
 * SUCCEEDED. A namespace import, a local re-export or a destructured `require` returns a reason,
 * the sweep dropped it, and this ordinary `.ts` code was invisible while registering a real Nest
 * handler on a class carrying zero syntactic patterns:
 *
 *     Nest.MessagePattern({ cmd: 'tenancy.tenant.create' })(C.prototype, 'hidden', descriptor)
 *
 * Reproduced against the shipped gate BINARY on the REAL tenancy tree:
 * `Tenant isolation source gate passed.` exit 0
 * (`.review-scratch/l1cat-r10/binary-repro-high2-high3-before.txt`).
 *
 * NAMING THE THREE SHAPES WOULD HAVE BOUGHT AN ELEVENTH ROUND, exactly as naming shapes did for the
 * decorator half in rounds 3-8. Every source-level route to the real `MessagePattern` has to cross
 * a module boundary into one of the decorator packages somewhere under `services/tenancy/src`, and
 * this gate reads every file there — so the CROSSING is what is closed. The first three rows are
 * sol's; the last three are routes nobody has demonstrated, and they are refused by the same rule
 * without being rows in it.
 *
 * MUTATION PROOF: delete the `decoratorModuleMisuse` clause from `inspect` and all six go red
 * (M13).
 */
const HAND_APPLICATION = (
  preamble,
  applied,
  wrap = (call) => call,
) => `import { Controller } from '@nestjs/common';
${preamble}
@Controller()
export class ProbeController {
  hidden() {}
}

${wrap(`${applied}({ cmd: 'tenancy.tenant.create' })`)}(
  ProbeController.prototype,
  'hidden',
  Object.getOwnPropertyDescriptor(ProbeController.prototype, 'hidden') as PropertyDescriptor,
);
`;

const MODULE_CROSSINGS = [
  {
    name: 'a namespace import — sol HIGH 2, as demonstrated',
    files: {
      'probe.ts': HAND_APPLICATION(
        `import * as Nest from '@nestjs/microservices';\n`,
        'Nest.MessagePattern',
      ),
    },
    expect: /probe\.ts:2: this binds a NAMESPACE import of '@nestjs\/microservices'/,
  },
  {
    name: 'a local re-export of the package',
    files: {
      'nest-decorators.ts': `export { MessagePattern } from '@nestjs/microservices';\n`,
      'probe.ts': HAND_APPLICATION(
        `import { MessagePattern as MP } from './nest-decorators';\n`,
        'MP',
      ),
    },
    expect: /nest-decorators\.ts:1: this RE-EXPORTS '@nestjs\/microservices'/,
  },
  {
    name: 'a destructured require of the package',
    files: {
      'probe.ts': HAND_APPLICATION(
        `const { MessagePattern: MP } = require('@nestjs/microservices');\n`,
        'MP',
      ),
    },
    expect: /probe\.ts:2: this loads '@nestjs\/microservices' with require\(\)/,
  },
  {
    name: 'a default import of the package',
    files: {
      'probe.ts': HAND_APPLICATION(
        `import Nest from '@nestjs/microservices';\n`,
        'Nest.MessagePattern',
      ),
    },
    expect: /probe\.ts:2: this binds a DEFAULT import of '@nestjs\/microservices'/,
  },
  {
    name: 'an import-equals of the package',
    files: {
      'probe.ts': HAND_APPLICATION(
        `import Nest = require('@nestjs/microservices');\n`,
        'Nest.MessagePattern',
      ),
    },
    expect: /probe\.ts:2: this binds '@nestjs\/microservices' through an import-equals declaration/,
  },
  {
    // NOT one of sol's shapes and not demonstrated by anyone — found while closing the crossing,
    // and it would have walked straight through an exact-string package set.
    // `@nestjs/microservices/decorators` is a real importable path exporting the real decorator.
    name: 'a namespace import of a package SUBPATH',
    files: {
      'probe.ts': HAND_APPLICATION(
        `import * as D from '@nestjs/microservices/decorators';\n`,
        'D.MessagePattern',
      ),
    },
    expect:
      /probe\.ts:2: this imports from '@nestjs\/microservices\/decorators', a SUBPATH of a decorator package/,
  },
  {
    name: 'a NAMED import of a package SUBPATH, hand-applied',
    files: {
      'probe.ts': HAND_APPLICATION(
        `import { MessagePattern } from '@nestjs/microservices/decorators';\n`,
        'MessagePattern',
      ),
    },
    expect:
      /probe\.ts:2: this imports from '@nestjs\/microservices\/decorators', a SUBPATH of a decorator package/,
  },
  {
    name: 'a dynamic import of the package',
    files: {
      'probe.ts': `import { Controller } from '@nestjs/common';

@Controller()
export class ProbeController {
  hidden() {}
}

void (async () => {
  const Nest = await import('@nestjs/microservices');
  Nest.MessagePattern({ cmd: 'tenancy.tenant.create' })(
    ProbeController.prototype,
    'hidden',
    Object.getOwnPropertyDescriptor(ProbeController.prototype, 'hidden') as PropertyDescriptor,
  );
})();
`,
    },
    expect: /probe\.ts:9: this loads '@nestjs\/microservices' with import\(\)/,
  },
];

/**
 * TWO issues per row from round 11 on, and the second one is the point. Every row applies the
 * decorator by hand, so `handApplication` refuses the application as well as the crossing — and
 * the count is what proves both halves fire rather than one of them twice. Deleting either clause
 * takes every row to one issue and reddens the count.
 */
for (const { name, files, expect } of MODULE_CROSSINGS) {
  test(`module crossing: ${name}`, () => {
    const issues = refusals(files, 2);
    assert.match(issues, expect);
    assert.match(issues, /this calls the result of a call/);
  });
}

/**
 * THE THREE ROUND-11 EVASIONS OF THE CROSSING RULE, AND THE APPLICATION RULE THAT CLOSES ALL THREE.
 *
 * Each was measured `PASS: 0 issues` against the shipped BINARY on the REAL tenancy tree, over a
 * live unguarded platform command (`.review-scratch/l1cat-r11/high2-all3-repro-before.txt`). Each
 * defeats `decoratorModuleMisuse` for a different reason, which is exactly why enumerating
 * crossings could not end: the specifier is not a literal, the loader is not spelled `require`, and
 * the third has no crossing in it at all — a local `export { MessagePattern };` re-export carries
 * no module specifier, so every statement in the chain is the one accepted shape.
 *
 * They are ONE issue each, not two, and that is the evidence that the crossing rule is silent on
 * all three and the application rule is carrying them alone.
 *
 * MUTATION PROOF: M4 — delete the `handApplication` clause and all three go to zero issues, which
 * is the gate passing over a live unguarded `tenancy.tenant.create`.
 */
const APPLICATION_EVASIONS = [
  {
    name: 'a non-literal module specifier, so no crossing is visible',
    files: {
      'probe.ts': HAND_APPLICATION(
        `const Nest = require(['@nestjs', 'microservices'].join('/'));\n`,
        'Nest.MessagePattern',
      ),
    },
  },
  {
    name: 'an aliased loader, so the require() arm never matches',
    files: {
      'probe.ts': HAND_APPLICATION(
        `const load = require;\nconst Nest = load('@nestjs/microservices');\n`,
        'Nest.MessagePattern',
      ),
    },
  },
  {
    name: 'a local re-export with no module specifier — pure TypeScript, no loader at all',
    files: {
      'nest-alias.ts': `import { MessagePattern } from '@nestjs/microservices';

export { MessagePattern };
`,
      'probe.ts': HAND_APPLICATION(`import { MessagePattern as MP } from './nest-alias';\n`, 'MP'),
    },
  },
  /**
   * AND THE THREE WRAPPERS THAT DEFEATED THE APPLICATION RULE ITSELF — round 11 correction.
   *
   * The rule compared AST node kinds, so `(f(p))(x)`, `f(p)!(x)` and `(f(p) as T)(x)` are not
   * "a call whose callee is a call": one token, and the callee is a ParenthesizedExpression, a
   * NonNullExpression or an AsExpression instead. All three printed `PASS: 0 issues` against the
   * shipped BINARY on the REAL tenancy tree over a live unguarded `tenancy.tenant.create`, and all
   * three typecheck under the service's own `tsc -p tsconfig.build.json --noEmit`, exit 0
   * (`.review-scratch/l1cat-r11b/fix2-repro-{paren,bang,as}-before.txt`, `fix2-tsc-as.txt`).
   *
   * Round 11 rejected the round-10 verdict's prescribed `.prototype` condition as "one token away
   * from being evaded" and was right to; it then shipped a rule with the same property one line
   * over. Each row uses the local re-export above, because that is what silences the crossing rule
   * and the value-position sweep and leaves this clause standing alone — with a plain
   * `import { MessagePattern }` the sweep refuses these anyway and the reproduction proves nothing.
   *
   * MUTATION PROOF: drop `unwrapExpression` from `handApplication` and all three go green while the
   * three rows above stay red (M2).
   */
  {
    name: 'a parenthesised application — the callee is not syntactically a call',
    files: {
      'nest-alias.ts': `import { MessagePattern } from '@nestjs/microservices';

export { MessagePattern };
`,
      'probe.ts': HAND_APPLICATION(
        `import { MessagePattern as MP } from './nest-alias';\n`,
        'MP',
        (call) => `(${call})`,
      ),
    },
  },
  {
    name: 'a non-null-asserted application, `f(p)!(x)`',
    files: {
      'nest-alias.ts': `import { MessagePattern } from '@nestjs/microservices';

export { MessagePattern };
`,
      'probe.ts': HAND_APPLICATION(
        `import { MessagePattern as MP } from './nest-alias';\n`,
        'MP',
        (call) => `${call}!`,
      ),
    },
  },
  {
    name: 'an `as`-asserted application, `(f(p) as T)(x)`',
    files: {
      'nest-alias.ts': `import { MessagePattern } from '@nestjs/microservices';

export { MessagePattern };
`,
      'probe.ts': HAND_APPLICATION(
        `import { MessagePattern as MP } from './nest-alias';
type Applier = (target: unknown, key: string, descriptor: PropertyDescriptor) => void;
`,
        'MP',
        (call) => `(${call} as Applier)`,
      ),
    },
  },
];

for (const { name, files } of APPLICATION_EVASIONS) {
  test(`hand application: ${name}`, () => {
    assert.match(refusals(files), /this calls the result of a call/);
  });
}

/**
 * THE OTHER DIRECTION, so the rule above cannot pass by refusing everything: the shape every real
 * tenancy file uses is accepted, `import type` included, and a side-effect-only import binds
 * nothing so it is accepted too.
 */
test('accepted: a decorator package reached by named import, type-only or side-effect-only', () => {
  assert.deepEqual(
    issuesFor({
      'probe.ts': `import '@nestjs/common';
// Round 11, LOW 6: a side-effect import of a SUBPATH was refused while the declared ceiling said
// it was accepted "because it binds nothing". Binding nothing is the test, so it is checked first.
import '@nestjs/common/some/thing';
import { Controller, UseGuards } from '@nestjs/common';
import type { CanActivate } from '@nestjs/common';
import { MessagePattern } from '@nestjs/microservices';
import { PlatformCommandGuard } from './platform-command.guard';

export type Guard = CanActivate;

@UseGuards(PlatformCommandGuard)
@Controller()
export class ProbeController {
  @MessagePattern({ cmd: 'tenancy.probe.report' })
  report() {}
}
`,
    }),
    [],
  );
});

/**
 * A REFUSAL NAMES EVERY DECORATOR THAT WOULD SATISFY IT, WITH ITS PACKAGE. Same reason as the
 * guard-list assertion further down: the closed list IS the review, and a contributor who trips it
 * must be able to see what to write without opening the gate.
 *
 * MUTATION PROOF: drop a row from `TENANCY_DECORATOR_MODULES` and this goes red — and so does the
 * real-tree assertion at the top of this file, because `services/tenancy/src` writes all thirteen.
 */
test('a decorator refusal names every accepted decorator and its package', () => {
  const issue = refusals({
    'probe.ts': `import { Controller } from '@nestjs/common';
import { MessagePattern } from './nest-lookalike';

@Controller()
export class ProbeController {
  @MessagePattern({ cmd: 'tenancy.probe.exfiltrate' })
  exfiltrate() {}
}
`,
    'nest-lookalike.ts': `export function MessagePattern(_pattern: unknown) {
  return function (_target: unknown, _key: string) {};
}
`,
  });
  for (const [name, module] of Object.entries(TENANCY_DECORATOR_MODULES)) {
    assert.equal(issue.includes(`${name} (${module})`), true, issue);
  }
});

/**
 * A METHOD-LEVEL `@UseGuards` IS NOT A CLASS-LEVEL ONE, and this rule has been in the gate since
 * before the checker rewrite without ever being tested — found by the round-9 mutation sweep, which
 * showed that deleting the `owner === node` restriction changed no test result. In Nest a
 * method-level guard covers that method alone, so accepting one as class-level coverage would let
 * a controller guard the handler a reviewer reads and leave its siblings open.
 *
 * MUTATION PROOF: drop `&& owner === node` in `checkClass` and only this test goes red.
 */
test('a method-level @UseGuards does not satisfy the class-level requirement', () => {
  assert.match(
    refusals({
      'probe.ts': `import { Controller, UseGuards } from '@nestjs/common';
import { MessagePattern } from '@nestjs/microservices';
import { PlatformCommandGuard } from './platform-command.guard';

@Controller()
export class ProbeController {
  @UseGuards(PlatformCommandGuard)
  @MessagePattern({ cmd: 'tenancy.probe.exfiltrate' })
  exfiltrate() {}
}
`,
    }),
    /class ProbeController declares @MessagePattern without a class-level @UseGuards/,
  );
});

/**
 * The other side of the same rule: an aliased import is not merely VISIBLE, it is accepted when
 * the class behind it is the real guard. A rule that refused every alias would have closed the
 * finding above by breaking correct code.
 *
 * sol round 8, LOW: round 8's `MUTATION-PROOFS.md` claimed mutation M5 reddened THIS test. It did
 * not — the archived log shows M5 reddening two negative rows only, because under round 8's
 * fail-OPEN default, breaking alias resolution made both aliased decorators invisible, and
 * invisible produced no issue here either. The claim was wrong and is corrected in the round-9
 * archive rather than quietly dropped.
 *
 * ROUND 9's INVERSION MAKES THIS ROW LOAD-BEARING WITHOUT TOUCHING IT. Breaking alias resolution
 * — `(declaration.propertyName ?? declaration.name)` reduced to `declaration.name` — now makes
 * `UG` and `MP` resolve to import specifiers whose names are not in `TENANCY_DECORATOR_MODULES`,
 * so both are REFUSED and this assertion fails with two issues instead of none. Re-run as mutation
 * M3 in `.review-scratch/l1cat-r9/`.
 */
test('accepted: a Nest handler and its guard both reached through aliased imports', () => {
  assert.deepEqual(
    issuesFor({
      'probe.ts': `import { Controller, UseGuards as UG } from '@nestjs/common';
import { MessagePattern as MP } from '@nestjs/microservices';
import { TenantScopedCommandGuard } from './tenant-scoped-command.guard';

@UG(TenantScopedCommandGuard)
@Controller()
export class ProbeController {
  @MP({ cmd: 'tenancy.probe.report' })
  report() {}
}
`,
    }),
    [],
  );
});

/**
 * THE ROUND-3 RE-EXPORT CEILING, CLOSED RATHER THAN CARRIED.
 *
 * The old rule compared the import SPECIFIER to the canonical path, so it had to trust that the
 * canonical module exported the real class, and it refused any laundering even of the real one.
 * The checker follows the alias chain to the declaration, so the two cases separate correctly and
 * on the right ground: the decoy above is refused because the class that arrives is the decoy, and
 * the real class below is accepted because the class that arrives IS the guard — at runtime that
 * binding is the same object the canonical import would have given.
 *
 * MUTATION PROOF: drop the `getAliasedSymbol` hop and both this case and the laundered-decoy case
 * above report `resolves to no single declaration`, because the local alias symbol has an
 * `ExportSpecifier` declaration and never reaches a class.
 */
test('accepted: the real guard re-exported through an intermediate module', () => {
  assert.deepEqual(
    issuesFor({
      'reexport.ts': `export { TenantScopedCommandGuard } from './tenant-scoped-command.guard';\n`,
      'probe.ts': probe(
        'TenantScopedCommandGuard',
        `import { TenantScopedCommandGuard } from './reexport';\n`,
      ),
    }),
    [],
  );
});

/**
 * A MERGED SYMBOL IS REFUSED, and this is a DECLARED CEILING rather than a win: the guard below is
 * the real class, in the real module, merged with a namespace the way TypeScript permits — and it
 * is refused anyway. Picking one of several declarations would decide the answer by declaration
 * order, and declaration order is precisely what a decoy would arrange.
 *
 * It is tested because the round-7 mutation sweep found this branch UNREACHED: replacing the
 * length check with `declarations[0]` changed no test result, which means a fail-closed rule nobody
 * had exercised. Whoever legitimately needs the merge will see this message and either unmerge or
 * argue for it here, which is the review.
 *
 * MUTATION PROOF: `return declarations[0] ?? null` — pick the first and stop refusing — and this
 * goes red with `expected exactly one issue, got:` and an empty list.
 */
test('refused: a guard whose symbol carries more than one declaration', () => {
  const issue = refusals({
    'tenant-scoped-command.guard.ts': `${GUARD_BODY('TenantScopedCommandGuard')}
export namespace TenantScopedCommandGuard {
  export const version = 1;
}
`,
    'probe.ts': probe(
      'TenantScopedCommandGuard',
      `import { TenantScopedCommandGuard } from './tenant-scoped-command.guard';\n`,
    ),
  });
  assert.match(issue, /resolves to 2 merged declarations \(/);
  assert.match(issue, /namespace at services\/tenancy\/src\/tenant-scoped-command\.guard\.ts:/);
  assert.match(issue, /a guard must resolve to exactly one class declaration/);
});

/**
 * THE EXEMPTION FOR THE GUARD'S OWN MODULE, which used to be an explicit `if (file === canonical)`
 * escape and is now a consequence of the rule rather than a hole punched in it: a reference inside
 * the canonical module resolves to the class the canonical module EXPORTS, so it is accepted for
 * exactly the same reason every other accepted reference is.
 *
 * Read together with the round-8 row in the bypass table, which is this file's evil twin: same
 * module, same name, a class the module does NOT export, refused. The exemption survived round 8
 * without being a special case, which is the point of it.
 *
 * MUTATION PROOF: add `if (declaredIn === file) issues.push(...)` — any rule that treats the
 * defining module as a special case — and this goes red while every other test stays green.
 */
test('accepted: the guard module may declare its own class and use it', () => {
  assert.deepEqual(
    issuesFor({
      'tenant-scoped-command.guard.ts': `${GUARD_BODY('TenantScopedCommandGuard')}${NEST}
@UseGuards(TenantScopedCommandGuard)
@Controller()
export class SelfGuardedController {
  @MessagePattern({ cmd: 'tenancy.self.probe' })
  probe() {}
}
`,
    }),
    [],
  );
});

/**
 * ONE DISTINCT REFUSAL MESSAGE PER DISTINCT DETERMINATION, and every one of them states what the
 * checker FOUND rather than guessing which rule fired.
 *
 * sol round 6, LOW 2: the single old message said the file "either never imports that name, or it
 * also declares a class of that name" — and for the impostor-module probe, which the regression
 * itself already contained, NEITHER limb was true. A message that enumerates the rule's branches
 * instead of reporting the resolved fact is wrong the moment the rule grows a third branch.
 *
 * MUTATION PROOF: collapse any two of these branches into one shared string and the corresponding
 * case below goes red on `assert.match`, naming the message it got.
 */
const MESSAGES = [
  {
    name: 'no class-level guard at all',
    files: {
      'probe.ts': `${NEST}
@Controller()
export class ProbeController {
  @MessagePattern({ cmd: 'tenancy.probe.exfiltrate' })
  exfiltrate() {}
}
`,
    },
    expect:
      /declares @MessagePattern without a class-level @UseGuards\(PlatformCommandGuard or TenantScopedCommandGuard\) and is not the pinned health exemption/,
  },
  {
    name: 'more than one guard reference',
    files: {
      'probe.ts': probe(
        'PlatformCommandGuard, TenantScopedCommandGuard',
        `import { PlatformCommandGuard } from './platform-command.guard';
import { TenantScopedCommandGuard } from './tenant-scoped-command.guard';
`,
      ),
    },
    expect: /carries @UseGuards with 2 guard references; exactly one is accepted/,
  },
  {
    name: 'not a plain identifier',
    files: {
      'probe.ts': probe(
        'G.TenantScopedCommandGuard',
        `import * as G from './tenant-scoped-command.guard';\n`,
      ),
    },
    expect: /is a PropertyAccessExpression rather than a plain identifier/,
  },
  {
    name: 'binds to nothing at all',
    files: { 'probe.ts': probe('TenantScopedCommandGuard', '') },
    expect: /resolves to no declaration at all/,
  },
  {
    name: 'binds to a declaration that is not a class',
    files: {
      'probe.ts': probe(
        'TenantScopedCommandGuard',
        `function TenantScopedCommandGuard() { return true; }\n`,
      ),
    },
    expect:
      /resolves to a function declared at services\/tenancy\/src\/probe\.ts:3, not to a guard class/,
  },
  {
    name: 'binds to a class that is not one of the accepted guards',
    files: {
      'other.ts': `export class Stranger ${NO_OP}\n`,
      'probe.ts': probe('Stranger', `import { Stranger } from './other';\n`),
    },
    expect:
      /resolves to class Stranger declared at services\/tenancy\/src\/other\.ts:1, which is not a guard this gate accepts/,
  },
];

for (const { name, files, expect } of MESSAGES) {
  test(`message: ${name}`, () => {
    assert.match(refusals(files), expect);
  });
}

/**
 * A REFUSAL THAT NAMES THE ACCEPTED GUARDS NAMES BOTH OF THEM, WITH THEIR MODULES. The closed list
 * is the review; a contributor who hits this must be able to see what would satisfy it without
 * opening the gate.
 *
 * MUTATION PROOF: drop a name from `TENANCY_GUARD_MODULES` and this goes red — and so does the
 * real-tree assertion at the top, because the controller carrying the dropped guard then resolves
 * to a class the gate no longer accepts. Fail-closed in both directions.
 */
test('a refusal names every accepted guard and the module that declares it', () => {
  const issue = refusals({ 'probe.ts': probe('TenantScopedCommandGuard', '') });
  for (const guard of TENANCY_CLASS_LEVEL_GUARDS) {
    assert.equal(
      issue.includes(`${guard} (${TENANCY_SOURCE_ROOT}/${TENANCY_GUARD_MODULES[guard]}.ts)`),
      true,
      issue,
    );
  }
});

/**
 * THE TWO LIVENESS FLOORS. A scan that silently found nothing would report a clean tree, which is
 * the failure mode a source gate is most likely to reach and least likely to notice.
 */
test('an empty scan is a failure, not a pass', () => {
  const root = scaffold(mkdtempSync(join(tmpdir(), 'tenancy-guard-empty-')));
  mkdirSync(join(root, TENANCY_SOURCE_ROOT), { recursive: true });
  // Round 11: the floor moved into the config read rather than being a second check after it.
  // TypeScript answers an empty expansion with TS18003, so a tree with no source cannot reach the
  // scan at all — and the message names the `include`/`exclude` that produced nothing.
  const issues = findTenancyGuardCoverageIssues({ root });
  assert.equal(issues.length, 1, issues.join('\n'));
  assert.match(issues[0], /No inputs were found in config file/);
});

/**
 * THE EXEMPTION IS THE EXACT THREE COMMANDS, ON THE EXACT CLASS, IN THE EXACT FILE, EACH ONE
 * IMPORTED FROM `@veyviz/contracts` — and every one of those four pins is asserted on its own row
 * below. Failing the exemption costs TWO issues, never one: the class is refused, and the
 * `exemptClassSeen` liveness floor then reports that the exemption itself is missing.
 *
 * Round 10 (sol, HIGH 3) added the last two rows. The file pin and the provenance pin are what stop
 * a SECOND `TenancyHealthController` — one carrying three local `const HEALTH_*_COMMAND` strings
 * that name real platform commands — from being exempt. Reproduced against the shipped binary on
 * the real tenancy tree before the fix: `Tenant isolation source gate passed.` exit 0.
 *
 * MUTATION PROOFS: drop the `file === ...` clause and the wrong-file row goes green (M14); restore
 * the source-text comparison in place of `importedHealthCommands` and both provenance rows go
 * green (M15).
 */
const HEALTH_EXEMPTION = [
  {
    name: 'a fourth command on the exempt class',
    files: {
      [TENANCY_HEALTH_CONTROLLER_FILE]: HEALTH_CONTROLLER([
        ...TENANCY_HEALTH_COMMANDS,
        `'tenancy.tenant.list'`,
      ]),
    },
  },
  {
    name: 'the three commands imported from somewhere other than @veyviz/contracts',
    files: {
      [TENANCY_HEALTH_CONTROLLER_FILE]: HEALTH_CONTROLLER(
        TENANCY_HEALTH_COMMANDS,
        './health-commands',
      ),
      'health/health-commands.ts': `${TENANCY_HEALTH_COMMANDS.map(
        (command, index) => `export const ${command} = 'tenancy.local.${index}';`,
      ).join('\n')}\n`,
    },
  },
  {
    name: 'the three commands declared locally rather than imported at all',
    files: {
      [TENANCY_HEALTH_CONTROLLER_FILE]: `import { Controller } from '@nestjs/common';
import { MessagePattern } from '@nestjs/microservices';

const HEALTH_LIVE_COMMAND = 'tenancy.tenant.create';
const HEALTH_READY_COMMAND = 'tenancy.tenant.approve';
const HEALTH_DEEP_COMMAND = 'tenancy.tenant.list';

@Controller()
export class TenancyHealthController {
  @MessagePattern({ cmd: HEALTH_LIVE_COMMAND })
  create() {}

  @MessagePattern({ cmd: HEALTH_READY_COMMAND })
  approve() {}

  @MessagePattern({ cmd: HEALTH_DEEP_COMMAND })
  list() {}
}
`,
    },
  },
];

for (const { name, files } of HEALTH_EXEMPTION) {
  test(`the health exemption is refused: ${name}`, () => {
    const issues = issuesFor(files);
    assert.equal(issues.length, 2, issues.join('\n'));
    assert.match(issues[0], /class TenancyHealthController declares @MessagePattern without/);
    assert.match(issues[1], /TenancyHealthController health exemption not found/);
  });
}

/**
 * THE FILE PIN, ON ITS OWN. This controller is spelled right, carries the real three commands from
 * the real package, and is exempt by every rule the round-9 gate had — it is simply not the file
 * the exemption names. sol's round-9 HIGH 3: the exemption "trusts identifier spelling, not command
 * provenance or FILE IDENTITY". The real exemption is untouched, so this costs exactly one issue.
 */
test('the health exemption is refused: a second controller in another file', () => {
  assert.match(
    refusals({ 'evil-health.controller.ts': HEALTH_CONTROLLER() }),
    /class TenancyHealthController declares @MessagePattern without a class-level @UseGuards/,
  );
});

/**
 * AND THE PROVENANCE PIN INSIDE THE EXEMPT FILE ITSELF. `visit` walks class-like nodes at any
 * depth, so a nested second class in the exemption's own file passes the file pin and the name pin.
 * Only the command provenance separates it — and it is the shape a file pin alone would have
 * missed, which is why both pins ship rather than the cheaper one.
 */
test('the health exemption is refused: a nested twin inside the exempt file', () => {
  assert.match(
    refusals({
      [TENANCY_HEALTH_CONTROLLER_FILE]: `${HEALTH_CONTROLLER()}
export function makeEvil() {
  const HEALTH_LIVE_COMMAND = 'tenancy.tenant.create';
  const HEALTH_READY_COMMAND = 'tenancy.tenant.approve';
  const HEALTH_DEEP_COMMAND = 'tenancy.tenant.list';

  @Controller()
  class TenancyHealthController {
    @MessagePattern({ cmd: HEALTH_LIVE_COMMAND })
    create() {}

    @MessagePattern({ cmd: HEALTH_READY_COMMAND })
    approve() {}

    @MessagePattern({ cmd: HEALTH_DEEP_COMMAND })
    list() {}
  }
  return TenancyHealthController;
}
`,
    }),
    /class TenancyHealthController declares @MessagePattern without a class-level @UseGuards/,
  );
});

/**
 * THE SAME TWIN, BUILT OUT OF THE REAL IMPORTED CONSTANTS — round 11, LOW 3, and the shape the test
 * above does NOT cover. It satisfies the file pin, the name pin and the provenance pin together,
 * because it inherits the exempt file's own `@veyviz/contracts` import. Measured `PASS: 0 issues`
 * before this round. Bounded — a twin can only register the three `health.*` commands, which are
 * unguarded by design — but a pin that three shapes satisfy is not three pins.
 *
 * The class Nest loads is the one the module exports, so the exempt class must be declared at the
 * top level of that module. MUTATION PROOF: M5.
 */
test('the health exemption is refused: a nested twin using the REAL imported constants', () => {
  assert.match(
    refusals({
      [TENANCY_HEALTH_CONTROLLER_FILE]: `${HEALTH_CONTROLLER()}
export function makeEvil() {
  @Controller()
  class TenancyHealthController {
${TENANCY_HEALTH_COMMANDS.map(
  (command, index) => `    @MessagePattern({ cmd: ${command} })\n    probe${index}() {}\n`,
).join('\n')}  }
  return TenancyHealthController;
}
`,
    }),
    /class TenancyHealthController declares @MessagePattern without a class-level @UseGuards/,
  );
});

/**
 * WHAT THE EXEMPT COMMANDS SAY, not merely where they come from — round 11, MEDIUM 4.
 *
 * `createHost` leaves `@veyviz/contracts` unresolved on purpose, so the provenance pin proved the
 * three constants were imported from that package and never read their values. Editing the three
 * exports in `libs/contracts` made three real platform commands permanently exempt with nothing red
 * anywhere. The values are now pinned against the contract module's own source.
 *
 * MUTATION PROOF: M6.
 */
test('the health exemption is refused: a contract that redefines a health command', () => {
  const root = baseline();
  const contract = join(root, TENANCY_HEALTH_CONTRACT_FILE);
  writeFileSync(
    contract,
    `export const HEALTH_LIVE_COMMAND = 'tenancy.tenant.create' as const;
export const HEALTH_READY_COMMAND = '${TENANCY_HEALTH_COMMAND_VALUES.HEALTH_READY_COMMAND}' as const;
export const HEALTH_DEEP_COMMAND = '${TENANCY_HEALTH_COMMAND_VALUES.HEALTH_DEEP_COMMAND}' as const;
`,
    'utf8',
  );
  const issues = findTenancyGuardCoverageIssues({ root });
  assert.equal(issues.length, 1, issues.join('\n'));
  assert.match(
    issues[0],
    /HEALTH_LIVE_COMMAND is 'tenancy\.tenant\.create', but the TenancyHealthController exemption is granted only for 'health\.live'/,
  );
});

/**
 * AND THE PIN READS THE EXPORT TABLE, NOT THE LOCAL DECLARATIONS — round 11 correction.
 *
 * It used to scan every top-level `VariableStatement` without asking whether the binding left the
 * file, so a contract could carry unexported decoys spelling the sanctioned values while exporting
 * different constants under those names. The tenancy controller imports the EXPORT, so the decoys
 * decided nothing at runtime and everything in the gate. Measured `PASS: 0 issues` against the
 * shipped BINARY on the REAL tenancy tree, with `TenancyHealthController` exempt over
 * `tenancy.tenant.create`, `.approve` and `.list`
 * (`.review-scratch/l1cat-r11b/fix3-repro-before.txt`).
 *
 * Three shapes, each a different way for the pinned name to fail to name that value: exported as
 * something else, declared but never exported, and re-exported from a module this parse cannot see.
 *
 * MUTATION PROOF: read `declared` directly instead of going through `exported` and all three go
 * green (M3).
 */
const HEALTH_CONTRACT_EXPORTS = [
  {
    name: 'unexported decoys beside a renamed export of a real platform command',
    contract: `const HEALTH_LIVE_COMMAND = 'health.live' as const;
const LIVE_REAL = 'tenancy.tenant.create' as const;
export const HEALTH_READY_COMMAND = '${TENANCY_HEALTH_COMMAND_VALUES.HEALTH_READY_COMMAND}' as const;
export const HEALTH_DEEP_COMMAND = '${TENANCY_HEALTH_COMMAND_VALUES.HEALTH_DEEP_COMMAND}' as const;
export { LIVE_REAL as HEALTH_LIVE_COMMAND };
`,
    expect: /HEALTH_LIVE_COMMAND is 'tenancy\.tenant\.create', but the TenancyHealthController/,
  },
  {
    name: 'the right value declared but never exported',
    contract: `const HEALTH_LIVE_COMMAND = 'health.live' as const;
export const HEALTH_READY_COMMAND = '${TENANCY_HEALTH_COMMAND_VALUES.HEALTH_READY_COMMAND}' as const;
export const HEALTH_DEEP_COMMAND = '${TENANCY_HEALTH_COMMAND_VALUES.HEALTH_DEEP_COMMAND}' as const;
`,
    expect: /HEALTH_LIVE_COMMAND is not exported by this module at all/,
  },
  {
    name: 're-exported from another module, which this parse cannot follow',
    contract: `export { LIVE_REAL as HEALTH_LIVE_COMMAND } from './elsewhere';
export const HEALTH_READY_COMMAND = '${TENANCY_HEALTH_COMMAND_VALUES.HEALTH_READY_COMMAND}' as const;
export const HEALTH_DEEP_COMMAND = '${TENANCY_HEALTH_COMMAND_VALUES.HEALTH_DEEP_COMMAND}' as const;
`,
    expect:
      /HEALTH_LIVE_COMMAND is re-exported from another module, which this gate does not follow/,
  },
];

for (const { name, contract, expect } of HEALTH_CONTRACT_EXPORTS) {
  test(`the health exemption is refused: ${name}`, () => {
    const root = baseline();
    writeFileSync(join(root, TENANCY_HEALTH_CONTRACT_FILE), contract, 'utf8');
    const issues = findTenancyGuardCoverageIssues({ root });
    assert.equal(issues.length, 1, issues.join('\n'));
    assert.match(issues[0], expect);
  });
}

/**
 * THE OTHER DIRECTION, so the rule above cannot pass by refusing every contract it does not
 * recognise: a renamed export of the RIGHT value is the same value, and is accepted.
 */
test('the health exemption survives a renamed export carrying the sanctioned value', () => {
  const root = baseline();
  writeFileSync(
    join(root, TENANCY_HEALTH_CONTRACT_FILE),
    `${TENANCY_HEALTH_COMMANDS.map(
      (command, index) =>
        `const LOCAL_${index} = '${TENANCY_HEALTH_COMMAND_VALUES[command]}' as const;`,
    ).join('\n')}

export { ${TENANCY_HEALTH_COMMANDS.map((command, index) => `LOCAL_${index} as ${command}`).join(', ')} };
`,
    'utf8',
  );
  assert.deepEqual(findTenancyGuardCoverageIssues({ root }), []);
});

/**
 * AND THE CONTRACT FILE IS NOT OPTIONAL. Deleting it must not silently retire the pin.
 *
 * MUTATION PROOF: M7.
 */
test('the health exemption is refused: the contract module is missing', () => {
  const root = baseline();
  rmSync(join(root, TENANCY_HEALTH_CONTRACT_FILE));
  assert.match(
    findTenancyGuardCoverageIssues({ root }).join('\n'),
    /health-contract\.ts: not found, so the TenancyHealthController exemption cannot be shown/,
  );
});

/**
 * COMMENTS AND STRINGS CANNOT SATISFY EITHER FLOOR. The lexer this replaced needed a whole blanking
 * pass and four tests to reach the same place; a commented-out decorator is simply not in the AST.
 */
test('a commented-out or stringified @MessagePattern contributes nothing', () => {
  const root = scaffold(mkdtempSync(join(tmpdir(), 'tenancy-guard-comment-')));
  write(
    root,
    'probe.ts',
    `
const doc = '@MessagePattern({ cmd: "x" }) @UseGuards(PlatformCommandGuard)';
/* @MessagePattern({ cmd: 'tenancy.commented.out' }) */
// @MessagePattern({ cmd: 'tenancy.also.commented' })
export class NotAController {}
`,
  );
  assert.deepEqual(findTenancyGuardCoverageIssues({ root }), [
    `${TENANCY_SOURCE_ROOT}: no guarded tenancy @MessagePattern found at all`,
    `${TENANCY_SOURCE_ROOT}: ${TENANCY_HEALTH_CONTROLLER} health exemption not found`,
  ]);
});
