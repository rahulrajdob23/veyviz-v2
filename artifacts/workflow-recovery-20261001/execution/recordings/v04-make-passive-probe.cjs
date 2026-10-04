const fs = require('node:fs'), path = require('node:path');
const dir = __dirname;
let browser = fs.readFileSync(path.join(dir, 'v04-native-browser.cjs'), 'utf8');
browser = browser.replace("await context.addCookies([", `await context.addInitScript(() => {
      window.__v04MediaEvents = [];
      const seen = new WeakSet();
      const record = (event, video) => window.__v04MediaEvents.push({ event, at: performance.now(), src: video.getAttribute('src'), currentSrc: video.currentSrc, errorCode: video.error?.code ?? null, networkState: video.networkState, readyState: video.readyState });
      for (const name of ['loadstart', 'error', 'abort', 'emptied', 'loadedmetadata', 'canplay']) document.addEventListener(name, event => { if (event.target instanceof HTMLVideoElement) record(name, event.target); }, true);
      new MutationObserver(changes => { for (const change of changes) { for (const node of change.addedNodes) if (node instanceof Element) for (const video of [node, ...node.querySelectorAll('video')]) if (video instanceof HTMLVideoElement && !seen.has(video)) { seen.add(video); record('mounted', video); } for (const node of change.removedNodes) if (node instanceof Element) for (const video of [node, ...node.querySelectorAll('video')]) if (video instanceof HTMLVideoElement) record('removed', video); } }).observe(document, { childList: true, subtree: true });
    });
    await context.addCookies([`);
browser = browser.replace("try {\n        page.on('pageerror'", `try {
        observation.network = [];
        const cdp = await context.newCDPSession(page); await cdp.send('Network.enable');
        cdp.on('Network.requestWillBeSent', event => { if (event.request.url.includes('/media/recordings/' + entry.id + '/clip')) observation.network.push({ event: 'request', requestId: event.requestId, url: event.request.url, timestamp: event.timestamp }); });
        cdp.on('Network.responseReceived', event => { if (event.response.url.includes('/media/recordings/' + entry.id + '/clip')) observation.network.push({ event: 'response', requestId: event.requestId, status: event.response.status, fromDiskCache: event.response.fromDiskCache, fromServiceWorker: event.response.fromServiceWorker, headers: event.response.headers }); });
        page.on('pageerror'`);
browser = browser.replace("const recovered = await context.request.post", "await page.evaluate(() => window.__v04MediaEvents.push({ event: 'before-fixture-recovery', at: performance.now() }));\n        const recovered = await context.request.post");
browser = browser.replace("finally { receipt.variants.push(observation);", "finally { observation.mediaEvents = await page.evaluate(() => window.__v04MediaEvents).catch(() => null); receipt.variants.push(observation);");
fs.writeFileSync(path.join(dir, 'v04-passive-media-probe-browser.cjs'), browser, { flag: 'wx' });
const runner = fs.readFileSync(path.join(dir, 'v04-native-after-drawer-error-fix.cjs'), 'utf8').replaceAll('v04-native-browser.cjs', 'v04-passive-media-probe-browser.cjs');
fs.writeFileSync(path.join(dir, 'v04-passive-media-probe-native.cjs'), runner, { flag: 'wx' });
