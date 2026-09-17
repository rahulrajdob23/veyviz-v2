#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { Resolver, resolve4, resolveNs } from 'node:dns/promises';
import { readFile } from 'node:fs/promises';
import { request as httpsRequest } from 'node:https';
import { checkServerIdentity, connect as tlsConnect } from 'node:tls';
import { pathToFileURL } from 'node:url';

const normalizeHost = (value) =>
  String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\.$/u, '');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const INGEST_PROTECTED_CANARY = Object.freeze({
  method: 'GET',
  path: '/ingest-api/api/topology/snapshot',
});
const NO_CLIENT_PROVIDER_STATUS = 'client_cert_not_provided';
const NO_CLIENT_SILENT_CLOSE_CODE = 'VEYVIZ_NO_CLIENT_TLS_CLOSED_WITHOUT_ALERT';
function exactSet(actual, expected) {
  const left = [...new Set(actual)].sort();
  const right = [...new Set(expected)].sort();
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function parseProofTimestamp(value, label) {
  const timestamp = Date.parse(String(value ?? ''));
  if (!Number.isFinite(timestamp)) throw new Error(`no-client proof ${label} is invalid`);
  return timestamp;
}

export function validateNoClientProof(proof, expected, dependencies = {}) {
  const now = dependencies.now?.() ?? Date.now();
  if (
    proof?.schemaVersion !== 1 ||
    proof.complete !== true ||
    normalizeHost(proof.hostname) !== normalizeHost(expected.hostname) ||
    proof.runId !== expected.runId ||
    proof.sourceCommit !== expected.sourceCommit ||
    proof.configDigest !== expected.configDigest
  ) {
    throw new Error('no-client proof is incomplete or belongs to a different release target');
  }
  const startedAt = parseProofTimestamp(proof.probe?.startedAt, 'start time');
  const completedAt = parseProofTimestamp(proof.probe?.completedAt, 'completion time');
  if (completedAt < startedAt || completedAt > now + 30_000 || completedAt < now - 10 * 60_000) {
    throw new Error('no-client proof is stale or has an invalid time window');
  }
  if (
    proof.probe?.serverCertificateValidated !== true ||
    proof.probe?.handshakeCompleted !== true ||
    proof.probe?.requestWritten !== true ||
    proof.probe?.responseBytes !== 0
  ) {
    throw new Error('no-client proof did not validate the server before a zero-response rejection');
  }

  if (proof.probe.transportOutcome === 'certificate-specific-tls-alert') {
    if (
      !/(?:CERTIFICATE_REQUIRED|BAD_CERTIFICATE|CERTIFICATE_UNKNOWN|UNKNOWN_CA|PEER_DID_NOT_RETURN_A_CERTIFICATE)/iu.test(
        String(proof.probe.rejectionCode ?? ''),
      )
    ) {
      throw new Error('no-client proof TLS alert is not certificate-specific');
    }
    return {
      rejected: true,
      serverCertificateValidated: true,
      handshakeCompleted: true,
      requestWritten: true,
      responseBytes: 0,
      rejectionCode: String(proof.probe.rejectionCode),
      evidenceSource: 'certificate-specific-tls-alert',
    };
  }

  if (proof.probe.transportOutcome !== 'provider-abrupt-close') {
    throw new Error('no-client proof has an unsupported transport outcome');
  }
  const providerTimestamp = parseProofTimestamp(proof.provider?.timestamp, 'provider log time');
  if (
    proof.provider?.kind !== 'google-cloud-load-balancer-log' ||
    proof.provider?.project !== expected.gcpProject ||
    proof.provider?.forwardingRule !== expected.ingestForwardingRule ||
    proof.provider?.statusDetails !== NO_CLIENT_PROVIDER_STATUS ||
    providerTimestamp < startedAt - 5_000 ||
    providerTimestamp > now + 30_000
  ) {
    throw new Error('no-client provider evidence is missing, stale, or bound to another edge');
  }
  return {
    rejected: true,
    serverCertificateValidated: true,
    handshakeCompleted: true,
    requestWritten: true,
    responseBytes: 0,
    rejectionCode: NO_CLIENT_PROVIDER_STATUS,
    evidenceSource: 'google-cloud-load-balancer-log',
    providerLogTimestamp: new Date(providerTimestamp).toISOString(),
    forwardingRule: proof.provider.forwardingRule,
  };
}

export async function verifyGreenfieldDnsTls(input, dependencies = {}) {
  const resolvePublicA = dependencies.resolve4 ?? resolve4;
  const resolvePublicNs = dependencies.resolveNs ?? resolveNs;
  const createResolver = dependencies.createResolver ?? (() => new Resolver());
  const verifyApplicationTls = dependencies.verifyApplicationTls ?? inspectTlsServerCertificate;
  const inspectIngestServerCertificate =
    dependencies.inspectIngestServerCertificate ?? inspectTlsServerCertificate;
  const verifyIngestNoClient = dependencies.verifyIngestNoClient ?? verifyIngestNoClientRejection;
  const verifyIngestValidClient =
    dependencies.verifyIngestValidClient ?? verifyIngestValidClientRequest;
  const checkHealth = dependencies.checkHealth ?? checkAppHealth;
  const appDomain = normalizeHost(input.appDomain);
  const ingestDomain = normalizeHost(input.ingestDomain);
  const baseDomain = normalizeHost(input.baseDomain);
  const expectedAppIp = String(input.appIp ?? '').trim();
  const expectedIngestIp = String(input.ingestIp ?? '').trim();
  const configuredNameServers = [
    ...new Set((input.nameServers ?? []).map(normalizeHost).filter(Boolean)),
  ].sort();
  const runId = String(input.runId ?? '').trim();
  const sourceCommit = String(input.sourceCommit ?? '').trim();
  const configDigest = String(input.configDigest ?? '').trim();
  if (
    !appDomain ||
    !ingestDomain ||
    !baseDomain ||
    !expectedAppIp ||
    !expectedIngestIp ||
    !runId ||
    !sourceCommit ||
    !configDigest
  ) {
    throw new Error('target DNS fields and release provenance are required');
  }

  const publicNameServers = [
    ...new Set((await resolvePublicNs(baseDomain)).map(normalizeHost)),
  ].sort();
  if (publicNameServers.length === 0)
    throw new Error(`${baseDomain} has no authoritative name servers`);
  const expectedNameServers =
    configuredNameServers.length > 0 ? configuredNameServers : publicNameServers;
  if (!exactSet(publicNameServers, expectedNameServers)) {
    throw new Error(`parent DNS delegation for ${baseDomain} is not the exact expected set`);
  }
  const publicApp = [...new Set(await resolvePublicA(appDomain))].sort();
  const publicIngest = [...new Set(await resolvePublicA(ingestDomain))].sort();
  if (!exactSet(publicApp, [expectedAppIp]))
    throw new Error(`${appDomain} does not resolve exactly to ${expectedAppIp}`);
  if (!exactSet(publicIngest, [expectedIngestIp]))
    throw new Error(`${ingestDomain} does not resolve exactly to ${expectedIngestIp}`);

  const authoritative = [];
  for (const nameServer of expectedNameServers) {
    const addresses = await resolvePublicA(nameServer);
    if (addresses.length === 0) throw new Error(`name server ${nameServer} has no IPv4 address`);
    const resolver = createResolver();
    resolver.setServers(addresses);
    const app = await resolver.resolve4(appDomain);
    const ingest = await resolver.resolve4(ingestDomain);
    if (!exactSet(app, [expectedAppIp]) || !exactSet(ingest, [expectedIngestIp])) {
      throw new Error(`authoritative name server ${nameServer} returned unexpected A records`);
    }
    authoritative.push({ nameServer, addresses, app, ingest });
  }

  const appTls = await verifyApplicationTls(appDomain);
  if (!appTls.authorized)
    throw new Error(`application TLS certificate is not authorized for ${appDomain}`);
  const ingestServerCertificate = await inspectIngestServerCertificate(ingestDomain);
  if (!ingestServerCertificate.authorized) {
    throw new Error(`ingest TLS certificate is not authorized for ${ingestDomain}`);
  }
  const noClientCertificate = input.noClientProof
    ? validateNoClientProof(input.noClientProof, {
        hostname: ingestDomain,
        runId,
        sourceCommit,
        configDigest,
        gcpProject: input.gcpProject,
        ingestForwardingRule: input.ingestForwardingRule,
      })
    : await verifyIngestNoClient(ingestDomain);
  if (!noClientCertificate.rejected) {
    throw new Error(`${ingestDomain} accepted a protected request without a client certificate`);
  }

  const clientCertPath = String(input.clientCertPath ?? '').trim();
  const clientKeyPath = String(input.clientKeyPath ?? '').trim();
  if (input.ingestCanaryPath != null) {
    throw new Error('the ingest canary path is fixed to the approved protected application route');
  }
  if (Boolean(clientCertPath) !== Boolean(clientKeyPath)) {
    throw new Error('both operator-private client certificate and key paths are required together');
  }
  let validClientCertificate = {
    attempted: false,
    proven: false,
    method: INGEST_PROTECTED_CANARY.method,
    path: INGEST_PROTECTED_CANARY.path,
    reason: 'operator-private client material was not supplied',
  };
  if (clientCertPath && clientKeyPath) {
    validClientCertificate = await verifyIngestValidClient({
      hostname: ingestDomain,
      clientCertPath,
      clientKeyPath,
    });
    if (!validClientCertificate.proven) {
      throw new Error(
        `valid-client ingest proof failed with HTTP ${validClientCertificate.status ?? 'unknown'}`,
      );
    }
  }
  const health = await checkHealth(`https://${appDomain}/api/healthz`);
  if (!health.ok) throw new Error(`application health returned HTTP ${health.status}`);
  return {
    schemaVersion: 2,
    // DNS, server TLS, and the negative mTLS check are necessary but not a
    // release proof. Keep the top-level completion bit false until a trusted
    // client reaches an authorized application route.
    complete: validClientCertificate.proven,
    validClientProven: validClientCertificate.proven,
    applicationRouteProven: validClientCertificate.proven,
    applicationRoute: {
      ...INGEST_PROTECTED_CANARY,
      proven: validClientCertificate.proven,
    },
    runId,
    sourceCommit,
    configDigest,
    baseDomain,
    configuredNameServers,
    expectedNameServers,
    publicNameServers,
    records: {
      app: { hostname: appDomain, expectedIp: expectedAppIp, resolved: publicApp },
      ingest: { hostname: ingestDomain, expectedIp: expectedIngestIp, resolved: publicIngest },
    },
    authoritative,
    tls: {
      app: appTls,
      ingest: {
        // Compatibility summary for existing deployment-proof readers. This is
        // server-certificate authorization, never valid-client proof.
        authorized: ingestServerCertificate.authorized,
        subject: ingestServerCertificate.subject,
        validTo: ingestServerCertificate.validTo,
        serverCertificate: ingestServerCertificate,
        noClientCertificate,
        validClientCertificate,
      },
    },
    health,
    verifiedAt: new Date().toISOString(),
  };
}

function certificateResult(certificate, extra = {}) {
  return {
    authorized: true,
    subject: certificate?.subject?.CN ?? '',
    validFrom: certificate?.valid_from ?? '',
    validTo: certificate?.valid_to ?? '',
    fingerprint256: certificate?.fingerprint256 ?? '',
    ...extra,
  };
}

export function inspectTlsServerCertificate(hostname, dependencies = {}) {
  const connect = dependencies.connect ?? tlsConnect;
  const timeoutMs = dependencies.timeoutMs ?? 15000;
  return new Promise((resolve, reject) => {
    let validatedCertificate;
    let settled = false;
    const socket = connect({
      host: hostname,
      port: 443,
      servername: hostname,
      rejectUnauthorized: true,
      checkServerIdentity(servername, certificate) {
        const error = checkServerIdentity(servername, certificate);
        if (!error) validatedCertificate = certificate;
        return error;
      },
    });
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      callback(value);
    };
    const timer = setTimeout(() => {
      socket.destroy();
      finish(reject, new Error(`TLS timeout for ${hostname}`));
    }, timeoutMs);
    socket.once('secureConnect', () => {
      const certificate = validatedCertificate ?? socket.getPeerCertificate();
      socket.end();
      finish(resolve, certificateResult(certificate, { handshakeCompleted: true }));
    });
    socket.once('error', (error) => {
      if (validatedCertificate) {
        finish(
          resolve,
          certificateResult(validatedCertificate, {
            handshakeCompleted: false,
            peerRejectedBeforeHandshakeCompletion: true,
            rejectionCode: String(error?.code ?? error?.name ?? 'TLS_REJECTED'),
          }),
        );
        return;
      }
      finish(reject, error);
    });
    socket.once('close', () => {
      if (settled) return;
      if (validatedCertificate) {
        finish(
          resolve,
          certificateResult(validatedCertificate, {
            handshakeCompleted: false,
            peerRejectedBeforeHandshakeCompletion: true,
            rejectionCode: 'TLS_CLOSED',
          }),
        );
        return;
      }
      finish(
        reject,
        new Error(`TLS closed before presenting a trusted certificate for ${hostname}`),
      );
    });
  });
}

