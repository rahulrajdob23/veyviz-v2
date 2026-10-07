'use strict';
// Class metadata only: no instances, application, service connection, or graph import.
require('reflect-metadata');
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), root = path.resolve(__dirname, '../../../..');
const callerPath = path.join(root, 'services/topology/dist/services/policy-audit.service.js'), controllerPath = path.join(root, 'services/policy-audit/dist/policy-audit.controller.js');
const caller = fs.readFileSync(callerPath, 'utf8').match(/record\(input\)\s*\{\s*return this\.send\('([^']+)'/)[1];
const C = require(controllerPath).PolicyAuditController, constants = require('@nestjs/microservices/constants');
const patterns = Object.getOwnPropertyNames(C.prototype).filter(name => name !== 'constructor').flatMap(name => Reflect.getMetadata(constants.PATTERN_METADATA, C.prototype[name]) ?? []).map(pattern => pattern.cmd);
assert.equal(caller, 'policy-audit.record'); assert(patterns.includes(caller)); assert(patterns.includes('iam.audit.record'));
const pinned = require('./C06-C07-C05-C08-image06-run01.state.json').image05PolicyAudit.physicalDependencies.find(row => row.path === 'services/policy-audit/dist/policy-audit.controller.js');
assert(pinned); assert.equal(crypto.createHash('sha256').update(fs.readFileSync(controllerPath)).digest('hex'), pinned.sha256);
console.log(JSON.stringify({ caller, patterns, actualControllerPinMatched: true, callerCovered: true, servicesConstructed: 0, connections: 0, familyAccepted: false }));
