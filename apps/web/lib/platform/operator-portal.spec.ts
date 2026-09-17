import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import {
  TENANT_LIFECYCLE_STATES,
  inventoryStateFromResponse,
  isConfigurationBehind,
  isConfigurationUnconfirmed,
  isPlatformOperatorTenant,
  platformOperatorRealm,
  platformTenantInventorySchema,
  platformTenantSummarySchema,
  sortWorklist,
  type PlatformTenantSummary,
} from '@/lib/platform/operator-portal';

const tenant = (overrides: Partial<PlatformTenantSummary> = {}): PlatformTenantSummary => ({
  id: 'tnt-kgf',
  slug: 'kgf-studio',
  displayName: 'KGF Studio',
  lifecycleState: 'ACTIVE',
  planId: 'premium-shared',
  planRevision: 3,
  entitlementRevision: 3,
  dataRegion: 'asia-south1',
  isolationTier: 'shared',
  cellId: 'cell-asia-south1-a',
  desiredConfigurationRevision: 7,
  observedConfigurationRevision: 7,
  ...overrides,
});

describe('operator realm gate', () => {
  it('is off when the realm is not configured, for everyone', () => {
    expect(platformOperatorRealm({})).toBeNull();
    expect(isPlatformOperatorTenant('veyviz-product', {})).toBe(false);
    expect(isPlatformOperatorTenant('kgf-studio', {})).toBe(false);
  });

  it('admits only the configured operator realm', () => {
    const env = { PLATFORM_OPERATOR_REALM: 'veyviz-product' };

    expect(isPlatformOperatorTenant('veyviz-product', env)).toBe(true);
    expect(isPlatformOperatorTenant(' veyviz-product ', env)).toBe(true);
    expect(isPlatformOperatorTenant('kgf-studio', env)).toBe(false);
    expect(isPlatformOperatorTenant('', env)).toBe(false);
    expect(isPlatformOperatorTenant(null, env)).toBe(false);
    expect(isPlatformOperatorTenant(undefined, env)).toBe(false);
  });

  it('changes behaviour when the key changes, so the key is not a decoy', () => {
    expect(isPlatformOperatorTenant('kgf-studio', { PLATFORM_OPERATOR_REALM: 'kgf-studio' })).toBe(
      true,
    );
    expect(
      isPlatformOperatorTenant('kgf-studio', { PLATFORM_OPERATOR_REALM: 'veyviz-product' }),
    ).toBe(false);
  });
});

describe('inventory payload discipline', () => {
  it('drops anything the operator inventory is not allowed to carry', () => {
    const parsed = platformTenantInventorySchema.parse({
      items: [
        {
          ...tenant(),
          // Everything below is either tenant business data or an operator identity that the
          // read-only inventory has no reason to publish to a browser.
          alerts: [{ id: 'alert-1', plate: 'KA01AB1234' }],
          recordings: ['gs://bucket/clip.mp4'],
          contactEmail: 'owner@kgf.example',
          createdBy: 'operator-7',
          approvedBy: 'operator-9',
          supportAccessPolicy: 'break-glass',
          retentionPolicy: '90d',
        },
      ],
    });

    expect(Object.keys(parsed.items[0]).sort()).toEqual([
      'cellId',
      'dataRegion',
      'desiredConfigurationRevision',
      'displayName',
      'entitlementRevision',
      'id',
      'isolationTier',
      'lifecycleState',
      'observedConfigurationRevision',
      'planId',
      'planRevision',
      'slug',
    ]);
    expect(JSON.stringify(parsed)).not.toContain('KA01AB1234');
    expect(JSON.stringify(parsed)).not.toContain('owner@kgf.example');
  });

  it('admits the three contact fields, which the detail read carries and the inventory does not', () => {
    // THE OWNER'S OWN COMPLAINT, at the schema that was dropping the answer. `tenancy.tenant.get`
    // and the approve reply carry the address an invitation went to plus the customer's phone and
    // postal address; `tenancy.tenant.list` carries none of them. One schema parses both, so the
    // three are optional here and the split is enforced by the owner, not by this file.
    //
    // MUTATION PROOF: delete the three lines from `platformTenantSummarySchema` and this goes red
    // at `undefined` — zod strips what it does not declare, which is exactly how the console came
    // to say "the address recorded when this customer was created" instead of naming it.
    const detail = platformTenantSummarySchema.parse({
      ...tenant(),
      adminEmail: 'owner@kgf.example',
      contactPhone: '+91 98765 43210',
      businessAddress: '12 MG Road, Bengaluru 560001',
      // Still dropped, and asserted in the same parse so the admission above cannot be read as a
      // general widening of the allowlist.
      createdBy: 'operator-7',
      approvedBy: 'operator-9',
      supportAccessPolicy: 'break-glass',
    });

    expect(detail.adminEmail).toBe('owner@kgf.example');
    expect(detail.contactPhone).toBe('+91 98765 43210');
    expect(detail.businessAddress).toBe('12 MG Road, Bengaluru 560001');
    expect(Object.keys(detail)).not.toContain('createdBy');
    expect(Object.keys(detail)).not.toContain('approvedBy');
    expect(Object.keys(detail)).not.toContain('supportAccessPolicy');

    // An inventory row has none of them, and absent must stay absent: a customer created before
    // this lane has no phone and no address, and a present-and-undefined key would render as a
    // blank line that looks like a failed read.
    const row = platformTenantSummarySchema.parse(tenant());
    for (const field of ['adminEmail', 'contactPhone', 'businessAddress']) {
      expect(Object.keys(row)).not.toContain(field);
    }
  });

  it('refuses a row that is missing a field rather than rendering blanks', () => {
    const withoutPlan: Record<string, unknown> = { ...tenant() };
    delete withoutPlan.planId;
    expect(platformTenantInventorySchema.safeParse({ items: [withoutPlan] }).success).toBe(false);
  });

  it('refuses a lifecycle state that is not in the contract', () => {
    expect(
      platformTenantInventorySchema.safeParse({
        items: [{ ...tenant(), lifecycleState: 'HALF_BAKED' }],
      }).success,
    ).toBe(false);
  });
});

