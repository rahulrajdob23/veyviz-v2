import fs from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import ts from 'typescript';

const cwd = process.cwd();
const inputFiles = process.argv.slice(2);

/**
 * WITH NO ARGUMENTS THIS SCANS EVERY UI FILE, and it used to scan four.
 *
 * The list below is what `DEFAULT_FILES` held. `pnpm run check:i18n` calls this script with no
 * arguments, so for as long as that list stood, the whole-repository gate examined FOUR FILES and
 * exited 0 — while 488 hardcoded strings sat across 21 other screens, outside its view, passing
 * every commit. Measured on 2026-08-21 by pointing the same script at all 96 UI files.
 *
 * That was not a small gap. A hardcoded string CANNOT be translated, so every one of those 488 was
 * English-only for an Arabic customer, permanently, and the Arabic gate could not see them either
 * because there was no key to be missing. The two i18n gates together reported a healthy product.
 *
 * Discovering the files is therefore the gate rather than a convenience. `lint-staged` still passes
 * explicit paths for the fast pre-commit path — `inputFiles.length > 0` also switches on the
 * staged-lines filter below, so a commit is judged only on the lines it adds — but the unargumented
 * run, which is the one CI and `check:i18n` use, now looks everywhere.
 */
async function discoverUiFiles(directory, found = []) {
  let entries;
  try {
    entries = await fs.readdir(directory, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (
        EXCLUDED_PATH_PATTERNS.some((pattern) =>
          `${path.sep}${entry.name}${path.sep}`.includes(pattern),
        )
      ) {
        continue;
      }
      await discoverUiFiles(full, found);
      continue;
    }
    if (!/\.(tsx|jsx)$/u.test(entry.name)) continue;
    const relative = path.relative(cwd, full);
    if (isUiFile(relative)) found.push(relative);
  }
  return found;
}

const UI_ROOT_PATTERNS = [
  `${path.sep}apps${path.sep}web${path.sep}app${path.sep}`,
  `${path.sep}apps${path.sep}web${path.sep}components${path.sep}`,
];

const EXCLUDED_PATH_PATTERNS = [
  `${path.sep}node_modules${path.sep}`,
  `${path.sep}.next${path.sep}`,
  `${path.sep}dist${path.sep}`,
  `${path.sep}components${path.sep}ui${path.sep}`,
  `${path.sep}i18n${path.sep}`,
  '.spec.',
  '.test.',
];

const ATTRIBUTE_NAMES = new Set([
  'placeholder',
  'title',
  'aria-label',
  'aria-description',
  'label',
  'description',
  'alt',
]);

const TOAST_PROPERTY_NAMES = new Set(['title', 'description', 'message']);

function isUiFile(filePath) {
  const normalized = path.resolve(filePath);
  return (
    UI_ROOT_PATTERNS.some((pattern) => normalized.includes(pattern)) &&
    !EXCLUDED_PATH_PATTERNS.some((pattern) => normalized.includes(pattern))
  );
}

function hasHumanText(value) {
  return /[A-Za-z\u0600-\u06FF]/u.test(value);
}

function isTechnicalLiteral(value) {
  const trimmed = value.trim();
  if (!trimmed) return true;

  return (
    /^(rtsp|https?|wss?):\/\//iu.test(trimmed) ||
    /^\{.*\}$/u.test(trimmed) ||
    /^[A-Z0-9_.-]+$/u.test(trimmed) ||
    /^[a-z0-9_.-]+$/u.test(trimmed)
  );
}

function normalizeText(value) {
  return value.replace(/\s+/gu, ' ').trim();
}

function isIgnored(sourceText, sourceFile, position) {
  const { line } = sourceFile.getLineAndCharacterOfPosition(position);
  const lines = sourceText.split(/\r?\n/u);
  return lines[line - 1]?.includes('i18n-check-ignore') ?? false;
}

function getCallName(node) {
  if (ts.isIdentifier(node.expression)) {
    return node.expression.text;
  }
  if (ts.isPropertyAccessExpression(node.expression)) {
    return node.expression.name.text;
  }
  return null;
}

function pushViolation(violations, sourceFile, node, message) {
  const { line, character } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
  violations.push({
    file: sourceFile.fileName,
    line: line + 1,
    column: character + 1,
    message,
  });
}

function parseUnifiedDiffAddedLines(diffText) {
  const changedLines = new Set();

  for (const line of diffText.split(/\r?\n/u)) {
    const match = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/u.exec(line);
    if (!match) continue;

    const start = Number(match[1]);
    const count = match[2] === undefined ? 1 : Number(match[2]);
    for (let offset = 0; offset < count; offset += 1) {
      changedLines.add(start + offset);
    }
  }

  return changedLines;
}

function getStagedAddedLines(filePath) {
  try {
    const diffText = execFileSync('git', ['diff', '--cached', '--unified=0', '--', filePath], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });

    if (!diffText.trim()) {
      return null;
    }

    return parseUnifiedDiffAddedLines(diffText);
  } catch {
    return null;
  }
}

