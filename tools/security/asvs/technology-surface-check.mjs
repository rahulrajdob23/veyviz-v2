#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
);
const evidencePath = path.join(
  repoRoot,
  'docs',
  'security',
  'asvs',
  'v5.0.0-L2',
  'evidence',
  'technology-surface-check.json',
);

const ignoredDirectories = new Set([
  '.git',
  'node_modules',
  '.next',
  'dist',
  'build',
  'coverage',
  'playwright-report',
  'test-results',
  '.turbo',
]);

function walk(relativeDirectory, collected = []) {
  const absoluteDirectory = path.join(repoRoot, relativeDirectory);
  if (!fs.existsSync(absoluteDirectory)) {
    return collected;
  }

  for (const entry of fs.readdirSync(absoluteDirectory, { withFileTypes: true })) {
    const relativePath = path.join(relativeDirectory, entry.name);
    if (entry.isDirectory()) {
      if (!ignoredDirectories.has(entry.name)) {
        walk(relativePath, collected);
      }
      continue;
    }
    collected.push(relativePath.replace(/\\/g, '/'));
  }
  return collected;
}

function scanFiles(roots, extraFiles = []) {
  const files = [...new Set([...roots.flatMap((root) => walk(root)), ...extraFiles])]
    .filter((relativePath) => fs.existsSync(path.join(repoRoot, relativePath)))
    .sort();
  const fileTexts = new Map();
  for (const relativePath of files) {
    const absolutePath = path.join(repoRoot, relativePath);
    try {
      fileTexts.set(relativePath, fs.readFileSync(absolutePath, 'utf8'));
    } catch {
      // Skip binary artifacts; only text files are relevant for this scan.
    }
  }
  return { files, fileTexts };
}

function isRuntimeSourceFile(relativePath) {
  const normalized = relativePath.replace(/\\/g, '/');
  if (
    normalized.includes('/tests/') ||
    normalized.includes('/test/') ||
    normalized.includes('/scripts/') ||
    normalized.includes('/output/') ||
    normalized.endsWith('/public/mockServiceWorker.js') ||
    normalized.endsWith('.tsbuildinfo') ||
    normalized.endsWith('.png') ||
    normalized.endsWith('.ico') ||
    normalized.endsWith('.woff') ||
    normalized.endsWith('.svg') ||
    normalized.endsWith('.map') ||
    normalized.endsWith('.pyc')
  ) {
    return false;
  }
  return true;
}

function findSimpleMatches(fileTexts, patterns) {
  const matches = [];
  for (const [relativePath, content] of fileTexts.entries()) {
    const lines = content.split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      for (const pattern of patterns) {
        if (line.includes(pattern)) {
          matches.push({
            file: relativePath,
            line: index + 1,
            pattern,
          });
        }
      }
    }
  }
  return matches;
}

function countFilesByExtension(files) {
  const counts = {};
  for (const relativePath of files) {
    const extension = path.extname(relativePath) || path.basename(relativePath);
    counts[extension] = (counts[extension] || 0) + 1;
  }
  return counts;
}