export function verifyIngestNoClientRejection(hostname, dependencies = {}) {
  const connect = dependencies.connect ?? tlsConnect;
  const timeoutMs = dependencies.timeoutMs ?? 15000;
  return new Promise((resolve, reject) => {
    let certificateValidated = false;
    let handshakeCompleted = false;
    let requestWritten = false;
    let responseBytes = 0;
    let settled = false;
    const socket = connect({
      host: hostname,
      port: 443,
      servername: hostname,
      rejectUnauthorized: true,
      checkServerIdentity(servername, certificate) {
        const error = checkServerIdentity(servername, certificate);
        certificateValidated = !error;
        return error;
      },
    });
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      callback(value);
    };
    const rejected = (error) => {
      if (!certificateValidated || responseBytes > 0) return false;
      const code = String(error?.code ?? error?.name ?? 'TLS_REJECTED');
      const evidence = `${code} ${String(error?.message ?? '')}`;
      if (
        !/(?:CERTIFICATE_REQUIRED|BAD_CERTIFICATE|CERTIFICATE_UNKNOWN|UNKNOWN_CA|PEER_DID_NOT_RETURN_A_CERTIFICATE)/iu.test(
          evidence,
        )
      ) {
        return false;
      }
      finish(resolve, {
        rejected: true,
        serverCertificateValidated: true,
        handshakeCompleted,
        requestWritten,
        responseBytes,
        rejectionCode: code,
      });
      return true;
    };
    const timer = setTimeout(() => {
      socket.destroy();
      finish(reject, new Error(`TLS timeout for ${hostname}`));
    }, timeoutMs);
    socket.once('secureConnect', () => {
      handshakeCompleted = true;
      requestWritten = true;
      socket.write(
        `GET /ingest-api/api/topology/snapshot HTTP/1.1\r\nHost: ${hostname}\r\nConnection: close\r\n\r\n`,
      );
    });
    socket.on('data', (chunk) => {
      responseBytes += chunk.length;
      socket.destroy();
      finish(reject, new Error(`${hostname} returned HTTP bytes without a client certificate`));
    });
    socket.once('error', (error) => {
      if (rejected(error)) return;
      finish(reject, error);
    });
    socket.once('end', () => {
      const message = certificateValidated
        ? `${hostname} closed without an explicit client-certificate TLS alert`
        : `${hostname} closed before a trusted server certificate was validated`;
      const error = new Error(message);
      if (certificateValidated) {
        error.code = NO_CLIENT_SILENT_CLOSE_CODE;
        error.evidence = { handshakeCompleted, requestWritten, responseBytes };
      }
      finish(reject, error);
    });
    socket.once('close', () => {
      if (settled) return;
      const message = certificateValidated
        ? `${hostname} closed without an explicit client-certificate TLS alert`
        : `${hostname} closed before a trusted server certificate was validated`;
      const error = new Error(message);
      if (certificateValidated) {
        error.code = NO_CLIENT_SILENT_CLOSE_CODE;
        error.evidence = { handshakeCompleted, requestWritten, responseBytes };
      }
      finish(reject, error);
    });
  });
}

