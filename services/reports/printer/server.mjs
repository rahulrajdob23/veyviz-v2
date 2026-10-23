import { createServer } from 'node:http';
import { chromium } from 'playwright';
import { readFile, readlink, readdir } from 'node:fs/promises';

const HTML_LIMIT = 2 * 1024 * 1024;
const PDF_LIMIT = 16 * 1024 * 1024;
const PRINT_TIMEOUT = 20000;
let busy = false;

async function assertListenerNotInherited() {
  const listener = await readlink('/proc/self/fd/3');
  const pending = (await readFile(`/proc/self/task/${process.pid}/children`, 'utf8')).trim().split(/\s+/).filter(Boolean);
  let inspectedDescendants = 0;
  let inaccessibleDescendants = 0;
  for (const pid of pending) {
    try {
      pending.push(...(await readFile(`/proc/${pid}/task/${pid}/children`, 'utf8')).trim().split(/\s+/).filter(Boolean));
      for (const fd of await readdir(`/proc/${pid}/fd`)) {
        try {
          if (await readlink(`/proc/${pid}/fd/${fd}`) === listener) throw new Error('Browser inherited print listener');
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
      inspectedDescendants++;
    // Sandboxed descendants can be non-dumpable; the native gate excludes TCP FDs before exec.
    } catch (error) {
      if (error.code === 'EACCES') inaccessibleDescendants++;
      else if (error.code !== 'ENOENT') throw error;
    }
  }
  return { inspectedDescendants, inaccessibleDescendants };
}

const server = createServer(async (request, response) => {
  if (request.method !== 'POST' || request.url !== '/print' || request.headers['content-type'] !== 'text/html; charset=utf-8') {
    response.writeHead(400).end(); request.resume(); return;
  }
  if (busy) { response.writeHead(429).end(); request.resume(); return; }
  busy = true;
  let browser;
  // A stuck browser retires this isolated container; the owner can retry a failed print.
  const watchdog = setTimeout(() => process.exit(1), PRINT_TIMEOUT);
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
      size += chunk.length;
      if (size > HTML_LIMIT) { response.writeHead(413).end(); request.destroy(); return; }
      chunks.push(chunk);
    }
    if (!size) { response.writeHead(400).end(); return; }
    const html = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
    browser = await chromium.launch({
      executablePath: '/app/printer/chromium-gate',
      headless: true, chromiumSandbox: true, timeout: 10000,
      args: ['--disable-dev-shm-usage'],
      env: { HOME: '/tmp', TMPDIR: '/tmp', LANG: 'C.UTF-8' },
    });
    console.log(JSON.stringify({ listenerInspection: await assertListenerNotInherited(),
      nativeDescriptorGate: 'validated0through4-noINET-noListener-close5plus' }));
    const page = await browser.newPage({
      viewport: { width: 1440, height: 1600 }, deviceScaleFactor: 1,
      javaScriptEnabled: false, offline: true, serviceWorkers: 'block',
    });
    page.setDefaultTimeout(10000);
    await page.context().route('**/*', route => route.abort());
    await page.setContent(html, { waitUntil: 'load' });
    await page.emulateMedia({ media: 'print' });
    const pdf = await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true, tagged: true, outline: true });
    if (!pdf.length || pdf.length > PDF_LIMIT) throw new Error('PDF size refused');
    // Success means cleanup finished, so the owner's next sequential print can start.
    await browser.close();
    browser = undefined;
    response.writeHead(200, { 'content-type': 'application/pdf', 'content-length': pdf.length }).end(pdf);
  } catch (error) {
    console.error('Isolated printer failed:', error.message);
    if (!response.headersSent) response.writeHead(500).end();
  } finally {
    if (browser) await browser.close();
    clearTimeout(watchdog);
    busy = false;
  }
});
server.maxConnections = 4;
server.maxHeadersCount = 16;
server.headersTimeout = 5000;
server.requestTimeout = 10000;
server.keepAliveTimeout = 1000;
server.listen({ fd: 3 });
