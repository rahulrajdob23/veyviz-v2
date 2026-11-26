import { EventEmitter } from 'node:events';
import { request } from 'node:https';
import { PassThrough } from 'node:stream';
import {
  COMMAND_TOWER_LEDGER_CORE_AUDIENCE,
  verifyCommandTowerCoreWorkload,
} from './core-workload-verifier';

jest.mock('node:https', () => ({ request: jest.fn() }));

const apiVersion = 'authentication.k8s.io/v1';
const audience = COMMAND_TOWER_LEDGER_CORE_AUDIENCE;
const username = 'system:serviceaccount:veyviz-staging:api-gateway-core';
const now = 1_795_414_000;
const config = {
  kubeApiOrigin: 'https://kubernetes.default.svc',
  kubeApiCa: Buffer.from('test CA'),
  reviewerToken: 'reviewer.payload.signature',
  coreNamespace: 'veyviz-staging',
  coreServiceAccountUid: 'account-uid',
  now: () => now,
};
const corePod = { name: 'api-gateway-core-abc', uid: '12345678-aaaa-4aaa-8aaa-123456789abc' };
const replacementPod = { name: 'api-gateway-core-def', uid: '98765432-bbbb-4bbb-8bbb-123456789abc' };
const claims = {
  sub: username,
  aud: [audience],
  iat: now - 60,
  nbf: now - 60,
  exp: now + 540,
  'kubernetes.io': {
    namespace: config.coreNamespace,
    serviceaccount: { name: 'api-gateway-core', uid: config.coreServiceAccountUid },
    pod: corePod,
  },
};
const reviewedUser = {
  username,
  uid: config.coreServiceAccountUid,
  extra: {
    'authentication.kubernetes.io/pod-name': [corePod.name],
    'authentication.kubernetes.io/pod-uid': [corePod.uid],
  },
};
const reviewStatus = { authenticated: true, audiences: [audience], user: reviewedUser };

function compact(overrides: Partial<typeof claims> = {}) {
  const payload = Buffer.from(JSON.stringify({ ...claims, ...overrides })).toString('base64url');
  return `header.${payload}.signature`;
}

function mockReview(status = reviewStatus, statusCode = 201, body?: string) {
  const outbound = Object.assign(new EventEmitter(), { end: jest.fn() });
  const respond = jest.mocked(request) as jest.Mock;
  respond.mockImplementationOnce((_url, _options, onResponse) => {
    outbound.end.mockImplementationOnce(() => {
      const response = Object.assign(new PassThrough(), { statusCode });
      onResponse(response);
      response.end(body ?? JSON.stringify({ apiVersion, kind: 'TokenReview', status }));
    });
    return outbound;
  });
  return outbound.end;
}

beforeEach(() => jest.clearAllMocks());

it('authenticates a bound Core Pod with a dedicated audience and reviewer credential', async () => {
  const token = compact();
  const send = mockReview();

  await expect(verifyCommandTowerCoreWorkload(token, config)).resolves.toBe(true);
  expect(request).toHaveBeenCalledWith(
    new URL(`${config.kubeApiOrigin}/apis/${apiVersion}/tokenreviews`),
    expect.objectContaining({
      method: 'POST',
      ca: config.kubeApiCa,
      rejectUnauthorized: true,
      signal: expect.any(AbortSignal),
      headers: expect.objectContaining({ authorization: `Bearer ${config.reviewerToken}` }),
    }),
    expect.any(Function),
  );
  expect(JSON.parse(send.mock.calls[0][0])).toEqual({
    apiVersion,
    kind: 'TokenReview',
    spec: { token, audiences: [audience] },
  });
});

it('authenticates a replacement Pod with the same pinned Core service account', async () => {
  const token = compact({ 'kubernetes.io': { ...claims['kubernetes.io'], pod: replacementPod } });
  mockReview({
    ...reviewStatus,
    user: {
      ...reviewedUser,
      extra: {
        'authentication.kubernetes.io/pod-name': [replacementPod.name],
        'authentication.kubernetes.io/pod-uid': [replacementPod.uid],
      },
    },
  });
  await expect(verifyCommandTowerCoreWorkload(token, config)).resolves.toBe(true);
});

it.each([
  { aud: [audience, 'other-audience'] },
  { sub: 'system:serviceaccount:other:api-gateway-core' },
  { exp: now + 541 },
  { exp: now },
  { nbf: now + 1 },
  { 'kubernetes.io': { ...claims['kubernetes.io'], pod: { ...corePod, name: 'invalid/name' } } },
  { 'kubernetes.io': { ...claims['kubernetes.io'], pod: { ...corePod, uid: 'invalid-uid' } } },
])('denies an unacceptable signed claim before calling Kubernetes (%j)', async (overrides) => {
  await expect(verifyCommandTowerCoreWorkload(compact(overrides), config)).resolves.toBe(false);
  expect(request).not.toHaveBeenCalled();
});

it.each([
  { coreServiceAccountUid: '' },
  { reviewerToken: '' },
  { reviewerToken: compact() },
  { kubeApiCa: Buffer.alloc(0) },
  { kubeApiOrigin: 'http://kubernetes.default.svc' },
  { kubeApiOrigin: 'https://kubernetes.default.svc/unexpected' },
])('denies missing or invalid reviewer configuration before calling Kubernetes', async (overrides) => {
  await expect(verifyCommandTowerCoreWorkload(compact(), { ...config, ...overrides })).resolves.toBe(false);
  expect(request).not.toHaveBeenCalled();
});

it.each([
  { authenticated: false },
  { audiences: [audience, 'other-audience'] },
  { user: { ...reviewedUser, username: 'different-workload' } },
  { user: { ...reviewedUser, uid: 'different-account' } },
  { user: { ...reviewedUser, extra: { ...reviewedUser.extra, 'authentication.kubernetes.io/pod-uid': [replacementPod.uid] } } },
  { user: { ...reviewedUser, extra: { ...reviewedUser.extra, 'authentication.kubernetes.io/pod-name': [replacementPod.name] } } },
])('denies an unsuccessful or mismatched Kubernetes review (%j)', async (overrides) => {
  mockReview({ ...reviewStatus, ...overrides });
  await expect(verifyCommandTowerCoreWorkload(compact(), config)).resolves.toBe(false);
});

it.each([
  { statusCode: 302 },
  { statusCode: 403 },
  { statusCode: 201, body: 'x'.repeat(32 * 1024 + 1) },
  { statusCode: 201, body: '{' },
])('denies redirects, API errors, oversized replies and malformed replies', async ({ statusCode, body }) => {
  mockReview(reviewStatus, statusCode, body);
  await expect(verifyCommandTowerCoreWorkload(compact(), config)).resolves.toBe(false);
  expect(request).toHaveBeenCalledTimes(1);
});

it('denies a token that expires during the review', async () => {
  mockReview();
  const clock = jest.fn(() => claims.exp).mockReturnValueOnce(now);
  await expect(verifyCommandTowerCoreWorkload(compact(), { ...config, now: clock })).resolves.toBe(false);
});