export async function probeIngestNoClientRejection(hostname, dependencies = {}) {
  const now = dependencies.now ?? (() => Date.now());
  const startedAt = new Date(now()).toISOString();
  try {
    const rejection = await verifyIngestNoClientRejection(hostname, dependencies);
    return {
      schemaVersion: 1,
      hostname: normalizeHost(hostname),
      startedAt,
      completedAt: new Date(now()).toISOString(),
      serverCertificateValidated: rejection.serverCertificateValidated,
      handshakeCompleted: rejection.handshakeCompleted,
      requestWritten: rejection.requestWritten,
      responseBytes: rejection.responseBytes,
      transportOutcome: 'certificate-specific-tls-alert',
      rejectionCode: rejection.rejectionCode,
      providerLogRequired: false,
    };
  } catch (error) {
    if (error?.code !== NO_CLIENT_SILENT_CLOSE_CODE) throw error;
    return {
      schemaVersion: 1,
      hostname: normalizeHost(hostname),
      startedAt,
      completedAt: new Date(now()).toISOString(),
      serverCertificateValidated: true,
      handshakeCompleted: error.evidence?.handshakeCompleted === true,
      requestWritten: error.evidence?.requestWritten === true,
      responseBytes: Number(error.evidence?.responseBytes ?? 0),
      transportOutcome: 'provider-abrupt-close',
      rejectionCode: 'TLS_CLOSED_WITHOUT_ALERT',
      providerLogRequired: true,
    };
  }
}

