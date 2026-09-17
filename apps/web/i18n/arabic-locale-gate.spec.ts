import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * `tools/i18n/check-arabic-locales.mjs` is the only thing standing between a half-translated
 * screen and a customer. It has already failed open once — it named `lnpr` while `request.ts`
 * loaded ten modules — so it needs a test that proves it can go red, not just that it exits 0.
 *
 * The checker resolves every path from `process.cwd()`, so each case runs it against a throwaway
 * fixture tree instead of mutating the real catalogs.
 */

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const CHECKER = path.join(REPO_ROOT, 'tools', 'i18n', 'check-arabic-locales.mjs');

const BASE_NAMESPACES = {
  common: { ok: 'ok' },
  navigation: {},
  shell: {},
  auth: {},
  forensics: {},
  reports: {},
};

type Fixture = {
  requestImports: string;
  modules: Record<string, string>;
  baseEn?: Record<string, unknown>;
  baseAr?: Record<string, unknown>;
};

function writeFixture(fixture: Fixture): string {
  const root = mkdtempSync(path.join(tmpdir(), 'veyviz-i18n-gate-'));
  const messagesDir = path.join(root, 'apps', 'web', 'i18n', 'messages');
  mkdirSync(messagesDir, { recursive: true });

  const baseEn = fixture.baseEn ?? BASE_NAMESPACES;
  const baseAr = fixture.baseAr ?? BASE_NAMESPACES;
  writeFileSync(path.join(messagesDir, 'en.json'), JSON.stringify(baseEn), 'utf8');
  writeFileSync(path.join(messagesDir, 'ar.json'), JSON.stringify(baseAr), 'utf8');
  for (const [name, source] of Object.entries(fixture.modules)) {
    writeFileSync(path.join(messagesDir, `${name}.ts`), source, 'utf8');
  }
  writeFileSync(
    path.join(root, 'apps', 'web', 'i18n', 'request.ts'),
    `${fixture.requestImports}\nexport default null;\n`,
    'utf8',
  );

  return root;
}

function runChecker(cwd: string): { status: number; stderr: string } {
  const result = spawnSync(process.execPath, [CHECKER], { cwd, encoding: 'utf8' });
  return { status: result.status ?? -1, stderr: `${result.stderr ?? ''}${result.stdout ?? ''}` };
}

function moduleSource(exportName: string, en: string, ar: string): string {
  return `export const ${exportName} = { en: ${en}, ar: ${ar} };\n`;
}