describe('a failed inventory read is never rendered as an empty tenant list', () => {
  it('reports rows only from a 200 whose body matched the schema', () => {
    expect(inventoryStateFromResponse(200, { items: [tenant()] })).toEqual({
      status: 'ready',
      tenants: [tenant()],
    });
    expect(inventoryStateFromResponse(200, { items: [] })).toEqual({
      status: 'ready',
      tenants: [],
    });
  });

  it('treats a customer-realm session as the area not existing', () => {
    expect(inventoryStateFromResponse(404, { error: 'Not Found' })).toEqual({ status: 'hidden' });
  });

  it('separates refusal from unreachable', () => {
    expect(inventoryStateFromResponse(401, null)).toEqual({ status: 'forbidden' });
    expect(inventoryStateFromResponse(403, { error: 'forbidden' })).toEqual({
      status: 'forbidden',
    });
    expect(inventoryStateFromResponse(502, { error: 'upstream failed' })).toEqual({
      status: 'unreachable',
    });
    expect(inventoryStateFromResponse(500, null)).toEqual({ status: 'unreachable' });
  });

  it('never turns an unreadable success body into zero tenants', () => {
    expect(inventoryStateFromResponse(200, null)).toEqual({ status: 'unreachable' });
    expect(inventoryStateFromResponse(200, { tenants: [] })).toEqual({ status: 'unreachable' });
    expect(inventoryStateFromResponse(200, { items: [{ slug: 'kgf-studio' }] })).toEqual({
      status: 'unreachable',
    });
  });
});