export async function verifyIngestValidClientRequest({ hostname, clientCertPath, clientKeyPath }) {
  let cert;
  let key;
  try {
    [cert, key] = await Promise.all([readFile(clientCertPath), readFile(clientKeyPath)]);
  } catch {
    throw new Error('operator-private client certificate or key could not be read');
  }
  return new Promise((resolve, reject) => {
    const bodyDigest = createHash('sha256');
    const request = httpsRequest(
      {
        hostname,
        port: 443,
        path: INGEST_PROTECTED_CANARY.path,
        method: INGEST_PROTECTED_CANARY.method,
        servername: hostname,
        rejectUnauthorized: true,
        cert,
        key,
        agent: false,
      },
      (response) => {
        response.on('data', (chunk) => bodyDigest.update(chunk));
        response.once('end', () => {
          const status = Number(response.statusCode ?? 0);
          resolve({
            attempted: true,
            proven: status >= 200 && status < 300,
            method: INGEST_PROTECTED_CANARY.method,
            path: INGEST_PROTECTED_CANARY.path,
            status,
            requestId: String(response.headers['x-request-id'] ?? ''),
            bodySha256: bodyDigest.digest('hex'),
          });
        });
      },
    );
    request.setTimeout(15000, () =>
      request.destroy(new Error(`valid-client timeout for ${hostname}`)),
    );
    request.once('error', reject);
    request.end();
  });
}

