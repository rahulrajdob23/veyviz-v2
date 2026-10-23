import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const nodeRequire = createRequire(import.meta.url);

/**
 * The one TypeScript-in-vm loader for every mobile contract test. `fileName` is
 * resolved relative to this file (apps/mobile/src/services).
 *
 * Options exist only because real test files needed them:
 *   requireOverrides - stand a fake in for a bare specifier (expo-crypto, react-native)
 *   env              - what the module sees as process.env
 *   globals          - extra context globals a specific module reads
 * A fresh call gets a fresh module cache, so calling it inside each test keeps
 * module-level state isolated between tests.
 */
export function loadServiceModule(fileName, options = {}) {
  const { requireOverrides = {}, env = {}, globals = {}, cache = new Map() } = options;
  const resolvedPath = path.resolve(currentDir, fileName);
  if (cache.has(resolvedPath)) return cache.get(resolvedPath).exports;
  const compiled = ts.transpileModule(fs.readFileSync(resolvedPath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: resolvedPath,
  }).outputText;
  const module = { exports: {} };
  cache.set(resolvedPath, module);
  const localRequire = (specifier) => {
    if (!specifier.startsWith('.')) {
      return Object.prototype.hasOwnProperty.call(requireOverrides, specifier)
        ? requireOverrides[specifier]
        : nodeRequire(specifier);
    }
    const candidate = path.resolve(path.dirname(resolvedPath), specifier);
    const source = [candidate, `${candidate}.ts`, `${candidate}.tsx`, path.join(candidate, 'index.ts')]
      .find((entry) => fs.existsSync(entry) && fs.statSync(entry).isFile());
    if (!source) throw new Error(`Contract module not found: ${specifier}`);
    return loadServiceModule(path.relative(currentDir, source), { ...options, cache });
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
    DOMException,
    Response,
    fetch,
    process: { env },
    // Looked up on each call rather than captured, so a test that installs fake timers
    // reaches the module under test instead of only the test file.
    setTimeout: (...args) => globalThis.setTimeout(...args),
    clearTimeout: (...args) => globalThis.clearTimeout(...args),
    ...globals,
  });
  vm.runInContext(compiled, context, { filename: resolvedPath });
  return module.exports;
}
