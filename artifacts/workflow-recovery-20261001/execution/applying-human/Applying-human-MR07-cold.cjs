'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), c = require('./Applying-human-common.cjs');
async function run(input) {
  const receipt = { kind: 'MR07-applying-genuine-human-independent-cold', at: new Date().toISOString(), completed: false, familyAccepted: false, auth: [], authenticationFlows: 0, sameSelected: c.selected, cleanup: [] }; let browser, session;
  try { assert(input.callbackProof?.sessionFromNativeCallback); const { chromium } = require(path.join(c.root, 'apps/web/node_modules/@playwright/test')); browser = await chromium.launch({ headless: true, args: ['--disable-dev-shm-usage'] }); session = await require('./Applying-human-auth.cjs').resumeGenuineSession({ browser, human: input.human, webUrl: input.webUrl, keycloakBase: input.keycloakBase, nextAuthSecret: input.nextAuthSecret, authRedisUrl: input.authRedisUrl, receipt, storageState: input.storageState, callbackProof: input.callbackProof }); await require('./Applying-human-MR07-browser.cjs').run({ session, http: { webUrl: input.webUrl }, receipt, cold: true }); receipt.completed = true; }
  catch (error) { receipt.error = c.publicError(error); process.exitCode = 1; }
  finally { for (const [name, close] of [['context', () => session?.context.close()], ['browser', () => browser?.close()]]) try { await close(); receipt.cleanup.push({ name, pass: true }); } catch (error) { receipt.cleanup.push({ name, pass: false, ...c.publicError(error) }); process.exitCode = 1; } const file = c.save('MR07-cold', receipt); console.log(JSON.stringify({ artifact: file, completed: receipt.completed, error: receipt.error, cleanupPassed: receipt.cleanup.every(value => value.pass) })); }
}
if (require.main === module) { assert(process.send, 'private IPC cold input required'); process.once('message', input => run(input).catch(error => { console.log(JSON.stringify(c.publicError(error))); process.exitCode = 1; })); }
module.exports = { run };