async function checkAppHealth(url) {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) });
  return { ok: response.ok, status: response.status, url };
}

function parseArgs(argv) {
  const values = {};
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (!key.startsWith('--') || index + 1 >= argv.length)
      throw new Error(`invalid argument ${key}`);
    values[key.slice(2)] = argv[(index += 1)];
  }
  return values;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args['no-client-probe']) {
    const result = await probeIngestNoClientRejection(args['no-client-probe']);
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  const attempts = Number(args.attempts ?? 12);
  const delayMs = Number(args['delay-ms'] ?? 10000);
  let noClientProof;
  if (args['no-client-proof']) {
    try {
      noClientProof = JSON.parse(await readFile(args['no-client-proof'], 'utf8'));
    } catch {
      throw new Error('no-client proof artifact could not be read');
    }
  }
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const result = await verifyGreenfieldDnsTls({
        appDomain: args['app-domain'],
        ingestDomain: args['ingest-domain'],
        baseDomain: args['base-domain'],
        appIp: args['app-ip'],
        ingestIp: args['ingest-ip'],
        nameServers: String(args['name-servers'] ?? '')
          .split(',')
          .filter(Boolean),
        runId: args['run-id'],
        sourceCommit: args['source-commit'],
        configDigest: args['config-digest'],
        gcpProject: args['gcp-project'],
        ingestForwardingRule: args['ingest-forwarding-rule'],
        noClientProof,
        clientCertPath: process.env.VEYVIZ_SERVICE_CLIENT_CERT_PATH,
        clientKeyPath: process.env.VEYVIZ_SERVICE_CLIENT_KEY_PATH,
      });
      console.log(JSON.stringify({ ...result, attempt }, null, 2));
      return;
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await sleep(delayMs);
    }
  }
  throw lastError;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
