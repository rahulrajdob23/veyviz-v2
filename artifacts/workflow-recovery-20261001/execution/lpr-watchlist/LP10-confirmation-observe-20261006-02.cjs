'use strict';
// Observe real browser traffic only; response/header mocks and fresh requests are absent.
const { createHash, randomUUID } = require('node:crypto'), fs = require('node:fs'), path = require('node:path');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const scrub = value => String(value).replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[private JWT omitted]');
async function bounded(promise, ms) { let timer; try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('LP10_observed_response_timeout')), ms); })]); } finally { clearTimeout(timer); } }
async function confirmation(input) {
  const { session, visitId, proof, onState: parentOnState = () => {} } = input, page = session.page;
  const detail = { visitId, label: input.label, at: new Date().toISOString(), requests: [], responses: [], requestFailures: [], snapshots: [], accepted: false };
  const ownFile = path.join(__dirname, 'LP10-confirmation-observed-' + Date.now() + '-' + randomUUID() + '.json'); detail.artifact = path.relative(path.resolve(__dirname, '../../../..'), ownFile).replaceAll(String.fromCharCode(92), '/'); fs.writeFileSync(ownFile, JSON.stringify(detail, null, 2) + '\n', { flag: 'wx' }); const onState = () => { fs.writeFileSync(ownFile, JSON.stringify(detail, null, 2) + '\n'); parentOnState(); };
  proof.confirmationDiagnostics ??= []; proof.confirmationDiagnostics.push(detail); const pending = [];
  const relevant = url => { try { const pathname = new URL(url).pathname, base = '/web-api/lpr/visit-sessions/' + encodeURIComponent(visitId); return pathname === base || pathname === base + '/decision'; } catch { return false; } };
  const capture = async phase => {
    try {
      const dialog = page.getByRole('dialog', { name: 'Confirm visit decision', exact: true });
      detail.snapshots.push({ phase, at: new Date().toISOString(), dialogVisible: await dialog.isVisible(), dialogText: await dialog.innerText({ timeout: 1000 }).then(text => scrub(text).slice(0, 16384), () => null), bodyText: await page.locator('body').innerText({ timeout: 1000 }).then(text => scrub(text).slice(0, 24000), () => null), focus: await page.evaluate(() => ({ tag: document.activeElement?.tagName, bodyFocused: document.activeElement === document.body, id: document.activeElement?.id, connected: document.activeElement?.isConnected })) });
    } catch (error) { detail.snapshotErrors ??= []; detail.snapshotErrors.push({ phase, error: scrub(error.message) }); }
    onState();
  };
  const request = value => {
    if (!relevant(value.url())) return; const data = value.postData();
    detail.requests.push({ at: new Date().toISOString(), url: value.url(), method: value.method(), body: data ? scrub(data).slice(0, 16384) : null }); onState();
    if (value.method() === 'POST') pending.push(capture('native-POST-sent'));
  };
  const response = value => {
    if (!relevant(value.url())) return;
    // Retain status before waiting for the body: an interrupted body read cannot erase the discriminator.
    const row = { at: new Date().toISOString(), url: value.url(), method: value.request().method(), status: value.status(), headers: Object.fromEntries(Object.entries(value.headers()).filter(([key]) => ['content-type', 'x-request-id'].includes(key.toLowerCase()))) };
    detail.responses.push(row); onState();
    pending.push((async () => {
      const bytes = await bounded((async () => { await value.finished(); return value.body(); })(), 15000), text = scrub(bytes.toString());
      row.bytes = bytes.length; row.rawSHA256 = sha(bytes);
      try { row.body = JSON.parse(text); } catch { row.body = text.slice(0, 16384); }
      onState(); await capture(row.method === 'POST' ? 'native-POST-response' : 'native-history-response');
    })().catch(error => { row.bodyReadError = scrub(error.message); onState(); }));
  };
  const failed = value => { if (relevant(value.url())) { detail.requestFailures.push({ at: new Date().toISOString(), url: value.url(), error: scrub(value.failure()?.errorText) }); onState(); } };
  page.on('request', request); page.on('response', response); page.on('requestfailed', failed); onState();
  try { await capture('before-confirmation'); const result = await require('./LP09-LP10-focus-gap-diagnostic-workflow-20261006.cjs').confirmation(input); detail.workflowCompleted = true; await capture('confirmation-completed'); return result; }
  catch (error) { detail.failure = scrub(error.message); await capture('first-error'); throw error; }
  finally { await Promise.all(pending); page.off('request', request); page.off('response', response); page.off('requestfailed', failed); onState(); }
}
module.exports = { confirmation };