describe('inventory ordering and configuration drift', () => {
  // The worklist sort takes the tracked row as well as the record, because a park is only visible on
  // the OPERATION — the tenant stays at `PROVISIONING`. These cases follow no operation, so they
  // exercise the lifecycle half; `operator-worklist.spec.ts` drives the rest.
  const untracked = (record: PlatformTenantSummary) =>
    ({ tenant: record, row: { status: 'untracked' } }) as const;

  it('puts the tenants needing a human above the settled ones', () => {
    const ordered = sortWorklist([
      untracked(tenant({ id: 'a', displayName: 'Zeta Works', lifecycleState: 'ACTIVE' })),
      untracked(tenant({ id: 'b', displayName: 'Alpha Yards', lifecycleState: 'ACTIVE' })),
      untracked(tenant({ id: 'c', displayName: 'Mid Site', lifecycleState: 'PROVISIONING' })),
      untracked(
        tenant({ id: 'd', displayName: 'Broken Site', lifecycleState: 'PROVISIONING_FAILED' }),
      ),
    ]);

    expect(ordered.map((entry) => entry.tenant.id)).toEqual(['d', 'c', 'b', 'a']);
  });

  it('does not mutate the array it was given', () => {
    const input = [
      untracked(tenant({ id: 'a', displayName: 'Zeta' })),
      untracked(tenant({ id: 'b', displayName: 'A' })),
    ];
    sortWorklist(input);
    expect(input.map((entry) => entry.tenant.id)).toEqual(['a', 'b']);
  });

  it('flags a tenant whose consumers have not caught up', () => {
    expect(
      isConfigurationBehind(
        tenant({ desiredConfigurationRevision: 9, observedConfigurationRevision: 7 }),
      ),
    ).toBe(true);
    expect(isConfigurationBehind(tenant())).toBe(false);
  });

  /**
   * Contract request `l1-14`, round-5 verdict MEDIUM 2. Every tenant the provisioning saga creates
   * arrives here with `observed 0 / desired >= 1`, because tenancy stamps the target and nothing
   * acknowledges a catalog revision yet. Reading that as a lag put a permanent "configuration
   * behind" warning on every customer, clearable by nothing.
   *
   * WHAT FAILS AND FOR WHOM if this regresses: every operator sees a warning on every tenant, and
   * learns to ignore the column before the first real lag ever appears.
   *
   * MUTATION PROOF: drop the `observed > 0` clause from `isConfigurationBehind` and the first
   * expectation goes red with `expect(received).toBe(false) // Received: true`.
   */
  it('does not call a never-confirmed tenant behind, and does not call it healthy either', () => {
    const fresh = tenant({
      desiredConfigurationRevision: 1,
      observedConfigurationRevision: 0,
    });
    expect(isConfigurationBehind(fresh)).toBe(false);
    expect(isConfigurationUnconfirmed(fresh)).toBe(true);

    // A real lag is still a lag, so the fix did not close by silencing the column.
    const lagging = tenant({
      desiredConfigurationRevision: 9,
      observedConfigurationRevision: 7,
    });
    expect(isConfigurationUnconfirmed(lagging)).toBe(false);
    expect(isConfigurationBehind(lagging)).toBe(true);

    // And a tenant that never reached the catalog step has no target, so it is neither.
    const untargeted = tenant({
      desiredConfigurationRevision: 0,
      observedConfigurationRevision: 0,
    });
    expect(isConfigurationBehind(untargeted)).toBe(false);
    expect(isConfigurationUnconfirmed(untargeted)).toBe(false);
  });
});

const WEB_ROOT = path.join(__dirname, '..', '..');
const CLIENT_ENTRY = path.join(
  WEB_ROOT,
  'components',
  'platform',
  'tenant-inventory-workspace.tsx',
);
const GRAPH_OPTIONS: ts.CompilerOptions = {
  baseUrl: WEB_ROOT,
  paths: { '@/*': ['./*'] },
  jsx: ts.JsxEmit.Preserve,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  module: ts.ModuleKind.ESNext,
  target: ts.ScriptTarget.ES2022,
  allowJs: true,
};

type GraphWalk = {
  visited: string[];
  workspaceImports: string[];
  problems: string[];
};

/**
 * Walks every first-party file reachable from a client entry.
 *
 * `workspaceImports` collects any `@veyviz/*` specifier anywhere in that graph — the thing that
 * must stay empty, because the `@veyviz/shared` barrel drags an internal Mongo URI into the
 * bundle. Third-party specifiers (react, lucide-react, next-intl) are not followed.
 *
 * Three rules exist because the first version of this walk could be stepped around:
 *
 *  - Every string-literal form counts, including a no-substitution template — ``import(`x`)`` is
 *    a `StringLiteralLike`, not a `StringLiteral`, and was invisible. `require()` with a literal
 *    counts too.
 *  - A dynamic `import()` or `require()` whose specifier is NOT a literal is a **problem**, not a
 *    skip. `import('@veyviz/' + 'shared')` cannot be analysed, so it is not allowed in this graph.
 *  - A first-party edge that does not resolve is a **problem**. Silently dropping it is how a
 *    walk reports a clean graph it never actually finished.
 *
 * Resolution is TypeScript's own (`resolveModuleName`), not a hand-rolled extension search, so it
 * agrees with what the bundler does about index files, extensions and the `@/*` mapping.
 */
