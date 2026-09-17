const notFoundError = new Error('NEXT_NOT_FOUND');

jest.mock('next/headers', () => ({
  headers: jest.fn(),
}));

jest.mock('next/navigation', () => ({
  notFound: jest.fn(() => {
    throw notFoundError;
  }),
}));

jest.mock('@/lib/auth/nextauth-token', () => ({
  readNextAuthToken: jest.fn(),
}));

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { readNextAuthToken } from '@/lib/auth/nextauth-token';
import { requirePlatformOperatorSession } from '@/lib/platform/operator-portal.server';

const OPERATOR_REALM = 'veyviz-product';

/**
 * The area must be fenced before it renders, from the SIGNED session claim, and must answer 404 —
 * not a redirect, not a 403, and not a rendered console shell that merely fails to load data.
 */
describe('the operator console is fenced to the operator realm before rendering', () => {
  const originalRealm = process.env.PLATFORM_OPERATOR_REALM;

  const signedInAs = (tenant: unknown) => {
    (readNextAuthToken as jest.Mock).mockResolvedValue(tenant === null ? null : { tenant });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.PLATFORM_OPERATOR_REALM = OPERATOR_REALM;
    (headers as jest.Mock).mockResolvedValue(new Headers({ cookie: 'next-auth.session-token=x' }));
    signedInAs(OPERATOR_REALM);
  });

  afterEach(() => {
    if (originalRealm === undefined) {
      delete process.env.PLATFORM_OPERATOR_REALM;
    } else {
      process.env.PLATFORM_OPERATOR_REALM = originalRealm;
    }
  });

  it('lets a session on the operator realm through', async () => {
    await expect(requirePlatformOperatorSession()).resolves.toBeUndefined();
    expect(notFound).not.toHaveBeenCalled();
  });

  it('answers 404 to a customer-realm session', async () => {
    signedInAs('kgf-studio');

    await expect(requirePlatformOperatorSession()).rejects.toThrow('NEXT_NOT_FOUND');
    expect(notFound).toHaveBeenCalledTimes(1);
  });

  it('answers 404 to everyone, operators included, when no operator realm is configured', async () => {
    delete process.env.PLATFORM_OPERATOR_REALM;

    await expect(requirePlatformOperatorSession()).rejects.toThrow('NEXT_NOT_FOUND');
    expect(notFound).toHaveBeenCalledTimes(1);
  });

  it('answers 404 when there is no session at all', async () => {
    signedInAs(null);

    await expect(requirePlatformOperatorSession()).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('answers 404 when the token carries no tenant claim', async () => {
    signedInAs(undefined);

    await expect(requirePlatformOperatorSession()).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('trusts the signed token, not a cookie or header a client can set', async () => {
    (headers as jest.Mock).mockResolvedValue(
      new Headers({
        cookie: `next-auth.session-token=x; vv_tenant=${OPERATOR_REALM}`,
        'x-veyviz-tenant': OPERATOR_REALM,
      }),
    );
    signedInAs('kgf-studio');

    await expect(requirePlatformOperatorSession()).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('is the first executable statement of the page component, and is the real fence', () => {
    expect(checkFenceWiring(PAGE_PATH)).toEqual([]);
  });
});

const WEB_ROOT = path.join(__dirname, '..', '..');
const PAGE_PATH = path.join(WEB_ROOT, 'app', '[locale]', 'platform', 'page.tsx');
const SERVER_MODULE = path.join(WEB_ROOT, 'lib', 'platform', 'operator-portal.server.ts');

const PROGRAM_OPTIONS: ts.CompilerOptions = {
  baseUrl: WEB_ROOT,
  paths: { '@/*': ['./*'] },
  jsx: ts.JsxEmit.Preserve,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  module: ts.ModuleKind.ESNext,
  target: ts.ScriptTarget.ES2022,
  allowJs: true,
  noEmit: true,
};

/**
 * Proves the page is actually fenced, not merely shaped like it is.
 *
 * The page is a `.tsx` and this project sets `jsx: "preserve"`, so jest cannot load it — the
 * wiring has to be proven on the source. Two earlier versions of this check were satisfied by
 * code with no protection in it at all:
 *
 *  - substring matching passed for `// await requirePlatformOperatorSession()` in a comment;
 *  - AST shape matching plus a callee-TEXT comparison passed for
 *    `await requirePlatformOperatorSession(); function requirePlatformOperatorSession() {}`,
 *    with the real import sitting unused beside it.
 *
 * So the callee is resolved through the TypeChecker and its alias followed to a declaration, and
 * that declaration must live in `operator-portal.server.ts`. A name is not an identity.
 *
 * Deliberately still rejected by the shape rules below, and worth keeping: a fence inside an `if`
 * or a `try`, or one that is not the first statement. Deliberately allowed: discarding the result
 * — the fence throws, so there is nothing to branch on.
 */
function checkFenceWiring(pagePath: string): string[] {
  const problems: string[] = [];
  const program = ts.createProgram([pagePath], PROGRAM_OPTIONS);
  const checker = program.getTypeChecker();
  const sourceFile = program.getSourceFile(pagePath);

  if (!sourceFile) return [`${pagePath}: not in the program`];

  const component = sourceFile.statements.find(
    (statement): statement is ts.FunctionDeclaration =>
      ts.isFunctionDeclaration(statement) &&
      statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword) ===
        true,
  );
  if (!component) return ['no default-exported function component'];
  if (!component.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword)) {
    problems.push('the page component is not async, so it cannot await the fence');
  }

  const [first] = component.body?.statements ?? [];
  if (!first || !ts.isExpressionStatement(first)) {
    return [...problems, 'the first statement of the page component is not a call'];
  }
  if (!ts.isAwaitExpression(first.expression)) {
    return [...problems, 'the first statement is not awaited'];
  }
  const awaited = first.expression.expression;
  if (!ts.isCallExpression(awaited) || !ts.isIdentifier(awaited.expression)) {
    return [...problems, 'the first statement does not call a plain identifier'];
  }

  const callee = awaited.expression;
  if (callee.text !== 'requirePlatformOperatorSession') {
    problems.push(`the first statement calls "${callee.text}", not the fence`);
  }

  let symbol = checker.getSymbolAtLocation(callee);
  if (symbol && symbol.flags & ts.SymbolFlags.Alias) {
    try {
      symbol = checker.getAliasedSymbol(symbol);
    } catch {
      /* an unresolved import leaves the alias in place; the declaration check below reports it */
    }
  }

  const declarations = symbol?.getDeclarations() ?? [];
  if (declarations.length === 0) {
    problems.push(`"${callee.text}" resolves to nothing — it is not the fence`);
    return problems;
  }

  const origins = [
    ...new Set(
      declarations.map((declaration) => path.resolve(declaration.getSourceFile().fileName)),
    ),
  ];
  if (origins.length !== 1 || origins[0] !== SERVER_MODULE) {
    problems.push(
      `"${callee.text}" is declared in ${origins
        .map((origin) => path.relative(WEB_ROOT, origin))
        .join(', ')}, not in lib/platform/operator-portal.server.ts`,
    );
  }

  return problems;
}

/**
 * Each fixture below is a page that LOOKS fenced. Every one of them passed the previous version of
 * the check, and none of them calls the real fence.
 */
describe('the page-fence check refuses a fence that is only shaped like one', () => {
  const created: string[] = [];

  const pageFixture = (body: string): string[] => {
    const root = mkdtempSync(path.join(tmpdir(), 'veyviz-page-fence-'));
    created.push(root);
    const file = path.join(root, 'page.tsx');
    writeFileSync(file, body, 'utf8');
    return checkFenceWiring(file);
  };

  afterAll(() => {
    for (const root of created) rmSync(root, { recursive: true, force: true });
  });

  const IMPORT = `import { requirePlatformOperatorSession } from '@/lib/platform/operator-portal.server';\n`;

  it('accepts a page that really calls the imported fence', () => {
    // The positive control. Without it, every case below could be passing because the fixture
    // tree cannot resolve `@/` at all.
    expect(
      pageFixture(
        `${IMPORT}export default async function Page() {\n  await requirePlatformOperatorSession();\n  return null;\n}\n`,
      ),
    ).toEqual([]);
  });

  it('refuses a hoisted module-scope stub with the same name', () => {
    const problems = pageFixture(
      `export default async function Page() {\n  await requirePlatformOperatorSession();\n  return null;\n}\nasync function requirePlatformOperatorSession() {}\n`,
    );

    expect(problems).not.toEqual([]);
    expect(problems.join('\n')).toContain('not in lib/platform/operator-portal.server.ts');
  });

  it('refuses a stub declared inside the component, with the real import left unused', () => {
    const problems = pageFixture(
      `${IMPORT}export default async function Page() {\n  await requirePlatformOperatorSession();\n  async function requirePlatformOperatorSession() {}\n  return null;\n}\n`,
    );

    expect(problems).not.toEqual([]);
    expect(problems.join('\n')).toContain('not in lib/platform/operator-portal.server.ts');
  });

  it('refuses a parameter that shadows the fence', () => {
    const problems = pageFixture(
      `${IMPORT}export default async function Page(requirePlatformOperatorSession: () => Promise<void>) {\n  await requirePlatformOperatorSession();\n  return null;\n}\n`,
    );

    expect(problems).not.toEqual([]);
    expect(problems.join('\n')).toContain('not in lib/platform/operator-portal.server.ts');
  });

  it('refuses a fence that is not the first statement', () => {
    expect(
      pageFixture(
        `${IMPORT}export default async function Page() {\n  const x = 1;\n  await requirePlatformOperatorSession();\n  return x;\n}\n`,
      ),
    ).toContain('the first statement of the page component is not a call');
  });

  it('refuses a conditional fence', () => {
    expect(
      pageFixture(
        `${IMPORT}export default async function Page() {\n  if (process.env.X) await requirePlatformOperatorSession();\n  return null;\n}\n`,
      ),
    ).toContain('the first statement of the page component is not a call');
  });

  it('refuses a fence whose failure is swallowed by try/catch', () => {
    expect(
      pageFixture(
        `${IMPORT}export default async function Page() {\n  try {\n    await requirePlatformOperatorSession();\n  } catch {}\n  return null;\n}\n`,
      ),
    ).toContain('the first statement of the page component is not a call');
  });

  it('refuses a fence that is called but not awaited', () => {
    expect(
      pageFixture(
        `${IMPORT}export default async function Page() {\n  requirePlatformOperatorSession();\n  return null;\n}\n`,
      ),
    ).toContain('the first statement is not awaited');
  });

  it('refuses a different function that merely returns the fence', () => {
    const problems = pageFixture(
      `${IMPORT}async function guard() {\n  return requirePlatformOperatorSession();\n}\nexport default async function Page() {\n  await guard();\n  return null;\n}\n`,
    );

    expect(problems.join('\n')).toContain('calls "guard"');
  });
});
