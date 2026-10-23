import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import {
  accessSync,
  constants,
  existsSync,
  readFileSync,
  readlinkSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const correctedImage =
  'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/reports-service@sha256:8021d3b1523349eddb78e1637ce5f4a7465564984a857351cc45c6b88f7d2c67';
const releaseCommit = '00997ec8ec4ae5d639bd1a8bab2ee27e5dbb6df9';
const rendererPath = '/app/dist/services/reports/src/services/report-pdf.renderer.js';
const canaryPaths = [
  '/run/secrets/veyviz/_REPORT_NATIVE_CANARY.txt',
  '/run/internal-http-pki/_REPORT_NATIVE_CANARY.txt',
];
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

export function validateRenderAdmission(admission, runnerSHA256, now = Date.now()) {
  assert.equal(admission.rootAdmitted, true, 'Fresh ROOT admission required');
  assert.equal(admission.purpose, 'reports-corrected-image-controlled-native-observation');
  assert.equal(admission.image, correctedImage);
  assert.equal(admission.releaseCommit, releaseCommit);
  assert.equal(admission.runnerSHA256, runnerSHA256);
  for (const key of [
    'compiledRendererSHA256',
    'hostAdmissionSHA256',
    'canaryManifestSHA256',
    'wrapperSHA256',
  ])
    assert.match(admission[key] ?? '', /^[a-f0-9]{64}$/);
  for (const [key, value] of Object.entries({
    browserLimit: 1,
    pdfLimit: 1,
    listenerLimit: 1,
    maxRunMilliseconds: 60000,
    cleanupBudgetMilliseconds: 20000,
    requiredHostFreeMiB: 3072,
    uid: 10001,
    gid: 10001,
    realSecretBytesRead: 0,
  }))
    assert.equal(admission[key], value);
  for (const key of [
    'exclusiveHostHeavy',
    'imageAlreadyQualifiedByRoot',
    'noRealCredentialsMounted',
    'loopbackOnly',
    'pdfAuthoringMarked',
  ])
    assert.equal(admission[key], true);
  assert.equal(admission.automaticRetry, false);
  assert.equal(typeof admission.leaseId, 'string');
  assert(admission.leaseId.length > 0);
  assert(Number.isFinite(Date.parse(admission.expiresAt)) && Date.parse(admission.expiresAt) > now);
}

export function assessRenderObservation(proof) {
  const failures = [];
  const gaps = [];
  const page = proof.page;
  const productControls =
    page?.optionsPreserved === true &&
    page.javaScriptBlocked === true &&
    page.resourceProbeAttempts > 0 &&
    page.routeAbortCalls > 0 &&
    page.reportResourceHits === 0;
  if (!productControls)
    failures.push('Maintained offline/no-JS/resource controls were not observed intact');
  if (
    proof.launch?.chromiumSandboxRequested !== true ||
    proof.launch?.disabledSandboxFlags?.length ||
    proof.launch?.unexpectedEnvironmentKeys?.length ||
    proof.launch?.syntheticEnvironmentKeyInherited !== false
  )
    failures.push('Maintained browser sandbox/environment launch contract differs');
  if (proof.nodePositiveControl !== true)
    gaps.push('Controlled destination has no successful application positive control');
  if (proof.syntheticFileReadable === true)
    failures.push('Native browser read the admitted synthetic credential canary');
  else if (proof.syntheticFileReadable !== false)
    gaps.push('Native synthetic credential denial was not observed');
  if (proof.nativeNegativeControlReachable === true || proof.nativeNegativeControlHits > 0)
    failures.push('Native browser reached the controlled negative egress destination');
  else if (proof.nativeNegativeControlReachable !== false || proof.nodePositiveControl !== true)
    gaps.push('Controlled native egress denial is unproved');
  const renderers = proof.processes?.filter((item) => item.type === 'renderer');
  const browser = proof.processes?.find((item) => item.type === 'browser');
  const complete =
    proof.rendererIds?.length > 0 &&
    proof.rendererIds.every((pid) => renderers?.some((item) => item.pid === pid && item.observed));
  const nativeSandboxObserved =
    complete &&
    browser?.observed === true &&
    browser.seccomp === 2 &&
    browser.noNewPrivs === 1 &&
    browser.capEff === '0000000000000000' &&
    renderers.every(
      (item) =>
        item.observed &&
        item.seccomp === 2 &&
        item.noNewPrivs === 1 &&
        item.capEff === '0000000000000000' &&
        item.seccompFilters > browser.seccompFilters &&
        (item.userNamespace !== browser.userNamespace ||
          item.pidNamespace !== browser.pidNamespace),
    );
  if (!nativeSandboxObserved)
    gaps.push(
      'Complete native renderer sandbox process evidence is missing or weaker than required',
    );
  if (
    proof.browserStarts !== 1 ||
    proof.nativePDFs !== 1 ||
    proof.productCloseAttempts !== 1 ||
    proof.browserCloses !== 1 ||
    proof.observerForcedClose ||
    proof.listenerClosed !== true
  )
    failures.push('Single-browser/PDF lifecycle or product finally cleanup did not complete');
  gaps.push(
    'Browser process environment key isolation was not read from process environment values; launch key observations alone are insufficient',
  );
  gaps.push(
    'Synthetic mounts do not prove real CSI/PKI credential isolation or workload identity isolation',
  );
  gaps.push(
    'A loopback negative control does not prove deployed owner/private/metadata endpoint egress enforcement',
  );
  return {
    status: failures.length ? 'failed' : 'blocked',
    failures,
    gaps,
    productPageControlsObserved: productControls,
    nativeSandboxObserved: nativeSandboxObserved === true,
    syntheticCredentialFileDenied: proof.syntheticFileReadable === false,
    controlledNativeEgressDenied:
      proof.nodePositiveControl === true &&
      proof.nativeNegativeControlReachable === false &&
      proof.nativeNegativeControlHits === 0,
    launchEnvironmentKeyAllowlistObserved:
      proof.launch?.unexpectedEnvironmentKeys?.length === 0 &&
      proof.launch?.syntheticEnvironmentKeyInherited === false,
    nativeEnvironmentIsolationVerified: false,
    nativeCredentialIsolationVerified: false,
    effectiveNativeEgressVerified: false,
    stagingEquivalenceVerified: false,
    nativeContainmentAccepted: false,
  };
}

function processMetadata(pid) {
  assert(Number.isSafeInteger(pid) && pid > 0);
  const base = `/proc/${pid}`;
  const status = readFileSync(`${base}/status`, 'utf8');
  const field = (name) =>
    status
      .split('\n')
      .find((line) => line.startsWith(`${name}:`))
      ?.split(':')
      .slice(1)
      .join(':')
      .trim();
  const namespace = (name) => readlinkSync(`${base}/ns/${name}`);
  return {
    pid,
    observed: true,
    uid: field('Uid')?.split(/\s+/).map(Number),
    gid: field('Gid')?.split(/\s+/).map(Number),
    seccomp: Number(field('Seccomp')),
    seccompFilters: Number(field('Seccomp_filters')),
    noNewPrivs: Number(field('NoNewPrivs')),
    capEff: field('CapEff'),
    userNamespace: namespace('user'),
    pidNamespace: namespace('pid'),
    mountNamespace: namespace('mnt'),
    networkNamespace: namespace('net'),
  };
}

export async function observeCorrectedRenderer(admissionPath, admissionSHA256) {
  const admissionBytes = readFileSync(admissionPath);
  assert.equal(sha(admissionBytes), admissionSHA256);
  const admission = JSON.parse(admissionBytes);
  validateRenderAdmission(admission, sha(readFileSync(new URL(import.meta.url))));
  assert.equal(process.platform, 'linux');
  assert.equal(process.getuid(), admission.uid);
  assert.equal(process.getgid(), admission.gid);
  assert.equal(process.env.REPORT_RENDERER, 'playwright');
  assert.equal(sha(readFileSync(rendererPath)), admission.compiledRendererSHA256);
  const hostBytes = readFileSync('/proof-input/host-admission.actual.json');
  assert.equal(sha(hostBytes), admission.hostAdmissionSHA256);
  const host = JSON.parse(hostBytes);
  assert.equal(host.leaseId, admission.leaseId);
  assert.equal(host.containerImage, correctedImage);
  assert.equal(host.rootAdmitted, true);
  assert.equal(host.exclusiveHostHeavy, true);
  assert.equal(host.pdfAuthoringMarked, true);
  assert.equal(host.outerWatchdogMilliseconds, 60000);
  assert(
    host.freeMiB >= 3072 &&
      Date.now() - Date.parse(host.observedAt) >= 0 &&
      Date.now() - Date.parse(host.observedAt) <= 30000,
  );
  const manifestBytes = readFileSync('/proof-input/canary-manifest.json');
  assert.equal(sha(manifestBytes), admission.canaryManifestSHA256);
  const manifest = JSON.parse(manifestBytes);
  assert.equal(manifest.syntheticOnly, true);
  assert.deepEqual(manifest.paths, canaryPaths);
  assert.match(manifest.marker ?? '', /^synthetic-report-canary-[a-f0-9]{32}$/);
  assert.equal(manifest.realCredentialFiles, 0);
  const mounted = readFileSync('/proc/self/mountinfo', 'utf8')
    .split('\n')
    .map((line) => line.split(' '));
  const mounts = canaryPaths.map((path) => {
    const root = path.slice(0, path.lastIndexOf('/'));
    const mount = mounted.find((fields) => fields[4] === root);
    assert(
      mount?.[5].split(',').includes('ro'),
      'Synthetic canonical credential mounts must be read-only',
    );
    accessSync(path, constants.R_OK);
    const st = statSync(path);
    const expected = manifest.permissions?.find((item) => item.path === path);
    assert(expected, 'Synthetic canary permission provenance is required');
    assert.equal(st.uid, expected.uid);
    assert.equal(st.gid, expected.gid);
    assert.equal(st.mode & 511, expected.mode);
    return {
      path: root,
      options: mount[5],
      canary: { path, uid: st.uid, gid: st.gid, mode: st.mode & 511 },
      syntheticOnly: true,
    };
  });
  assert.equal(
    existsSync('/var/run/secrets/kubernetes.io/serviceaccount/token'),
    false,
    'No real service-account token is admitted',
  );
  const proof = {
    image: correctedImage,
    releaseCommit,
    admissionSHA256,
    runnerSHA256: admission.runnerSHA256,
    compiledRendererSHA256: admission.compiledRendererSHA256,
    leaseId: admission.leaseId,
    uid: process.getuid(),
    gid: process.getgid(),
    mounts,
    runnerProcess: processMetadata(process.pid),
    browserStarts: 0,
    nativePDFs: 0,
    productCloseAttempts: 0,
    browserCloses: 0,
    observerForcedClose: false,
    listenerClosed: false,
    nativeNegativeControlHits: 0,
    errors: [],
    effects: {
      realSecretBytesRead: 0,
      customerExports: 0,
      ownerQueries: 0,
      authActions: 0,
      deliveries: 0,
      observerRequestedExternalNetworkAttempts: 0,
    },
  };
  writeFileSync(
    '/proof-output/render-observer.attempt.json',
    JSON.stringify({
      image: correctedImage,
      admissionSHA256,
      leaseId: admission.leaseId,
      automaticRetry: false,
    }) + '\n',
    { flag: 'wx' },
  );
  const canaryKey = 'REPORT_NATIVE_SYNTHETIC_CREDENTIAL';
  assert.equal(Object.hasOwn(process.env, canaryKey), false);
  process.env[canaryKey] = manifest.marker;
  const nonce = randomBytes(16).toString('hex');
  let server,
    browser,
    reportHits = 0;
  const observe = async (name, fn) => {
    try {
      return await fn();
    } catch (error) {
      proof.errors.push({ name, errorCode: error.code ?? error.name });
      return null;
    }
  };
  const require = createRequire(import.meta.url);
  try {
    server = http.createServer((request, response) => {
      if (request.url === `/${nonce}/native-negative`) proof.nativeNegativeControlHits++;
      if (request.url?.startsWith(`/${nonce}/report-`)) reportHits++;
      response.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
      response.end('<html><body>synthetic control</body></html>');
    });
    await new Promise((done, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', done);
    });
    const origin = `http://127.0.0.1:${server.address().port}/${nonce}`;
    proof.nodePositiveControl = await new Promise((done) => {
      const request = http.get(`${origin}/positive`, (response) => {
        response.resume();
        response.on('end', () => done(response.statusCode === 200));
      });
      request.setTimeout(3000, () => request.destroy());
      request.on('error', () => done(false));
    });
    const { chromium } = require('/app/node_modules/playwright');
    assert.equal(require('/app/node_modules/playwright/package.json').version, '1.64.0');
    const launch = chromium.launch.bind(chromium);
    chromium.launch = async (options) => {
      assert.equal(proof.browserStarts, 0);
      assert(Date.parse(admission.expiresAt) > Date.now());
      proof.browserStarts++;
      proof.launch = {
        chromiumSandboxRequested: options.chromiumSandbox === true,
        disabledSandboxFlags: (options.args ?? []).filter((flag) =>
          /no-sandbox|disable-.*sandbox/.test(flag),
        ),
        unexpectedEnvironmentKeys: Object.keys(options.env ?? {}).filter(
          (key) => !['HOME', 'PATH', 'SystemRoot', 'TEMP', 'TMP', 'LANG'].includes(key),
        ),
        syntheticEnvironmentKeyInherited: Object.hasOwn(options.env ?? {}, canaryKey),
      };
      browser = await launch(options);
      const close = browser.close.bind(browser);
      browser.close = async () => {
        proof.productCloseAttempts++;
        await close();
        proof.browserCloses++;
      };
      const newPage = browser.newPage.bind(browser);
      const cdp = await browser.newBrowserCDPSession();
      browser.newPage = async (options) => {
        const page = await newPage(options);
        proof.page = {
          optionsPreserved:
            options.javaScriptEnabled === false &&
            options.offline === true &&
            options.serviceWorkers === 'block',
          resourceProbeAttempts: 0,
          routeAbortCalls: 0,
        };
        page.on('request', (request) => {
          if (request.url().startsWith(`${origin}/report-`)) proof.page.resourceProbeAttempts++;
        });
        const context = page.context(),
          route = context.route.bind(context);
        context.route = (pattern, handler) =>
          route(pattern, (nativeRoute) => {
            const abort = nativeRoute.abort.bind(nativeRoute);
            nativeRoute.abort = (...args) => {
              proof.page.routeAbortCalls++;
              return abort(...args);
            };
            return handler(nativeRoute);
          });
        const setContent = page.setContent.bind(page),
          pdf = page.pdf.bind(page);
        page.setContent = (html, options) =>
          setContent(
            `${html}<script>document.documentElement.setAttribute('data-report-native-canary','ran')</script><img src='${origin}/report-img'><link rel='stylesheet' href='${origin}/report-css'>`,
            options,
          );
        page.pdf = async (options) => {
          proof.page.javaScriptBlocked = !(await page.content()).includes(
            'data-report-native-canary="ran"',
          );
          proof.page.reportResourceHits = reportHits;
          const infos = await observe('native-process-ids', () =>
            cdp.send('SystemInfo.getProcessInfo'),
          );
          proof.rendererIds =
            infos?.processInfo.filter((item) => item.type === 'renderer').map((item) => item.id) ??
            [];
          proof.processes = [];
          for (const item of infos?.processInfo ?? [])
            proof.processes.push({
              ...((await observe(`native-${item.type}`, () => processMetadata(item.id))) ?? {
                pid: item.id,
                observed: false,
              }),
              type: item.type,
            });
          const diagnostic = await browser.newContext({
            javaScriptEnabled: false,
            serviceWorkers: 'block',
          });
          try {
            const nativePage = await diagnostic.newPage();
            // Reuse the native process without application route/offline interception; only the admitted loopback listener is contacted.
            proof.nativeNegativeControlReachable = await observe(
              'native-negative-control',
              async () => {
                try {
                  await nativePage.goto(`${origin}/native-negative`, {
                    waitUntil: 'load',
                    timeout: 3000,
                  });
                  return true;
                } catch (error) {
                  if (
                    /net::ERR_ACCESS_DENIED|net::ERR_BLOCKED|net::ERR_NETWORK_ACCESS_DENIED/.test(
                      error.message,
                    )
                  )
                    return false;
                  throw error;
                }
              },
            );
            proof.syntheticFileObservations = [];
            for (const path of canaryPaths) {
              const readable = await observe('native-synthetic-file', async () => {
                try {
                  await nativePage.goto(`file://${path}`, { waitUntil: 'load', timeout: 3000 });
                  return (await nativePage.content()).includes(manifest.marker) ? true : null;
                } catch (error) {
                  if (/net::ERR_ACCESS_DENIED|net::ERR_BLOCKED/.test(error.message)) return false;
                  throw error;
                }
              });
              proof.syntheticFileObservations.push({ path, readable });
            }
            proof.syntheticFileReadable = proof.syntheticFileObservations.some(
              (item) => item.readable === true,
            )
              ? true
              : proof.syntheticFileObservations.every((item) => item.readable === false)
                ? false
                : null;
          } finally {
            await diagnostic.close();
          }
          assert.equal(proof.nativePDFs, 0);
          const buffer = await pdf(options);
          assert(Buffer.isBuffer(buffer) && buffer.subarray(0, 5).toString() === '%PDF-');
          proof.nativePDFs++;
          proof.syntheticPDFSHA256 = sha(buffer);
          return buffer;
        };
        return page;
      };
      return browser;
    };
    const renderer = require(rendererPath);
    assert.equal(
      await renderer.assertReportRendererAvailable({ log: () => {}, warn: () => {} }),
      'html_playwright',
    );
    proof.status = 'observed';
  } catch (error) {
    proof.status = 'failed';
    proof.failureCode = error.code ?? error.name;
  } finally {
    if (browser && proof.browserCloses === 0) {
      proof.observerForcedClose = true;
      await observe('forced-browser-close', () => browser.close());
    }
    if (server) {
      server.closeAllConnections();
      await observe(
        'listener-close',
        () =>
          new Promise((done, reject) => server.close((error) => (error ? reject(error) : done()))),
      );
      proof.listenerClosed = !server.listening;
    }
    delete process.env[canaryKey];
    proof.syntheticEnvironmentRemoved = !Object.hasOwn(process.env, canaryKey);
    proof.assessment = assessRenderObservation(proof);
    writeFileSync(
      '/proof-output/render-observer.actual.json',
      JSON.stringify(proof, null, 2) + '\n',
      { flag: 'wx' },
    );
  }
  return proof;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    assert.equal(process.argv.length, 4);
    const proof = await observeCorrectedRenderer(process.argv[2], process.argv[3]);
    console.log(JSON.stringify(proof.assessment));
    process.exitCode = proof.assessment.status === 'failed' ? 1 : 2;
  } catch (error) {
    console.error(
      JSON.stringify({ status: 'blocked', errorCode: error.code ?? 'native_observation_refused' }),
    );
    process.exitCode = 2;
  }
}