describe('the Arabic locale gate can go red', () => {
  const created: string[] = [];

  const fixture = (f: Fixture) => {
    const root = writeFixture(f);
    created.push(root);
    return runChecker(root);
  };

  afterAll(() => {
    for (const root of created) {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('passes a newly added module whose Arabic is complete', () => {
    const result = fixture({
      requestImports: `import { DEMO_MESSAGES } from '@/i18n/messages/demo';`,
      modules: {
        demo: moduleSource(
          'DEMO_MESSAGES',
          `{ demo: { hello: 'Hello' } }`,
          `{ demo: { hello: 'مرحبا' } }`,
        ),
      },
    });

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('fails a newly added module with a missing Arabic key, with no one having registered it', () => {
    // This is the finding the rewrite exists for: `demo` is nowhere in the checker's source. It
    // is checked purely because `request.ts` imports it, so a new area cannot ship unchecked.
    const result = fixture({
      requestImports: `import { DEMO_MESSAGES } from '@/i18n/messages/demo';`,
      modules: {
        demo: moduleSource(
          'DEMO_MESSAGES',
          `{ demo: { hello: 'Hello', bye: 'Bye' } }`,
          `{ demo: { hello: 'مرحبا' } }`,
        ),
      },
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('missing Arabic key "demo.bye"');
    expect(result.stderr).not.toContain('demo.hello');
  });

  it('fails on mojibake in the Arabic side', () => {
    const result = fixture({
      requestImports: `import { DEMO_MESSAGES } from '@/i18n/messages/demo';`,
      modules: {
        demo: moduleSource(
          'DEMO_MESSAGES',
          `{ demo: { hello: 'Hello' } }`,
          `{ demo: { hello: 'Ù…Ø±Ø­Ø¨Ø§' } }`,
        ),
      },
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('mojibake-like text');
  });

  it('checks every module request.ts imports, not the first one', () => {
    const result = fixture({
      requestImports: [
        `import { ONE_MESSAGES } from '@/i18n/messages/one';`,
        `import { TWO_MESSAGES } from '@/i18n/messages/two';`,
      ].join('\n'),
      modules: {
        one: moduleSource('ONE_MESSAGES', `{ one: { a: 'A' } }`, `{ one: { a: 'أ' } }`),
        two: moduleSource('TWO_MESSAGES', `{ two: { b: 'B' } }`, `{ two: {} }`),
      },
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('missing Arabic key "two.b"');
  });

  it('compares the whole module, not one namespace', () => {
    // `legal.ts` contributes to `settings`, `shell` and `legal`. A namespace-filtered check saw
    // only one of the three.
    const result = fixture({
      requestImports: `import { DEMO_MESSAGES } from '@/i18n/messages/demo';`,
      modules: {
        demo: moduleSource(
          'DEMO_MESSAGES',
          `{ first: { a: 'A' }, second: { b: 'B' } }`,
          `{ first: { a: 'أ' }, second: {} }`,
        ),
      },
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('missing Arabic key "second.b"');
  });

  it('finds a module imported by a relative path, not only by the @/ alias', () => {
    // Targets are found by RESOLVING the specifier. Matching `^@/i18n/messages/…` as text ignored
    // `./messages/demo` in silence, and the module count stayed non-zero because of its siblings.
    const result = fixture({
      requestImports: `import { DEMO_MESSAGES } from './messages/demo';`,
      modules: {
        demo: moduleSource('DEMO_MESSAGES', `{ demo: { a: 'A', b: 'B' } }`, `{ demo: { a: 'أ' } }`),
      },
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('missing Arabic key "demo.b"');
  });

  it('does not let a barrel import pass as unchecked', () => {
    // A barrel resolves to `messages/index.ts`, which is under `messages/` and so is recognised.
    // The transpile-and-import loader cannot follow its re-exports, and says so instead of
    // returning nothing and being counted as checked.
    const result = fixture({
      requestImports: `import { DEMO_MESSAGES } from '@/i18n/messages';`,
      modules: {
        index: `export * from './demo';\n`,
        demo: moduleSource('DEMO_MESSAGES', `{ demo: { a: 'A' } }`, `{ demo: { a: 'أ' } }`),
      },
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/could not be loaded|is not exported by/u);
  });

  it('reads the exported name, not the local alias', () => {
    // `import { X as Y }` used to be looked up as `Y` on the module, which does not exist, so a
    // valid rename failed the gate for the wrong reason and hid the real comparison.
    const result = fixture({
      requestImports: `import { DEMO_MESSAGES as demoCopy } from '@/i18n/messages/demo';`,
      modules: {
        demo: moduleSource('DEMO_MESSAGES', `{ demo: { a: 'A', b: 'B' } }`, `{ demo: { a: 'أ' } }`),
      },
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('missing Arabic key "demo.b"');
    expect(result.stderr).not.toContain('is not exported by');
  });

  it('passes an aliased import whose Arabic is complete', () => {
    const result = fixture({
      requestImports: `import { DEMO_MESSAGES as demoCopy } from '@/i18n/messages/demo';`,
      modules: {
        demo: moduleSource('DEMO_MESSAGES', `{ demo: { a: 'A' } }`, `{ demo: { a: 'أ' } }`),
      },
    });

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('skips a per-specifier type-only import while still checking its runtime sibling', () => {
    const result = fixture({
      requestImports: `import { type DemoShape, DEMO_MESSAGES } from '@/i18n/messages/demo';`,
      modules: {
        demo: `export type DemoShape = { a: string };\n${moduleSource(
          'DEMO_MESSAGES',
          `{ demo: { a: 'A', b: 'B' } }`,
          `{ demo: { a: 'أ' } }`,
        )}`,
      },
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('missing Arabic key "demo.b"');
    expect(result.stderr).not.toContain('DemoShape');
  });

  it('compares every base namespace, not a hand-listed six', () => {
    // The second fail-open found here: `en.json` carries twelve namespaces and the checker named
    // six, so four missing Arabic keys under `settings.serviceClients.toasts` passed unnoticed.
    // `analytics` is one of the namespaces that used to be invisible.
    const result = fixture({
      requestImports: `import { DEMO_MESSAGES } from '@/i18n/messages/demo';`,
      modules: {
        demo: moduleSource(
          'DEMO_MESSAGES',
          `{ demo: { hello: 'Hello' } }`,
          `{ demo: { hello: 'مرحبا' } }`,
        ),
      },
      baseEn: { ...BASE_NAMESPACES, analytics: { chartTitle: 'Occupancy' } },
      baseAr: { ...BASE_NAMESPACES, analytics: {} },
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('missing Arabic key "analytics.chartTitle"');
  });

  it('fails on mojibake anywhere in the base catalog, not only in the named six', () => {
    const result = fixture({
      requestImports: `import { DEMO_MESSAGES } from '@/i18n/messages/demo';`,
      modules: {
        demo: moduleSource(
          'DEMO_MESSAGES',
          `{ demo: { hello: 'Hello' } }`,
          `{ demo: { hello: 'مرحبا' } }`,
        ),
      },
      baseEn: { ...BASE_NAMESPACES, watchlist: { title: 'Watchlist' } },
      baseAr: { ...BASE_NAMESPACES, watchlist: { title: 'Ù‚Ø§Ø¦Ù…Ø©' } },
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('mojibake-like text');
  });

  it('fails closed on an import form it cannot read, instead of dropping the module', () => {
    // A default import used to be skipped in silence, taking a whole area out of the gate.
    const result = fixture({
      requestImports: `import DEMO_MESSAGES from '@/i18n/messages/demo';`,
      modules: {
        demo: `const DEMO_MESSAGES = { en: { demo: { a: 'A', b: 'B' } }, ar: { demo: { a: 'أ' } } };\nexport default DEMO_MESSAGES;\n`,
      },
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('missing Arabic key "demo.b"');
  });

  it('fails on a namespace import rather than pretending it read it', () => {
    const result = fixture({
      requestImports: `import * as demo from '@/i18n/messages/demo';`,
      modules: {
        demo: moduleSource('DEMO_MESSAGES', `{ demo: { a: 'A' } }`, `{ demo: { a: 'أ' } }`),
      },
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('cannot read');
  });

  it('fails on a side-effect-only import of a messages module', () => {
    const result = fixture({
      requestImports: `import '@/i18n/messages/demo';`,
      modules: {
        demo: moduleSource('DEMO_MESSAGES', `{ demo: { a: 'A' } }`, `{ demo: { a: 'أ' } }`),
      },
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('side effects only');
  });

  it('ignores a module request.ts does not import, because the app never loads it', () => {
    const result = fixture({
      requestImports: `import { DEMO_MESSAGES } from '@/i18n/messages/demo';`,
      modules: {
        demo: moduleSource(
          'DEMO_MESSAGES',
          `{ demo: { hello: 'Hello' } }`,
          `{ demo: { hello: 'مرحبا' } }`,
        ),
        orphan: moduleSource('ORPHAN_MESSAGES', `{ orphan: { x: 'X' } }`, `{ orphan: {} }`),
      },
    });

    expect(result.status).toBe(0);
  });

  it('makes a grandfathered key that gained Arabic leave the manifest', () => {
    // The ratchet: an exemption may not outlive the defect, or it silently covers a regression of
    // the same key later. `settings.alertTypes.manager.categoryFallbackWarning` is a real entry.
    const key = `{ alertTypes: { manager: { categoryFallbackWarning: 'X' } } }`;
    const result = fixture({
      requestImports: `import { SETTINGS_MESSAGES } from '@/i18n/messages/settings';`,
      modules: {
        settings: moduleSource('SETTINGS_MESSAGES', `{ settings: ${key} }`, `{ settings: ${key} }`),
      },
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('now has Arabic');
    expect(result.stderr).toContain('categoryFallbackWarning');
  });

  it('says nothing about an exemption for a key that exists on neither side', () => {
    // Absent from English and Arabic alike is neither fixed nor missing. Reporting it failed every
    // catalog that simply does not carry that area, which is how this rule first went wrong.
    const result = fixture({
      requestImports: `import { SETTINGS_MESSAGES } from '@/i18n/messages/settings';`,
      modules: {
        settings: moduleSource(
          'SETTINGS_MESSAGES',
          `{ settings: { a: 'A' } }`,
          `{ settings: { a: 'أ' } }`,
        ),
      },
    });

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('fails when request.ts loads no message module at all', () => {
    const result = fixture({ requestImports: '', modules: {} });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('no message modules found');
  });

  it('is green on this repository', () => {
    // Guards the grandfathered keys too: fixing one without removing its entry fails here.
    expect(() => execFileSync(process.execPath, [CHECKER], { cwd: REPO_ROOT })).not.toThrow();
  });
});

/**
 * The exemption manifest is the one hand-kept list left in this gate, so it is the one place a
 * new gap can be hidden: adding a key to it makes the gate green again and the repo assertion
 * above keeps passing. Pinning the exact set here means a seventh entry fails until someone
 * approves it in this file as well — an allowlist one commit can quietly grow is not an allowlist.
 */
describe('the grandfathered Arabic keys are an approved set, not a growing one', () => {
  // Read the way the checker reads it — an ES module in a child process. Jest runs CommonJS here
  // and cannot `require` a `.mjs`, and a copy of the list in this file would defeat the point.
  const manifestUrl = pathToFileURL(
    path.join(REPO_ROOT, 'tools', 'i18n', 'grandfathered-arabic-keys.mjs'),
  ).href;
  const GRANDFATHERED_MISSING_ARABIC_KEYS = JSON.parse(
    execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { GRANDFATHERED_MISSING_ARABIC_KEYS as manifest } from ${JSON.stringify(manifestUrl)};
         process.stdout.write(JSON.stringify(manifest));`,
      ],
      { encoding: 'utf8' },
    ),
  ) as Record<string, string[]>;

  const APPROVED = {
    // en.json / ar.json. Owned by the base-catalog copy owner; `apps/web/i18n/messages/*.json`
    // is merged by the contracts lane, not by the lane that surfaced these.
    base: [
      'settings.serviceClients.toasts.newRequest',
      'settings.serviceClients.toasts.reloadStatus',
      'settings.serviceClients.toasts.reportReference',
      'settings.serviceClients.toasts.requestId',
    ],
    iam: [
      'iam.assignRole.alreadyAssigned',
      'iam.assignRole.cameraMultiSelectHelp',
      'iam.assignRole.noCamerasInScope',
      'iam.assignRole.useSpecificCamerasForPartialZone',
      'iam.assignRole.zoneScopeIncludes',
    ],
    settings: ['settings.alertTypes.manager.categoryFallbackWarning'],
  };

  it('holds exactly the approved keys, in exactly the approved scopes', () => {
    expect(Object.keys(GRANDFATHERED_MISSING_ARABIC_KEYS).sort()).toEqual(
      Object.keys(APPROVED).sort(),
    );
    for (const [scope, keys] of Object.entries(APPROVED)) {
      expect([...GRANDFATHERED_MISSING_ARABIC_KEYS[scope]].sort()).toEqual([...keys].sort());
    }
  });

  it('is ten keys — a number that only moves down without a decision here', () => {
    const total = Object.values(GRANDFATHERED_MISSING_ARABIC_KEYS).flat().length;
    expect(total).toBe(10);
  });
});
