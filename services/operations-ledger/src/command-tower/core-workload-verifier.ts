import { request } from 'node:https';
import { z } from 'zod';

export const COMMAND_TOWER_LEDGER_CORE_AUDIENCE = 'veyviz:operations-ledger:command-tower:core:v3';

const API_VERSION = 'authentication.k8s.io/v1';
const NAMESPACE = 'veyviz-staging';
const ACCOUNT_NAME = 'api-gateway-core';
const SUBJECT = `system:serviceaccount:${NAMESPACE}:${ACCOUNT_NAME}`;
const MAX_TOKEN_LENGTH = 8192;
const MAX_RESPONSE_BYTES = 32 * 1024;
const MAX_LIFETIME_SECONDS = 600;

const time = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const audience = z.tuple([z.literal(COMMAND_TOWER_LEDGER_CORE_AUDIENCE)]);
const podName = z.string().max(253).regex(
  /^[a-z0-9](?:[-a-z0-9]*[a-z0-9])?(?:\.[a-z0-9](?:[-a-z0-9]*[a-z0-9])?)*$/,
);
const podUid = z.string().uuid();
const signedClaims = z.object({
  sub: z.literal(SUBJECT),
  aud: audience,
  iat: time,
  nbf: time,
  exp: time,
  'kubernetes.io': z.object({
    namespace: z.literal(NAMESPACE),
    serviceaccount: z.object({ name: z.literal(ACCOUNT_NAME), uid: z.string() }),
    pod: z.object({ name: podName, uid: podUid }),
  }),
});
const reviewResult = z.object({
  apiVersion: z.literal(API_VERSION),
  kind: z.literal('TokenReview'),
  status: z.object({
    authenticated: z.literal(true),
    error: z.literal('').optional(),
    audiences: audience,
    user: z.object({
      username: z.literal(SUBJECT),
      uid: z.string(),
      extra: z.object({
        'authentication.kubernetes.io/pod-name': z.tuple([podName]),
        'authentication.kubernetes.io/pod-uid': z.tuple([podUid]),
      }),
    }),
  }),
});

export interface CommandTowerCoreWorkloadConfig {
  kubeApiOrigin: string;
  kubeApiCa: string | Buffer;
  reviewerToken: string;
  coreNamespace: string;
  coreServiceAccountUid: string;
  /** Current Unix time in whole seconds. */
  now: () => number;
}

function isCompactToken(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_TOKEN_LENGTH &&
    /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value);
}

function reviewToken(token: string, endpoint: URL, ca: string | Buffer, reviewerToken: string) {
  return new Promise<string | undefined>((resolve) => {
    const body = JSON.stringify({
      apiVersion: API_VERSION,
      kind: 'TokenReview',
      spec: { token, audiences: [COMMAND_TOWER_LEDGER_CORE_AUDIENCE] },
    });
    const outbound = request(endpoint, {
      method: 'POST',
      agent: false,
      ca,
      rejectUnauthorized: true,
      signal: AbortSignal.timeout(2000),
      headers: {
        authorization: `Bearer ${reviewerToken}`,
        accept: 'application/json',
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(body),
      },
    }, (response) => {
      response.on('error', () => resolve(undefined));
      response.on('close', () => resolve(undefined));
      if (response.statusCode !== 200 && response.statusCode !== 201) {
        response.destroy();
        resolve(undefined);
        return;
      }
      const chunks: Buffer[] = [];
      let bytes = 0;
      response.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > MAX_RESPONSE_BYTES) {
          response.destroy();
          resolve(undefined);
          return;
        }
        chunks.push(chunk);
      });
      response.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
    outbound.on('error', () => resolve(undefined));
    outbound.end(body);
  });
}

export async function verifyCommandTowerCoreWorkload(
  token: string,
  config: CommandTowerCoreWorkloadConfig,
): Promise<boolean> {
  try {
    if (!config || config.coreNamespace !== NAMESPACE || !isCompactToken(token) ||
        !isCompactToken(config.reviewerToken) || config.reviewerToken === token ||
        !config.coreServiceAccountUid?.trim() ||
        !(typeof config.kubeApiCa === 'string' || Buffer.isBuffer(config.kubeApiCa)) ||
        !config.kubeApiCa.length || config.kubeApiCa.length > 64 * 1024) {
      return false;
    }
    const origin = new URL(config.kubeApiOrigin);
    if (origin.protocol !== 'https:' || ![origin.origin, `${origin.origin}/`].includes(config.kubeApiOrigin)) {
      return false;
    }

    // TokenReview returns an audience intersection, so the reviewed token must also carry exactly our audience.
    const claims = signedClaims.parse(JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')));
    const binding = claims['kubernetes.io'];
    const start = time.parse(config.now());
    if (binding.serviceaccount.uid !== config.coreServiceAccountUid ||
        claims.iat > start || claims.nbf > start || claims.exp <= start ||
        claims.exp - claims.iat > MAX_LIFETIME_SECONDS) {
      return false;
    }

    const endpoint = new URL(`/apis/${API_VERSION}/tokenreviews`, origin);
    const body = await reviewToken(token, endpoint, config.kubeApiCa, config.reviewerToken);
    if (body === undefined) return false;
    const { user } = reviewResult.parse(JSON.parse(body)).status;
    const finish = time.parse(config.now());
    return user.uid === config.coreServiceAccountUid &&
      user.extra['authentication.kubernetes.io/pod-name'][0] === binding.pod.name &&
      user.extra['authentication.kubernetes.io/pod-uid'][0] === binding.pod.uid &&
      finish >= start && finish < claims.exp;
  } catch {
    return false;
  }
}
