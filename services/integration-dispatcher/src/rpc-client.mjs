import net from 'node:net';
import tls from 'node:tls';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { StringDecoder } from 'node:string_decoder';

/**
 * Minimal Nest TCP (`Transport.TCP`) client for the integration dispatcher.
 *
 * The dispatcher image installs only mongoose + ioredis (`services/integration-dispatcher/Dockerfile`),
 * so `@nestjs/microservices` is not available at runtime and this hand-rolled client exists instead
 * of a new dependency. Framing mirrors `@nestjs/microservices/helpers/json-socket.js` exactly:
 * `<length>#<json>` where the length is the JSON *string* length (UTF-16 code units), not its byte
 * length. The request envelope is `{ id, pattern: { cmd }, data }` — `ClientTCP.publish` sends the
 * pattern object unmodified and `ServerTCP.handleMessage` JSON.stringifies it to match the
 * registered handler route. Response packets are `{ id, response, err, isDisposed }`.
 *
 * ponytail: one socket per call. The call rate is one config fetch per TTL plus one pull per
 * delivered event; add pooling only if that ever matters.
 */

const DELIMITER = '#';
const DEFAULT_CA_CERT_FILE = '/run/internal-http-pki/internal-http-ca.crt';
const DEFAULT_TIMEOUT_MS = 5000;

export function frameMessage(message) {
  const json = JSON.stringify(message);
  return `${json.length}${DELIMITER}${json}`;
}

/**
 * Streaming decoder for the same framing. Returns the packets completed by each chunk; a chunk may
 * carry part of a length prefix, several packets, or the tail of a previous one.
 */
export function createPacketDecoder() {
  let buffer = '';
  let contentLength = null;
  return function decode(chunk) {
    buffer += chunk;
    const packets = [];
    for (;;) {
      if (contentLength === null) {
        const index = buffer.indexOf(DELIMITER);
        if (index === -1) {
          break;
        }
        const rawLength = buffer.slice(0, index);
        const parsed = Number.parseInt(rawLength, 10);
        if (!Number.isFinite(parsed) || parsed < 0) {
          buffer = '';
          throw new Error(`corrupted internal rpc packet length "${rawLength}"`);
        }
        contentLength = parsed;
        buffer = buffer.slice(index + 1);
      }
      if (buffer.length < contentLength) {
        break;
      }
      const message = buffer.slice(0, contentLength);
      buffer = buffer.slice(contentLength);
      contentLength = null;
      packets.push(JSON.parse(message));
    }
    return packets;
  };
}

/**
 * TLS is on unless a target explicitly disables it, mirroring
 * `services/forensics/src/common/internal-tcp-client.ts`. Production runs topology RPC with TLS
 * (`topology-service-tls-enabled: 'true'`), so a missing CA must fail closed rather than downgrade.
 */
export function resolveTlsOptions({ tlsEnvKeys = [], servername }, env = process.env) {
  const flag = firstEnv(tlsEnvKeys, env)?.toLowerCase();
  if (flag === 'false' || flag === '0' || flag === 'off') {
    return undefined;
  }
  const caCertFile = env.INTERNAL_SERVICE_CA_CERT_FILE?.trim() || DEFAULT_CA_CERT_FILE;
  if (!existsSync(caCertFile)) {
    throw new Error(`INTERNAL_SERVICE_CA_CERT_FILE is missing or unreadable: ${caCertFile}`);
  }
  return {
    ca: [readFileSync(caCertFile)],
    minVersion: 'TLSv1.2',
    rejectUnauthorized: true,
    servername,
  };
}

export function createInternalRpcClient({
  serviceLabel,
  hostEnvKeys = [],
  portEnvKeys = [],
  tlsEnvKeys = [],
  tokenEnvKey,
  defaultHost,
  defaultPort,
  timeoutMs,
  env = process.env,
}) {
  const host = firstEnv(hostEnvKeys, env) || defaultHost;
  const port = firstNumberEnv(portEnvKeys, env) || defaultPort;
  const requestTimeoutMs =
    Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0
      ? Number(timeoutMs)
      : DEFAULT_TIMEOUT_MS;

  async function send(cmd, data = {}) {
    // Read the token per call so a rotated CSI-mounted secret file is picked up without a restart.
    const packet = {
      id: randomUUID(),
      pattern: { cmd },
      data: { ...data, internalToken: readInternalToken(tokenEnvKey, serviceLabel, env) },
    };
    const tlsOptions = resolveTlsOptions({ tlsEnvKeys, servername: host }, env);

    return new Promise((resolve, reject) => {
      const decode = createPacketDecoder();
      const decoder = new StringDecoder('utf8');
      const socket = tlsOptions
        ? tls.connect({ ...tlsOptions, host, port })
        : net.connect({ host, port });
      let settled = false;

      const finish = (error, value) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        socket.destroy();
        if (error) {
          reject(error);
        } else {
          resolve(value);
        }
      };
      const timer = setTimeout(
        () =>
          finish(new Error(`${serviceLabel} rpc "${cmd}" timed out after ${requestTimeoutMs}ms`)),
        requestTimeoutMs,
      );

      socket.on(tlsOptions ? 'secureConnect' : 'connect', () => {
        socket.write(frameMessage(packet), 'utf8');
      });
      socket.on('data', (chunk) => {
        let received;
        try {
          received = decode(decoder.write(chunk));
        } catch (error) {
          finish(error);
          return;
        }
        for (const response of received) {
          if (response?.id !== packet.id) {
            continue;
          }
          if (response.err) {
            finish(new Error(rpcErrorMessage(response.err, cmd, serviceLabel)));
            return;
          }
          if (response.isDisposed) {
            finish(null, response.response ?? null);
            return;
          }
        }
      });
      socket.on('error', (error) => finish(error));
      socket.on('close', () =>
        finish(new Error(`${serviceLabel} rpc "${cmd}" connection closed before a response`)),
      );
    });
  }

  return { host, port, send };
}

function rpcErrorMessage(err, cmd, serviceLabel) {
  const detail =
    typeof err === 'string'
      ? err
      : typeof err?.message === 'string'
        ? err.message
        : JSON.stringify(err);
  return `${serviceLabel} rpc "${cmd}" failed: ${detail}`.slice(0, 500);
}

function readInternalToken(tokenEnvKey, serviceLabel, env) {
  const filePath = env[`${tokenEnvKey}_FILE`]?.trim();
  if (filePath) {
    const fileToken = readFileSync(filePath, 'utf8').trim();
    if (!fileToken) {
      throw new Error(`${tokenEnvKey}_FILE is empty for ${serviceLabel}.`);
    }
    return fileToken;
  }
  const token = env[tokenEnvKey]?.trim();
  if (!token) {
    throw new Error(`${tokenEnvKey} is required for ${serviceLabel}.`);
  }
  return token;
}

function firstEnv(keys, env) {
  for (const key of keys) {
    const value = env[key]?.trim();
    if (value) {
      return value;
    }
  }
  return undefined;
}

function firstNumberEnv(keys, env) {
  const raw = firstEnv(keys, env);
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}
