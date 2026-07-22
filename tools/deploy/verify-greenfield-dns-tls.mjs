#!/usr/bin/env node
import { Resolver, resolve4, resolveNs } from 'node:dns/promises';
import { connect as tlsConnect } from 'node:tls';
import { pathToFileURL } from 'node:url';

const normalizeHost = (value) => String(value ?? '').trim().toLowerCase().replace(/\.$/u, '');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function exactSet(actual, expected) {
  const left = [...new Set(actual)].sort();
  const right = [...new Set(expected)].sort();
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

export async function verifyGreenfieldDnsTls(input, dependencies = {}) {
  const resolvePublicA = dependencies.resolve4 ?? resolve4;
  const resolvePublicNs = dependencies.resolveNs ?? resolveNs;
  const createResolver = dependencies.createResolver ?? (() => new Resolver());
  const verifyTls = dependencies.verifyTls ?? verifyTlsHostname;
  const checkHealth = dependencies.checkHealth ?? checkAppHealth;
  const appDomain = normalizeHost(input.appDomain);
  const ingestDomain = normalizeHost(input.ingestDomain);
  const baseDomain = normalizeHost(input.baseDomain);
  const expectedAppIp = String(input.appIp ?? '').trim();
  const expectedIngestIp = String(input.ingestIp ?? '').trim();
  const configuredNameServers = [...new Set((input.nameServers ?? []).map(normalizeHost).filter(Boolean))].sort();
  const runId = String(input.runId ?? '').trim();
  const sourceCommit = String(input.sourceCommit ?? '').trim();
  const configDigest = String(input.configDigest ?? '').trim();
  if (!appDomain || !ingestDomain || !baseDomain || !expectedAppIp || !expectedIngestIp ||
      !runId || !sourceCommit || !configDigest) {
    throw new Error('target DNS fields and release provenance are required');
  }

  const publicNameServers = [...new Set((await resolvePublicNs(baseDomain)).map(normalizeHost))].sort();
  if (publicNameServers.length === 0) throw new Error(`${baseDomain} has no authoritative name servers`);
  const expectedNameServers = configuredNameServers.length > 0 ? configuredNameServers : publicNameServers;
  if (!exactSet(publicNameServers, expectedNameServers)) {
    throw new Error(`parent DNS delegation for ${baseDomain} is not the exact expected set`);
  }
  const publicApp = [...new Set(await resolvePublicA(appDomain))].sort();
  const publicIngest = [...new Set(await resolvePublicA(ingestDomain))].sort();
  if (!exactSet(publicApp, [expectedAppIp])) throw new Error(`${appDomain} does not resolve exactly to ${expectedAppIp}`);
  if (!exactSet(publicIngest, [expectedIngestIp])) throw new Error(`${ingestDomain} does not resolve exactly to ${expectedIngestIp}`);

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

  const appTls = await verifyTls(appDomain);
  const ingestTls = await verifyTls(ingestDomain);
  const health = await checkHealth(`https://${appDomain}/api/healthz`);
  if (!health.ok) throw new Error(`application health returned HTTP ${health.status}`);
  return {
    schemaVersion: 1,
    complete: true,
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
    tls: { app: appTls, ingest: ingestTls },
    health,
    verifiedAt: new Date().toISOString(),
  };
}

function verifyTlsHostname(hostname) {
  return new Promise((resolve, reject) => {
    const socket = tlsConnect({ host: hostname, port: 443, servername: hostname, rejectUnauthorized: true });
    const timer = setTimeout(() => socket.destroy(new Error(`TLS timeout for ${hostname}`)), 15000);
    socket.once('secureConnect', () => {
      clearTimeout(timer);
      const certificate = socket.getPeerCertificate();
      const result = { authorized: socket.authorized, subject: certificate.subject?.CN ?? '', validTo: certificate.valid_to ?? '' };
      socket.end();
      resolve(result);
    });
    socket.once('error', (error) => { clearTimeout(timer); reject(error); });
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
    if (!key.startsWith('--') || index + 1 >= argv.length) throw new Error(`invalid argument ${key}`);
    values[key.slice(2)] = argv[index += 1];
  }
  return values;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const attempts = Number(args.attempts ?? 12);
  const delayMs = Number(args['delay-ms'] ?? 10000);
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const result = await verifyGreenfieldDnsTls({
        appDomain: args['app-domain'], ingestDomain: args['ingest-domain'],
        baseDomain: args['base-domain'], appIp: args['app-ip'], ingestIp: args['ingest-ip'],
        nameServers: String(args['name-servers'] ?? '').split(',').filter(Boolean),
        runId: args['run-id'], sourceCommit: args['source-commit'], configDigest: args['config-digest'],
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
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}