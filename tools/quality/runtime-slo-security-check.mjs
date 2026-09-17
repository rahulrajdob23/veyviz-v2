import dns from 'node:dns';

if (process.platform === 'win32') {
  dns.setDefaultResultOrder('ipv4first');
}

const defaultHubBase = process.env.RUNTIME_BASE_URL || 'https://hub.localtest.me';
process.env.NODE_TLS_REJECT_UNAUTHORIZED =
  process.env.NODE_TLS_REJECT_UNAUTHORIZED ||
  (String(defaultHubBase).includes('localtest.me') ? '0' : '1');

function parseArgs(argv) {
  return {
    json: argv.includes('--json'),
  };
}

const checks = [
  {
    name: 'gateway-health',
    url:
      process.env.RUNTIME_GATEWAY_HEALTH_URL ||
      process.env.RUNTIME_HEALTH_URL ||
      `${defaultHubBase}/api/healthz`,
    init: { method: 'GET' },
    expectedStatuses: [200],
    maxMs: 1500,
  },
  {
    // T4-10. `gateway-health` above calls /api/healthz, which returns an unconditional 200 by
    // design because a Kubernetes probe hangs off it. So deploy verification used to pass over
    // a `fail` on ANY service's deep surface - the observer half of the same hole the Helm
    // liveness assertion closed at the workload layer.
    //
    // This one reads the gateway's aggregated deep verdict. The gateway answers 503 when a
    // REQUIRED deep check has failed and 200 when everything is pass or merely warn, and the
    // body check below refuses `status: "fail"` even if the code ever stopped agreeing with it.
    // Degraded must not red a rollout; dead must not read as green.
    //
    // Unauthenticated on purpose: `/api/healthz/deep` is in the gateway's PUBLIC_PATHS so this
    // check can run without an operator credential. 8 s, not the 3 s a page gets: the gateway
    // retries a silent downstream up to REPORTS_DEEP_RPC_ATTEMPTS x 1.5 s before calling it dead,
    // and a budget under that would turn a slow answer into an unreachable one.
    name: 'gateway-deep-health',
    url: process.env.RUNTIME_GATEWAY_DEEP_HEALTH_URL || `${defaultHubBase}/api/healthz/deep`,
    init: { method: 'GET' },
    expectedStatuses: [200],
    maxMs: 8000,
    rejectBody: (body) => (body?.status === 'fail' ? 'deep health reports fail' : ''),
  },
  {
    name: 'login-page',
    url: process.env.RUNTIME_LOGIN_URL || `${defaultHubBase}/login`,
    init: { method: 'GET' },
    expectedStatuses: [200],
    maxMs: 3000,
  },
  {
    name: 'bff-browser-block',
    url: process.env.RUNTIME_BFF_BLOCK_URL || `${defaultHubBase}/api/cameras/registry`,
    init: {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'sec-fetch-site': 'same-origin',
        'sec-fetch-mode': 'cors',
        'user-agent': 'Mozilla/5.0',
      },
    },
    expectedStatuses: [302, 303, 307, 308, 401, 403, 404],
    maxMs: 2000,
  },
  {
    name: 'query-token-rejection',
    url:
      process.env.RUNTIME_QUERY_TOKEN_REJECTION_URL ||
      `${defaultHubBase}/web-api/alerts?access_token=blocked`,
    init: { method: 'GET' },
    expectedStatuses: [400],
    maxMs: 3000,
  },
];

async function timedFetch({ name, url, init, expectedStatuses, maxMs, rejectBody }) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), maxMs);
  const start = Date.now();
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    let bodyError = '';
    if (rejectBody) {
      // A body rule that silently passes when the body cannot be read is a check that always
      // says yes - which is the defect this whole check exists to close. Unreadable is a fail.
      try {
        bodyError = rejectBody(await response.clone().json()) || '';
      } catch (error) {
        bodyError = `body unreadable: ${error instanceof Error ? error.message : String(error)}`;
      }
    }
    const elapsed = Date.now() - start;
    return {
      name,
      url,
      elapsed,
      status: response.status,
      statusOk: expectedStatuses.includes(response.status) && !bodyError,
      latencyOk: elapsed <= maxMs,
      error: bodyError,
    };
  } catch (error) {
    const elapsed = Date.now() - start;
    const message = error instanceof Error ? error.message : String(error);
    return {
      name,
      url,
      elapsed,
      status: 0,
      statusOk: false,
      latencyOk: false,
      error: message,
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const results = [];
  for (const check of checks) {
    results.push(await timedFetch(check));
  }

  const payload = {
    suite: 'runtime-slo-security',
    generatedAtUtc: new Date().toISOString(),
    results: results.map((result) => ({
      name: result.name,
      ok: result.statusOk && result.latencyOk,
      status: result.status,
      latencyMs: result.elapsed,
      url: result.url,
      detail: result.status
        ? `status=${result.status}, latencyMs=${result.elapsed}`
        : `unreachable: ${result.error}`,
      error: result.error || undefined,
    })),
  };

  let failed = false;
  for (const result of results) {
    const ok = result.statusOk && result.latencyOk;
    if (!ok) failed = true;
    if (!options.json) {
      const statusPart = result.status ? `status=${result.status}` : 'status=unreachable';
      const errorPart = result.error ? ` error=${result.error}` : '';
      console.log(
        `${ok ? 'PASS' : 'FAIL'} ${result.name} ${statusPart} latencyMs=${result.elapsed} url=${result.url}${errorPart}`,
      );
    }
  }

  if (failed) {
    if (options.json) {
      console.log(JSON.stringify(payload, null, 2));
      process.exit(1);
      return;
    }
    throw new Error(
      'one or more runtime checks failed. Ensure runtime stack is up (docker compose with local override) and endpoints are reachable.',
    );
  }

  if (options.json) {
    console.log(JSON.stringify(payload, null, 2));
    return;
  }
}

main().catch((error) => {
  console.error(`runtime-slo-security-check FAILED: ${error.message}`);
  process.exit(1);
});
