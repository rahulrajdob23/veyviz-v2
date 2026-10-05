'use strict';
// Reuse the existing scanner without overwriting the operator's original manifest.
const fs = require('node:fs'), path = require('node:path'), Module = require('node:module');
const filename = path.join(__dirname, 'prepare-git-checkpoint.cjs');
let source = fs.readFileSync(filename, 'utf8');
source = source.replaceAll('git-checkpoint-paths.nul', 'preservation-checkpoint-20261005-paths.nul').replaceAll('git-checkpoint-manifest.json', 'preservation-checkpoint-20261005-manifest.json');
source = source.replace("'e2e-db-mongo'", "'e2e-db-mongo','.r17-native-prep','private','secrets','credentials'");
const originalManifest = 'artifacts/workflow-recovery-20261001/execution/baseline/git-checkpoint-manifest.json';
source = source.replace('const selected=[...files].sort();', `files.delete(${JSON.stringify(originalManifest)}); const selected=[...files].filter(rel=>fs.existsSync(path.join(root,rel))).sort();`);
const child = new Module(filename, module); child.filename = filename; child.paths = Module._nodeModulePaths(__dirname); child._compile(source, filename);
