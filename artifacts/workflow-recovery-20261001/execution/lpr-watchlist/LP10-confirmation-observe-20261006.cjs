'use strict';
// Diagnostic wrapper only. Actual browser traffic and DOM; no new requests, response mocks or auth.
const { createHash } = require('node:crypto');
const sha = bytes => createHash('sha256').update(bytes).digest('hex'), scrub = value => String(value).replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[private JWT omitted]');
async function confirmation(input) {
  const { session, visitId, proof, onState = () => {} } = input, page = session.page, detail = { visitId, label: input.label, at: new Date().toISOString(), requests: [], responses: [], requestFailures: [], snapshots: [], accepted: false }; proof.confirmationDiagnostics ??= []; proof.confirmationDiagnostics.push(detail); const pending = [];
  const relevant = url => { try { const pathname = new URL(url).pathname; return pathname === '/web-api/lpr/visit-sessions/' + encodeURIComponent(visitId) || pathname === '/web-api/lpr/visit-sessions/' + encodeURIComponent(visitId) + '/decision'; } catch { return false; } };
  const request = value => { if (!relevant(value.url())) return; const data = value.postData(); detail.requests.push({ url: value.url(), method: value.method(), body: data ? scrub(data).slice(0, 16384) : null }); onState(); };
  const response = value => { if (!relevant(value.url())) return; pending.push((async () => { const bytes = await value.body(); let body; try { body = JSON.parse(scrub(bytes.toString())); } catch { body = scrub(bytes.toString()).slice(0, 16384); } detail.responses.push({ url: value.url(), status: value.status(), headers: Object.fromEntries(Object.entries(value.headers()).filter(([key]) => ['content-type', 'x-request-id'].includes(key.toLowerCase()))), body, bytes: bytes.length, rawSHA256: sha(bytes) }); onState(); })().catch(error => { detail.bodyReadError = scrub(error.message); onState(); })); };
  const failed = value => { if (relevant(value.url())) { detail.requestFailures.push({ url: value.url(), error: scrub(value.failure()?.errorText) }); onState(); } };
  const capture = async phase => { const dialog = page.getByRole('dialog', { name: 'Confirm visit decision', exact: true }); detail.snapshots.push({ phase, dialogVisible: await dialog.isVisible(), dialogText: await dialog.innerText({ timeout: 1000 }).then(text => scrub(text).slice(0, 16384), () => null), focus: await page.evaluate(() => ({ tag: document.activeElement?.tagName, bodyFocused: document.activeElement === document.body, id: document.activeElement?.id, connected: document.activeElement?.isConnected })) }); onState(); };
  page.on('request', request); page.on('response', response); page.on('requestfailed', failed); onState();
  try { return await require('./LP09-LP10-focus-gap-diagnostic-workflow-20261006.cjs').confirmation(input); } catch (error) { detail.failure = scrub(error.message); await capture('first-error'); throw error; }
  finally { await Promise.all(pending); page.off('request', request); page.off('response', response); page.off('requestfailed', failed); onState(); }
}
module.exports = { confirmation };