function collectFromToastArgument(argument, sourceText, sourceFile, violations) {
  if (!ts.isObjectLiteralExpression(argument)) {
    return;
  }

  for (const property of argument.properties) {
    if (!ts.isPropertyAssignment(property)) continue;
    const key = property.name.getText(sourceFile).replace(/['"]/gu, '');
    if (!TOAST_PROPERTY_NAMES.has(key)) continue;

    const initializer = property.initializer;
    if (
      (ts.isStringLiteral(initializer) || ts.isNoSubstitutionTemplateLiteral(initializer)) &&
      hasHumanText(initializer.text) &&
      !isTechnicalLiteral(initializer.text) &&
      !isIgnored(sourceText, sourceFile, initializer.getStart(sourceFile))
    ) {
      pushViolation(
        violations,
        sourceFile,
        initializer,
        `Hardcoded toast ${key} string: "${normalizeText(initializer.text)}"`,
      );
    }

    if (ts.isConditionalExpression(initializer)) {
      for (const branch of [initializer.whenTrue, initializer.whenFalse]) {
        if (
          (ts.isStringLiteral(branch) || ts.isNoSubstitutionTemplateLiteral(branch)) &&
          hasHumanText(branch.text) &&
          !isTechnicalLiteral(branch.text) &&
          !isIgnored(sourceText, sourceFile, branch.getStart(sourceFile))
        ) {
          pushViolation(
            violations,
            sourceFile,
            branch,
            `Hardcoded toast ${key} string: "${normalizeText(branch.text)}"`,
          );
        }
      }
    }
  }
}

function collectViolations(sourceText, sourceFile) {
  const violations = [];

  function visit(node) {
    if (ts.isJsxText(node)) {
      const text = normalizeText(node.getText(sourceFile));
      if (
        text &&
        hasHumanText(text) &&
        !isTechnicalLiteral(text) &&
        !isIgnored(sourceText, sourceFile, node.getStart(sourceFile))
      ) {
        pushViolation(violations, sourceFile, node, `Hardcoded JSX text: "${text}"`);
      }
    }

    if (ts.isJsxAttribute(node) && node.initializer && ATTRIBUTE_NAMES.has(node.name.text)) {
      const initializer = node.initializer;
      if (
        ts.isStringLiteral(initializer) &&
        hasHumanText(initializer.text) &&
        !isTechnicalLiteral(initializer.text) &&
        !isIgnored(sourceText, sourceFile, initializer.getStart(sourceFile))
      ) {
        pushViolation(
          violations,
          sourceFile,
          initializer,
          `Hardcoded ${node.name.text} string: "${normalizeText(initializer.text)}"`,
        );
      }
    }

    if (ts.isCallExpression(node)) {
      const callName = getCallName(node);
      if (callName === 'toast') {
        for (const argument of node.arguments) {
          collectFromToastArgument(argument, sourceText, sourceFile, violations);
        }
      }

      if ((callName === 'alert' || callName === 'confirm') && node.arguments.length > 0) {
        const [firstArg] = node.arguments;
        if (
          (ts.isStringLiteral(firstArg) || ts.isNoSubstitutionTemplateLiteral(firstArg)) &&
          hasHumanText(firstArg.text) &&
          !isTechnicalLiteral(firstArg.text) &&
          !isIgnored(sourceText, sourceFile, firstArg.getStart(sourceFile))
        ) {
          pushViolation(
            violations,
            sourceFile,
            firstArg,
            `Hardcoded window.${callName} string: "${normalizeText(firstArg.text)}"`,
          );
        }
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return violations;
}

async function main() {
  const candidates =
    inputFiles.length > 0
      ? inputFiles
      : [
          ...(await discoverUiFiles(path.join(cwd, 'apps', 'web', 'app'))),
          ...(await discoverUiFiles(path.join(cwd, 'apps', 'web', 'components'))),
        ];
  const files = [];

  for (const filePath of candidates) {
    const absolutePath = path.resolve(cwd, filePath);
    try {
      const stats = await fs.stat(absolutePath);
      if (stats.isFile() && isUiFile(filePath)) {
        files.push(filePath);
      }
    } catch {
      // Ignore missing optional targets.
    }
  }

  if (files.length === 0) {
    return;
  }

  const violations = [];
  for (const filePath of files) {
    const absolutePath = path.resolve(cwd, filePath);
    const stagedAddedLines = inputFiles.length > 0 ? getStagedAddedLines(filePath) : null;
    const sourceText = await fs.readFile(absolutePath, 'utf8');
    const scriptKind =
      absolutePath.endsWith('.tsx') || absolutePath.endsWith('.jsx')
        ? ts.ScriptKind.TSX
        : ts.ScriptKind.TS;
    const sourceFile = ts.createSourceFile(
      absolutePath,
      sourceText,
      ts.ScriptTarget.Latest,
      true,
      scriptKind,
    );

    const fileViolations = collectViolations(sourceText, sourceFile);
    violations.push(
      ...(stagedAddedLines
        ? fileViolations.filter((violation) => stagedAddedLines.has(violation.line))
        : fileViolations),
    );
  }

  if (violations.length === 0) {
    return;
  }

  const output = violations
    .map(
      (violation) =>
        `${path.relative(cwd, violation.file)}:${violation.line}:${violation.column} ${violation.message}`,
    )
    .join('\n');

  console.error(
    [
      'Hardcoded user-facing UI strings detected in changed files.',
      'Route them through next-intl catalogs or annotate the line with `i18n-check-ignore` if the literal is intentionally technical.',
      output,
    ].join('\n\n'),
  );
  process.exitCode = 1;
}

await main();
