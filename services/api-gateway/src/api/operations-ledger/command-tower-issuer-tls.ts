import { createHash, X509Certificate } from 'node:crypto';
import { open } from 'node:fs/promises';
import { request } from 'node:https';
import { Readable } from 'node:stream';
import type { CommandTowerIssuerFetch } from './command-tower-private-issuer';

const caPath = '/run/veyviz/command-tower-core/issuer-ca.crt';
const maxCaBytes = 16 * 1024;
const singleCertificate = /^-----BEGIN CERTIFICATE-----\r?\n(?:[A-Za-z0-9+/=]+\r?\n)+-----END CERTIFICATE-----\r?\n?$/;

async function readPinnedCa(expectedSha256: string, signal: AbortSignal) {
  const file = await open(caPath, 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size < 1 || stat.size > maxCaBytes) throw new Error('Private issuer CA is unavailable');
    const bytes = Buffer.alloc(stat.size + 1);
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
    signal.throwIfAborted();
    const ca = bytes.subarray(0, bytesRead);
    if (bytesRead !== stat.size || createHash('sha256').update(ca).digest('hex') !== expectedSha256 ||
        !singleCertificate.test(ca.toString('ascii')) || !new X509Certificate(ca).ca) {
      throw new Error('Private issuer CA pin was refused');
    }
    return ca;
  } finally {
    await file.close();
  }
}

export function createPinnedCommandTowerIssuerFetch(expectedEndpoint: string, caSha256: string): CommandTowerIssuerFetch {
  return async (endpoint, init) => {
    if (endpoint !== expectedEndpoint || init.method !== 'POST' || init.redirect !== 'error') {
      throw new Error('Private issuer endpoint was refused');
    }
    init.signal.throwIfAborted();
    const ca = await readPinnedCa(caSha256, init.signal);
    return new Promise((resolve, reject) => {
      const outbound = request(endpoint, {
        method: 'POST',
        agent: false,
        rejectUnauthorized: true,
        minVersion: 'TLSv1.2',
        ca,
        headers: { ...init.headers, 'content-length': Buffer.byteLength(init.body) },
        signal: init.signal,
      }, response => {
        const contentType = response.headers['content-type'];
        const headers = new Headers(typeof contentType === 'string' ? { 'content-type': contentType } : {});
        resolve({
          status: response.statusCode ?? 0,
          url: endpoint,
          redirected: false,
          headers,
          body: Readable.toWeb(response) as ReadableStream<Uint8Array>,
        });
      });
      outbound.once('error', reject);
      outbound.end(init.body);
    });
  };
}