function buildChecks(appFiles, appTexts, repoFiles, repoTexts) {
  const runtimeSourceFiles = appFiles.filter(isRuntimeSourceFile);
  const runtimeSourceTexts = new Map(
    [...appTexts.entries()].filter(([relativePath]) => isRuntimeSourceFile(relativePath)),
  );
  const nativeExtensions = [
    '.c',
    '.cc',
    '.cpp',
    '.h',
    '.hpp',
    '.rs',
    '.java',
    '.kt',
    '.scala',
    '.cs',
    '.php',
    '.rb',
    '.go',
  ];
  const xmlExtensions = ['.xml', '.xsl', '.xslt', '.wsdl'];
  const texExtensions = ['.tex'];
  const noEvalMatches = findSimpleMatches(runtimeSourceTexts, ['eval(', 'new Function(']);
  const noChildProcessMatches = findSimpleMatches(runtimeSourceTexts, [
    "from 'node:child_process'",
    'execFileSync(',
    'execSync(',
    'spawnSync(',
    'spawn(',
    'fork(',
  ]);
  const noLdapMatches = findSimpleMatches(repoTexts, ['ldap', 'LDAPS']);
  const noXPathMatches = findSimpleMatches(repoTexts, ['xpath', 'XPath', 'xslt', 'XSLT']);
  const noJndiMatches = findSimpleMatches(repoTexts, ['jndi', 'JNDI']);
  const noLatexMatches = findSimpleMatches(repoTexts, ['latex', 'LaTeX', '--shell-escape']);
  const noMemcacheMatches = findSimpleMatches(repoTexts, ['memcache', 'memcached']);
  const noPostMessageMatches = findSimpleMatches(runtimeSourceTexts, ['postMessage(']);
  const noDangerousHtmlMatches = findSimpleMatches(runtimeSourceTexts, [
    'dangerouslySetInnerHTML',
    'DOMParser',
    'contentEditable',
    'contenteditable',
  ]);
  const noDynamicRegexMatches = findSimpleMatches(runtimeSourceTexts, [
    'new RegExp(',
    'RegExp(',
  ]);
  const noFormatStringMatches = findSimpleMatches(runtimeSourceTexts, [
    'util.format(',
    'printf(',
    'sprintf(',
  ]);
  const noTemplateEngineMatches = findSimpleMatches(repoTexts, [
    'handlebars',
    'mustache',
    'nunjucks',
    'markdown-it',
    'marked',
    'remark',
    'bbcode',
  ]);

  const nativeFiles = runtimeSourceFiles.filter((file) =>
    nativeExtensions.includes(path.extname(file)),
  );
  const xmlFiles = repoFiles.filter((file) => xmlExtensions.includes(path.extname(file)));
  const texFiles = repoFiles.filter((file) => texExtensions.includes(path.extname(file)));

  return [
    {
      id: 'runtime.languages.managed',
      ok: nativeFiles.length === 0,
      message:
        nativeFiles.length === 0
          ? 'Deployable application code is implemented in managed runtimes only.'
          : 'Native or unmanaged runtime code exists in deployable components.',
      evidence: nativeFiles.length === 0 ? [] : nativeFiles,
    },
    {
      id: 'runtime.dynamic-code-exec.absent',
      ok: noEvalMatches.length === 0,
      message:
        noEvalMatches.length === 0
          ? 'No eval/new Function usage found in deployable application sources.'
          : 'Dynamic code execution patterns are present in deployable application sources.',
      evidence: noEvalMatches,
    },
    {
      id: 'runtime.os-command-exec.absent',
      ok: noChildProcessMatches.length === 0,
      message:
        noChildProcessMatches.length === 0
          ? 'No child_process or shell execution primitives found in deployable runtime sources.'
          : 'Command execution primitives exist in deployable runtime sources.',
      evidence: noChildProcessMatches,
    },
    {
      id: 'runtime.ldap.absent',
      ok: noLdapMatches.length === 0,
      message:
        noLdapMatches.length === 0
          ? 'No LDAP dependencies or integration points found in the repository.'
          : 'LDAP-related markers exist in the repository.',
      evidence: noLdapMatches,
    },
    {
      id: 'runtime.xpath.absent',
      ok: noXPathMatches.length === 0 && xmlFiles.length === 0,
      message:
        noXPathMatches.length === 0 && xmlFiles.length === 0
          ? 'No XPath/XSLT integration or XML processing assets found in the repository.'
          : 'XPath/XSLT or XML assets are present in the repository.',
      evidence: [...noXPathMatches, ...xmlFiles.map((file) => ({ file }))],
    },
    {
      id: 'runtime.jndi.absent',
      ok: noJndiMatches.length === 0,
      message:
        noJndiMatches.length === 0
          ? 'No JNDI integration points found in the repository.'
          : 'JNDI-related markers exist in the repository.',
      evidence: noJndiMatches,
    },
    {
      id: 'runtime.latex.absent',
      ok: noLatexMatches.length === 0 && texFiles.length === 0,
      message:
        noLatexMatches.length === 0 && texFiles.length === 0
          ? 'No LaTeX processor usage or TeX assets found in the repository.'
          : 'LaTeX/TeX related markers exist in the repository.',
      evidence: [...noLatexMatches, ...texFiles.map((file) => ({ file }))],
    },
    {
      id: 'runtime.memcache.absent',
      ok: noMemcacheMatches.length === 0,
      message:
        noMemcacheMatches.length === 0
          ? 'No memcache or memcached integration points found in the repository.'
          : 'Memcache or memcached related markers exist in the repository.',
      evidence: noMemcacheMatches,
    },
    {
      id: 'runtime.postmessage.absent',
      ok: noPostMessageMatches.length === 0,
      message:
        noPostMessageMatches.length === 0
          ? 'No postMessage usage found in deployable application sources.'
          : 'postMessage usage exists in deployable application sources.',
      evidence: noPostMessageMatches,
    },
    {
      id: 'runtime.dangerous-html.absent',
      ok: noDangerousHtmlMatches.length === 0,
      message:
        noDangerousHtmlMatches.length === 0
          ? 'No dangerous HTML rendering primitives found in deployable application sources.'
          : 'Dangerous HTML rendering primitives exist in deployable application sources.',
      evidence: noDangerousHtmlMatches,
    },
    {
      id: 'runtime.dynamic-regex-build.absent',
      ok: noDynamicRegexMatches.length === 0,
      message:
        noDynamicRegexMatches.length === 0
          ? 'No dynamic regular-expression builders found in deployable application sources.'
          : 'Dynamic regular-expression builders exist in deployable application sources.',
      evidence: noDynamicRegexMatches,
    },
    {
      id: 'runtime.format-string-interpreters.absent',
      ok: noFormatStringMatches.length === 0,
      message:
        noFormatStringMatches.length === 0
          ? 'No format-string interpreter primitives found in deployable application sources.'
          : 'Format-string interpreter primitives exist in deployable application sources.',
      evidence: noFormatStringMatches,
    },
    {
      id: 'runtime.template-engines.absent',
      ok: noTemplateEngineMatches.length === 0,
      message:
        noTemplateEngineMatches.length === 0
          ? 'No scriptable template or rich text markup engines are present in the repository.'
          : 'Scriptable template or markup engine markers exist in the repository.',
      evidence: noTemplateEngineMatches,
    },
  ];
}

function main() {
  const appScan = scanFiles(['apps', 'services', 'libs', 'docker'], ['package.json']);
  const repoScan = scanFiles(
    ['apps', 'services', 'libs', 'docker'],
    ['package.json', 'pnpm-lock.yaml'],
  );

  const payload = {
    generated_at_utc: new Date().toISOString(),
    tracked_app_files: appScan.files.length,
    tracked_repo_files: repoScan.files.length,
    file_extensions: countFilesByExtension(appScan.files),
    checks: buildChecks(appScan.files, appScan.fileTexts, repoScan.files, repoScan.fileTexts),
  };

  fs.mkdirSync(path.dirname(evidencePath), { recursive: true });
  fs.writeFileSync(evidencePath, `${JSON.stringify(payload, null, 2)}\n`);

  console.log(JSON.stringify(payload, null, 2));
}

main();
