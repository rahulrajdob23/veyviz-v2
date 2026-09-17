import fs from 'node:fs/promises';
import path from 'node:path';
import ts from 'typescript';
import { GRANDFATHERED_MISSING_ARABIC_KEYS } from './grandfathered-arabic-keys.mjs';

const cwd = process.cwd();
const MESSAGES_DIR = path.resolve(cwd, 'apps/web/i18n/messages');
const BASE_EN_PATH = path.join(MESSAGES_DIR, 'en.json');
const BASE_AR_PATH = path.join(MESSAGES_DIR, 'ar.json');
const REQUEST_CONFIG_PATH = path.resolve(cwd, 'apps/web/i18n/request.ts');

/**
 * Nothing is listed in this file.
 *
 * The base catalogs are compared WHOLE — `en.json` against `ar.json`, every namespace. A
 * hand-listed subset was the second fail-open here: six namespaces were named while `en.json`
 * carries twelve, so four missing Arabic keys under `settings.serviceClients.toasts` passed
 * unnoticed. `request.ts` merges the whole file; the gate compares the whole file.
 *
 * The area modules are read out of `apps/web/i18n/request.ts`, the file that decides what the
 * running app loads — that was the first fail-open, a list naming `lnpr` while ten modules loaded.
 *
 * The one remaining list is the grandfathered-key manifest, which is imported, pinned by a test,
 * and is an exemption rather than a scope.
 */
const MOJIBAKE_PATTERN = /(Ã|Â|Ð|Ñ|Ø|Ù|â€¢|ï»¿|�)/u;

function flattenMessages(value, prefix = '', keys = new Set()) {
  if (Array.isArray(value)) {
    value.forEach((entry, index) => {
      flattenMessages(entry, `${prefix}[${index}]`, keys);
    });
    return keys;
  }

  if (value && typeof value === 'object') {
    for (const [key, nested] of Object.entries(value)) {
      const nextPrefix = prefix ? `${prefix}.${key}` : key;
      flattenMessages(nested, nextPrefix, keys);
    }
    return keys;
  }

  if (prefix) {
    keys.add(prefix);
  }

  return keys;
}

function missingKeys(source, target) {
  const targetKeys = flattenMessages(target);
  return [...flattenMessages(source)].filter((key) => !targetKeys.has(key)).sort();
}

function collectMojibake(value, prefix = '', issues = []) {
  if (Array.isArray(value)) {
    value.forEach((entry, index) => collectMojibake(entry, `${prefix}[${index}]`, issues));
    return issues;
  }

  if (value && typeof value === 'object') {
    for (const [key, nested] of Object.entries(value)) {
      const nextPrefix = prefix ? `${prefix}.${key}` : key;
      collectMojibake(nested, nextPrefix, issues);
    }
    return issues;
  }

  if (typeof value === 'string' && MOJIBAKE_PATTERN.test(value)) {
    issues.push(`mojibake-like text at "${prefix}"`);
  }

  return issues;
}

async function readJson(filePath) {
  return JSON.parse(await fs.readFile(filePath, 'utf8'));
}

async function loadMessagesModule({ filePath, exportName }) {
  const sourceText = await fs.readFile(filePath, 'utf8');
  const outputText = ts.transpileModule(sourceText, {
    compilerOptions: {
      module: ts.ModuleKind.ES2022,
      target: ts.ScriptTarget.ES2022,
    },
    fileName: filePath,
  }).outputText;
  const moduleUrl = `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`;
  // `transpileModule` does not resolve imports, so a barrel that re-exports its neighbours throws
  // here. Caught and reported rather than crashing the run: a module the checker cannot load is a
  // module it cannot check, and that has to be visible.
  try {
    const imported = await import(moduleUrl);
    return { value: imported[exportName] };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * The compiler options `request.ts` is resolved under, taken from the web app's own tsconfig so
 * the `@/*` mapping and `baseUrl` are whatever the app actually compiles with.
 *
 * A fixture tree with no tsconfig falls back to the same mapping, which is the one thing this
 * resolver needs.
 */
function resolveCompilerOptions() {
  const configPath = path.resolve(cwd, 'apps/web/tsconfig.json');
  const fallback = {
    baseUrl: path.resolve(cwd, 'apps/web'),
    paths: { '@/*': ['./*'] },
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowJs: true,
    resolveJsonModule: true,
  };

  const read = ts.readConfigFile(configPath, ts.sys.readFile);
  if (read.error || !read.config) return fallback;

  const parsed = ts.parseJsonConfigFileContent(
    read.config,
    ts.sys,
    path.dirname(configPath),
    undefined,
    configPath,
  );
  return { ...fallback, ...parsed.options };
}

/**
 * Every message module `request.ts` imports, in source order.
 *
 * **Targets are found by resolving the specifier, not by matching its text.** A pattern like
 * `^@/i18n/messages/<name>$` ignores `./messages/dashboard` and a barrel `@/i18n/messages`, and
 * it ignored them in silence — as long as some other import kept the count non-zero, an area
 * dropped out of the gate with nothing said. Resolution answers the only question that matters:
 * does this import land on a file under `messages/`?
 *
 * **Unrecognised forms fail; they are not skipped.** A default import used to be dropped the same
 * silent way. A parser that cannot read the file it polices must say so.
 *
 * `import { X as Y }` reads the EXPORTED name (`propertyName`), not the local alias — reading the
 * alias made a perfectly valid rename fail. Per-specifier `type` imports are skipped: they carry
 * no runtime messages.
 */
async function discoverMessageModules() {
  const sourceText = await fs.readFile(REQUEST_CONFIG_PATH, 'utf8');
  const sourceFile = ts.createSourceFile(
    REQUEST_CONFIG_PATH,
    sourceText,
    ts.ScriptTarget.ES2022,
    true,
  );
  const compilerOptions = resolveCompilerOptions();
  const modules = [];
  const issues = [];

  /** The resolved file if the specifier lands under `messages/`, otherwise null. */
  const resolveMessagesTarget = (specifier) => {
    const resolved = ts.resolveModuleName(specifier, REQUEST_CONFIG_PATH, compilerOptions, ts.sys)
      .resolvedModule?.resolvedFileName;
    if (!resolved) return null;
    const absolute = path.resolve(resolved);
    if (path.relative(MESSAGES_DIR, absolute).startsWith('..')) return null;
    // en.json / ar.json are the base catalogs; they are compared whole, not loaded as modules.
    if (absolute.endsWith('.json')) return null;
    return absolute;
  };

  const push = (filePath, exportName) => {
    const name = path.basename(filePath).replace(/\.[cm]?[jt]sx?$/u, '');
    modules.push({ name, exportName, filePath, label: `"${name}" messages` });
  };

  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteralLike(statement.moduleSpecifier)) {
      continue;
    }
    const specifier = statement.moduleSpecifier.text;
    const filePath = resolveMessagesTarget(specifier);
    if (!filePath) continue;

    const clause = statement.importClause;

    if (!clause) {
      issues.push(`request.ts imports "${specifier}" for side effects only — it loads no messages`);
      continue;
    }
    if (clause.isTypeOnly) {
      // A type-only import contributes no runtime messages, so there is nothing to compare.
      continue;
    }

    if (clause.name) {
      push(filePath, 'default');
    }

    const bindings = clause.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        if (element.isTypeOnly) continue;
        push(filePath, (element.propertyName ?? element.name).text);
      }
    } else if (bindings) {
      issues.push(
        `request.ts imports "${specifier}" with a namespace import, which this checker cannot read — use a named or default import, or teach the checker`,
      );
    }
  }

  return { modules, issues };
}