function walkClientGraph(entry: string): GraphWalk {
  const visited: string[] = [];
  const workspaceImports: string[] = [];
  const problems: string[] = [];
  const queue = [entry];
  const seen = new Set<string>();

  while (queue.length > 0) {
    const file = queue.shift() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    visited.push(file);

    const where = path.relative(WEB_ROOT, file) || file;
    const sourceFile = ts.createSourceFile(
      file,
      readFileSync(file, 'utf8'),
      ts.ScriptTarget.ES2022,
      true,
      file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );

    const specifiers: string[] = [];
    const visit = (node: ts.Node) => {
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
        if (ts.isStringLiteralLike(node.moduleSpecifier)) {
          specifiers.push(node.moduleSpecifier.text);
        } else {
          problems.push(`${where}: import with a specifier that is not a literal`);
        }
      }

      const isDynamicImport =
        ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire =
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'require';

      if (isDynamicImport || isRequire) {
        const [argument] = (node as ts.CallExpression).arguments;
        if (argument && ts.isStringLiteralLike(argument)) {
          specifiers.push(argument.text);
        } else {
          problems.push(
            `${where}: ${isRequire ? 'require' : 'dynamic import'}(${
              argument ? argument.getText(sourceFile) : ''
            }) cannot be analysed — a computed specifier is not allowed in the client graph`,
          );
        }
      }

      ts.forEachChild(node, visit);
    };
    visit(sourceFile);

    for (const specifier of specifiers) {
      if (specifier.startsWith('@veyviz/')) {
        workspaceImports.push(`${where} -> ${specifier}`);
        continue;
      }

      const firstParty = specifier.startsWith('@/') || specifier.startsWith('.');
      const resolved = ts.resolveModuleName(specifier, file, GRAPH_OPTIONS, ts.sys).resolvedModule
        ?.resolvedFileName;

      if (!resolved) {
        if (firstParty) {
          problems.push(`${where} -> ${specifier}: first-party edge did not resolve`);
        }
        continue;
      }
      if (resolved.includes('node_modules')) continue;
      queue.push(path.resolve(resolved));
    }
  }

  return { visited, workspaceImports, problems };
}

describe('the portal keeps server-only code out of the browser bundle', () => {
  it('reaches no @veyviz/shared module, whose barrel carries an internal mongodb:// URL', () => {
    // The module graph, not the source text: `@veyviz/shared` re-exports `config/service-mongo`,
    // and `export *` compiles to a dependency no bundler can drop. One import anywhere under
    // `lib/platform` would put that connection string in the browser bundle.
    jest.resetModules();
    const before = new Set(Object.keys(require.cache));
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- require.cache is the graph
    require('@/lib/platform/operator-portal');

    const pulledIn = Object.keys(require.cache).filter((id) => !before.has(id));
    expect(pulledIn.length).toBeGreaterThan(0);

    const fromShared = pulledIn.filter((id) => /[\\/]libs[\\/]shared[\\/]/.test(id));
    expect(fromShared).toEqual([]);

    const carryingMongoUri = pulledIn.filter((id) => {
      if (/[\\/]node_modules[\\/]/.test(id)) return false;
      return readFileSync(id, 'utf8').includes('mongodb://');
    });
    expect(carryingMongoUri).toEqual([]);
  });

  it('reaches no workspace package from the client entry, transitively', () => {
    // The require-cache check above starts at a leaf. A barrel import added to the workspace
    // component itself, or to any UI helper it reaches, would put the connection string back in
    // the bundle while that test stayed green. This walks the whole client graph.
    //
    // Statically, because the entry is a `.tsx` and `jsx: "preserve"` means jest cannot load one.
    const { visited, workspaceImports, problems } = walkClientGraph(CLIENT_ENTRY);

    expect(visited.length).toBeGreaterThan(1);
    expect(problems).toEqual([]);
    expect(workspaceImports).toEqual([]);
  });

  it('reaches no file carrying an internal database URI from the client entry', () => {
    const { visited } = walkClientGraph(CLIENT_ENTRY);
    const carrying = visited.filter((file) =>
      readFileSync(file, 'utf8').includes('mongodb' + '://'),
    );

    expect(carrying).toEqual([]);
  });

  it('walks past the entry into the modules it imports', () => {
    // Without this, a walker that silently resolved nothing would pass both tests above.
    const { visited } = walkClientGraph(CLIENT_ENTRY);

    expect(visited).toContain(path.join(__dirname, 'operator-portal.ts'));
    expect(visited.some((file) => file.includes(path.join('components', 'ui')))).toBe(true);
  });
});

