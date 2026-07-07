import fs from 'node:fs/promises';
import path from 'node:path';
import ts from 'typescript';

const cwd = process.cwd();
const BASE_EN_PATH = path.resolve(cwd, 'apps/web/i18n/messages/en.json');
const BASE_AR_PATH = path.resolve(cwd, 'apps/web/i18n/messages/ar.json');
const LNPR_MESSAGES_PATH = path.resolve(cwd, 'apps/web/i18n/messages/lnpr.ts');
const BASE_NAMESPACES = ['common', 'navigation', 'shell', 'auth', 'forensics', 'reports'];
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

function collectMissingKeys(source, target, label) {
  const sourceKeys = flattenMessages(source);
  const targetKeys = flattenMessages(target);

  return [...sourceKeys]
    .filter((key) => !targetKeys.has(key))
    .sort()
    .map((key) => `${label}: missing Arabic key "${key}"`);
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

async function loadLnprMessages() {
  const sourceText = await fs.readFile(LNPR_MESSAGES_PATH, 'utf8');
  const outputText = ts.transpileModule(sourceText, {
    compilerOptions: {
      module: ts.ModuleKind.ES2022,
      target: ts.ScriptTarget.ES2022,
    },
    fileName: LNPR_MESSAGES_PATH,
  }).outputText;
  const moduleUrl = `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`;
  const imported = await import(moduleUrl);
  return imported.LNPR_MESSAGES;
}

async function main() {
  const [baseEn, baseAr, lnprMessages] = await Promise.all([
    readJson(BASE_EN_PATH),
    readJson(BASE_AR_PATH),
    loadLnprMessages(),
  ]);

  const issues = [];

  for (const namespace of BASE_NAMESPACES) {
    issues.push(
      ...collectMissingKeys(
        baseEn[namespace] ?? {},
        baseAr[namespace] ?? {},
        `base namespace "${namespace}"`,
      ),
    );
    issues.push(
      ...collectMojibake(baseAr[namespace] ?? {}, `base namespace "${namespace}"`),
    );
  }

  issues.push(
    ...collectMissingKeys(
      lnprMessages.en?.lnpr ?? {},
      lnprMessages.ar?.lnpr ?? {},
      'LNPR messages',
    ),
  );
  issues.push(...collectMojibake(lnprMessages.ar?.lnpr ?? {}, 'LNPR messages'));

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
