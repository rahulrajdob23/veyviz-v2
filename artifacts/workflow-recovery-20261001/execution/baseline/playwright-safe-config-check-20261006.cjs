'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const Module = require('node:module'), ts = require('typescript');
const filename = path.resolve('apps/web/playwright.shared.ts');
delete process.env.E2E_WEB_NO_SERVER;
delete process.env.NEXTAUTH_SECRET;
const source = fs.readFileSync(filename, 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true } });
const child = new Module(filename, module); child.filename = filename;
child.paths = Module._nodeModulePaths(path.dirname(filename)); child._compile(compiled.outputText, filename);
const make = child.exports.createWebServer;
assert.equal(make('test-only-default').env.NEXTAUTH_SECRET, 'test-only-default');
process.env.NEXTAUTH_SECRET = 'test-only-inherited-sentinel';
process.env.OPENROUTER_API_KEY = 'test-only-unrelated-sentinel';
const configured = make('test-only-default', { E2E_DEFAULT_TENANT: 'assigned-test-tenant' });
assert(!Object.hasOwn(configured.env, 'NEXTAUTH_SECRET'));
assert(!Object.hasOwn(configured.env, 'OPENROUTER_API_KEY'));
assert.equal(configured.env.E2E_DEFAULT_TENANT, 'assigned-test-tenant');
const plugin = path.join(path.dirname(require.resolve('playwright/package.json', { paths: [path.resolve('apps/web')] })), 'lib/plugins/webServerPlugin.js');
assert.match(fs.readFileSync(plugin, 'utf8'), /\.\.\.process\.env,[\s\S]{0,50}\.\.\.this\._options\.env/);
console.log(JSON.stringify({ passed: true, installedNativeEnvironmentInheritance: true,
  defaultTestSecretPreserved: true, inheritedSecretNotSerialized: true, unrelatedCredentialNotSerialized: true,
  explicitTenantOverridePreserved: true, serverLaunches: 0, browserLaunches: 0 }));
