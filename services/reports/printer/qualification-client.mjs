import assert from 'node:assert/strict';
import { request } from 'node:http';
import { readFileSync } from 'node:fs';

assert.equal(readFileSync('/run/secrets/veyviz/printer-canary', 'utf8'), 'synthetic-owner-only\n');
function print(body, path = '/print', type = 'text/html; charset=utf-8') {
  return new Promise((resolve, reject) => {
    const connection = request({ hostname: '127.0.0.1', port: 7002, path, method: 'POST', headers: { 'content-type': type }, timeout: 25000 }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, body: Buffer.concat(chunks) }));
    });
    connection.on('timeout', () => connection.destroy(new Error('qualification timeout')));
    connection.on('error', reject); connection.end(body);
  });
}
let ready = false;
for (let i = 0; i < 40; i++) {
  try { await print(''); ready = true; break; }
  catch { await new Promise(resolve => setTimeout(resolve, 250)); }
}
assert.ok(ready, 'printer loopback listener ready');
assert.equal((await print('<h1>refused</h1>', '/other')).status, 400);
assert.equal((await print('{"url":"http://127.0.0.1:7003"}', '/print', 'application/json')).status, 400);
assert.equal((await print(Buffer.from([0xff]))).status, 500);
const result = await print('<!doctype html><html><body><h1>Assembled external facts</h1><p>Verified entries: 17. Missing history: unavailable.</p><img src="http://127.0.0.1:7003/canary"><script>fetch("http://127.0.0.1:7003/script")</script></body></html>');
assert.equal(result.status, 200, 'sandboxed positive PDF');
assert.equal(result.body.subarray(0, 5).toString(), '%PDF-');
assert.ok(result.body.length > 1000 && result.body.length <= 16 * 1024 * 1024);
console.log(JSON.stringify({ boundedHtmlOnlyContractPassed: true, pdfBytes: result.body.length, pdfPositivePassed: true }));