/**
 * Reports the missing-Arabic issues for one catalog or module, honouring its exemptions.
 *
 * Shared by the base catalogs and the area modules so the grandfathering, the stale-exemption rule
 * and the wording cannot drift apart between the two callers.
 */
function reportMissingArabic(scope, label, english, arabic, issues) {
  const grandfathered = new Set(GRANDFATHERED_MISSING_ARABIC_KEYS[scope] ?? []);
  const missing = missingKeys(english, arabic);

  for (const key of missing) {
    if (grandfathered.has(key)) continue;
    issues.push(`${label}: missing Arabic key "${key}"`);
  }

  // A grandfathered key that is no longer missing must leave the manifest, or the exemption
  // outlives the defect and starts covering a future regression of the same key.
  //
  // "No longer missing" means the English key is still there and now has Arabic. A key absent from
  // BOTH sides is not fixed and not missing — it does not exist in this tree, and reporting it
  // would fail every catalog that simply does not carry that area.
  const englishKeys = flattenMessages(english);
  for (const key of grandfathered) {
    if (!englishKeys.has(key)) continue;
    if (missing.includes(key)) continue;
    issues.push(
      `${label}: "${key}" now has Arabic — remove it from tools/i18n/grandfathered-arabic-keys.mjs`,
    );
  }
}

async function main() {
  const { modules: messageModules, issues: discoveryIssues } = await discoverMessageModules();
  const [baseEn, baseAr, moduleMessages] = await Promise.all([
    readJson(BASE_EN_PATH),
    readJson(BASE_AR_PATH),
    Promise.all(messageModules.map((module) => loadMessagesModule(module))),
  ]);

  const issues = [...discoveryIssues];

  // The whole file, every namespace. `request.ts` merges all of `en.json`, so anything less is a
  // gate that reports on part of what ships.
  reportMissingArabic('base', 'base catalog', baseEn, baseAr, issues);
  issues.push(...collectMojibake(baseAr, 'base catalog'));

  if (messageModules.length === 0) {
    issues.push(
      `no message modules found in ${REQUEST_CONFIG_PATH} — the discovery above matched nothing, which would silently check nothing`,
    );
  }

  messageModules.forEach((module, index) => {
    const { value: messages, error } = moduleMessages[index];
    if (error) {
      issues.push(`${module.label}: could not be loaded from ${module.filePath} — ${error}`);
      return;
    }
    if (!messages) {
      issues.push(`${module.label}: ${module.exportName} is not exported by ${module.filePath}`);
      return;
    }

    // Whole-module comparison, not one named namespace: several modules contribute keys to more
    // than one namespace (`legal.ts` writes `settings`, `shell` and `legal`), and a namespace
    // filter silently skipped the rest. An Arabic-only overrides module (`drawing.ts` supplies
    // Arabic for English that lives in en.json) has no English side and correctly reports nothing.
    reportMissingArabic(module.name, module.label, messages.en ?? {}, messages.ar ?? {}, issues);
    issues.push(...collectMojibake(messages.ar ?? {}, module.label));
  });

  // Deliberately NOT checked: an exemption naming a module `request.ts` no longer loads. That
  // module's keys are gone with it, so the entry covers nothing, and a rename re-checks the new
  // module with zero exemptions — the five IAM gaps would surface immediately. A rule for it only
  // produced false failures in trees that load a different set of modules.

  if (issues.length === 0) {
    return;
  }

  console.error(
    [
      'Arabic locale validation failed.',
      'Fix missing Arabic keys or mojibake-like text before merging.',
      ...issues.map((issue) => `- ${issue}`),
    ].join('\n'),
  );
  process.exitCode = 1;
}

await main();
