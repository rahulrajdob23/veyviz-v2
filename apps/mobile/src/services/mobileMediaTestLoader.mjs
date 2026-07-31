import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const nodeRequire = createRequire(import.meta.url);

export function loadServiceModule(fileName, cache = new Map()) {
  const resolvedPath = path.resolve(currentDir, fileName);
  if (cache.has(resolvedPath)) return cache.get(resolvedPath).exports;
  const compiled = ts.transpileModule(fs.readFileSync(resolvedPath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: resolvedPath,
  }).outputText;
  const module = { exports: {} };
  cache.set(resolvedPath, module);
  const localRequire = (specifier) => {
    if (!specifier.startsWith('.')) return nodeRequire(specifier);
    const candidate = path.resolve(path.dirname(resolvedPath), specifier);
    const source = fs.existsSync(candidate) ? candidate : `${candidate}.ts`;
    return loadServiceModule(path.relative(currentDir, source), cache);
  };
  const context = vm.createContext({
    module,
    exports: module.exports,
    require: localRequire,
    console,
    Date,
    URL,
    AbortController,
    AbortSignal,
    process: { env: {} },
    // Looked up on each call rather than captured, so a test that installs fake timers
    // reaches the module under test instead of only the test file.
    setTimeout: (...args) => globalThis.setTimeout(...args),
    clearTimeout: (...args) => globalThis.clearTimeout(...args),
  });
  vm.runInContext(compiled, context, { filename: resolvedPath });
  return module.exports;
}