/**
 * Every fixture below is a module that reaches the forbidden barrel, or hides an edge, in a form
 * the first version of the walk did not see. Each one passed it.
 */
describe('the client-graph walk has no import-syntax escapes', () => {
  const created: string[] = [];

  const graphFixture = (files: Record<string, string>): GraphWalk => {
    const root = mkdtempSync(path.join(tmpdir(), 'veyviz-client-graph-'));
    created.push(root);
    for (const [name, source] of Object.entries(files)) {
      writeFileSync(path.join(root, name), source, 'utf8');
    }
    return walkClientGraph(path.join(root, 'entry.tsx'));
  };

  afterAll(() => {
    for (const root of created) rmSync(root, { recursive: true, force: true });
  });

  it('accepts a clean fixture graph', () => {
    // Positive control: without it, every case below could be failing for an unrelated reason.
    const walk = graphFixture({
      'entry.tsx': `import { helper } from './helper';\nexport const x = helper;\n`,
      'helper.ts': `export const helper = 1;\n`,
    });

    expect(walk.problems).toEqual([]);
    expect(walk.workspaceImports).toEqual([]);
    expect(walk.visited).toHaveLength(2);
  });

  it('sees a barrel import written as a no-substitution template literal', () => {
    // `import(`@veyviz/shared`)` is a StringLiteralLike, not a StringLiteral. The old walk
    // matched only StringLiteral, so this was invisible.
    const walk = graphFixture({
      'entry.tsx': 'export const load = () => import(`@veyviz/shared`);\n',
    });

    expect(walk.workspaceImports.join('\n')).toContain('@veyviz/shared');
  });

  it('sees a barrel pulled in by require()', () => {
    const walk = graphFixture({
      'entry.tsx': `export const shared = require('@veyviz/shared');\n`,
    });

    expect(walk.workspaceImports.join('\n')).toContain('@veyviz/shared');
  });

  it('refuses a computed dynamic import instead of ignoring it', () => {
    const walk = graphFixture({
      'entry.tsx': `export const load = () => import('@veyviz/' + 'shared');\n`,
    });

    expect(walk.problems.join('\n')).toContain('cannot be analysed');
  });

  it('refuses a computed require instead of ignoring it', () => {
    const walk = graphFixture({
      'entry.tsx': `const name = '@veyviz/shared';\nexport const shared = require(name);\n`,
    });

    expect(walk.problems.join('\n')).toContain('cannot be analysed');
  });

  it('fails on a first-party edge that does not resolve, rather than dropping it', () => {
    // A dropped edge is a subgraph nobody checked, reported as clean.
    const walk = graphFixture({
      'entry.tsx': `import { gone } from './not-here';\nexport const x = gone;\n`,
    });

    expect(walk.problems.join('\n')).toContain('did not resolve');
  });

  it('says nothing about an unresolved third-party specifier', () => {
    // Types-only packages and optional peers legitimately fail to resolve from a fixture dir; the
    // rule is about first-party edges, which are the ones that hide a subgraph.
    const walk = graphFixture({
      'entry.tsx': `import 'some-package-that-does-not-exist';\nexport const x = 1;\n`,
    });

    expect(walk.problems).toEqual([]);
  });

  it('follows a re-export chain to the barrel', () => {
    const walk = graphFixture({
      'entry.tsx': `export * from './middle';\n`,
      'middle.ts': `export { tenantLifecycleStateSchema } from '@veyviz/shared';\n`,
    });

    expect(walk.workspaceImports.join('\n')).toContain('@veyviz/shared');
  });

  it('terminates on an import cycle', () => {
    const walk = graphFixture({
      'entry.tsx': `import './a';\nexport const x = 1;\n`,
      'a.ts': `import './b';\nexport const a = 1;\n`,
      'b.ts': `import './a';\nexport const b = 1;\n`,
    });

    expect(walk.problems).toEqual([]);
    expect(walk.visited).toHaveLength(3);
  });
});

describe('the local lifecycle list does not drift from the contract', () => {
  it('matches @veyviz/shared exactly, in order', () => {
    // Imported here and only here: the test runs in Node, where the barrel's server-side
    // dependencies cost nothing. A mismatch means the contract moved and this copy did not.
    // Must not be a static import: that would put the barrel back into this module's graph.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { tenantLifecycleStateSchema } = require('@veyviz/shared');
    expect([...TENANT_LIFECYCLE_STATES]).toEqual([...tenantLifecycleStateSchema.options]);
  });
});
