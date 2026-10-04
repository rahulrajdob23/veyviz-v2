'use strict';
const inheritedToken = process.env.INTERNAL_SERVICE_TOKEN;
const c = require('./LP06-common.cjs'), { r, assert } = c;
assert.ok(inheritedToken, 'inherited owned internal credential');
process.env.INTERNAL_SERVICE_TOKEN = inheritedToken;
const manifest = JSON.parse(c.fs.readFileSync(process.argv[2], 'utf8'));
const mode = process.argv[3];
let conn, owner, dispatcher;
async function close() {
  owner?.authority.onModuleDestroy(); owner?.materializer.onModuleDestroy(); dispatcher?.onModuleDestroy();
  await owner?.authority.alertsClient.close(); await dispatcher?.analyticsClient.close();
  await conn?.close();
}
async function main() {
  c.verifyPins(manifest.pins);
  conn = await r.connection(manifest.fixture.dbName);
  owner = r.lprOwner(await require('./LP06-native-model-init.cjs').models(conn));
  if (mode === 'crash') {
    const nativeClaim = owner.authority.claimDecisionEffect.bind(owner.authority);
    owner.authority.claimDecisionEffect = async (...args) => {
      const claimId = await nativeClaim(...args);
      if (claimId && args[0] === manifest.fixture.tenantId && args[2] === manifest.fixture.actionId) {
        process.send({ stage: 'native_claim_committed', claimId, pid: process.pid });
        // Fault barrier only AFTER native Mongo CAS and BEFORE the remote effect.
        await new Promise(() => {});
      }
      return claimId;
    };
  } else {
    assert.equal(mode, 'restart');
    const { LprAnalyticsSummaryDispatcher } = r.product('lpr', 'domains/lpr-analytics-summary.dispatcher');
    dispatcher = new LprAnalyticsSummaryDispatcher(owner.outbox);
  }
  const loaded = c.pins();
  for (const [file, digest] of Object.entries(loaded)) assert.equal(manifest.pins[file], digest, 'frozen loaded dependency:' + file);
  owner.authority.onModuleInit(); dispatcher?.onModuleInit();
  process.send({ stage: 'native_pollers_started', mode, pid: process.pid, memory: process.memoryUsage() });
}
process.on('message', async message => {
  if (message?.stage !== 'shutdown' || mode !== 'restart') return;
  try { await close(); process.disconnect(); } catch (error) { process.send({ stage: 'worker_error', error: r.safeError(error) }); process.exitCode = 1; }
});
main().catch(async error => { process.send?.({ stage: 'worker_error', error: r.safeError(error) }); process.exitCode = 1; await close(); process.disconnect?.(); });
