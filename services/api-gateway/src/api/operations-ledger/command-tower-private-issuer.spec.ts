import type { RequestUser } from '../../auth/types';
import {
  requestCommandTowerPrivateAssertion, type CommandTowerPrivateIssuerDependencies,
} from './command-tower-private-issuer';

const tenantIssuer = 'https://identity.example.test/keycloak/realms/tenant-a';
const privateIssuerOrigin = 'https://command-tower-issuer.staging.svc.cluster.local:9443';
const suffix = '/veyviz-command-tower-issuer/core-k8s-v3';
const audience = tenantIssuer + suffix;
const endpoint = privateIssuerOrigin + new URL(tenantIssuer).pathname + suffix;
const resource = {
  kind: 'ticket',
  selection: { siteId: 'site-a', registryId: 'camera-a', incidentId: 'incident-a', eventId: 'event-a', cycleId: 'cycle-a' },
};
const assertion = 'dmV5dml6.aXNzdWVy.cHJvb2Y';

function compact(claims: object) {
  return 'eyJhbGciOiJSUzI1NiJ9.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.c2lnbmF0dXJl';
}

function privateResponse(body = assertion, options: { url?: string; redirected?: boolean; status?: number; type?: string } = {}) {
  const response = new Response(body, {
    status: options.status ?? 200,
    headers: { 'content-type': options.type ?? 'application/jwt' },
  });
  Object.defineProperties(response, {
    url: { value: options.url ?? endpoint },
    redirected: { value: options.redirected ?? false },
  });
  return response;
}

function fixture() {
  const exp = Math.floor(Date.now() / 1000) + 120;
  const raw = { iss: tenantIssuer, sub: 'actor-a', sid: 'session-a', jti: 'token-a', azp: 'hub-web', aud: ['hub-api'], exp };
  const original = compact(raw);
  const workload = compact({ aud: [audience], exp });
  const user: RequestUser = {
    tenantId: 'tenant-a', sub: raw.sub, principalType: 'user', authnMethod: 'bearer', sid: raw.sid, jti: raw.jti,
    roles: ['viewer'], permissions: ['operations.ledger.read'], raw,
  };
  const request = { user, headers: { authorization: 'Bearer ' + original } };
  const proof = jest.fn(async (_audience: string, _signal: AbortSignal) => workload);
  const fetch = jest.fn(async (_url: Parameters<typeof globalThis.fetch>[0], _init?: RequestInit) => privateResponse());
  const deps: CommandTowerPrivateIssuerDependencies = {
    enabled: true, tenantIssuer, privateIssuerOrigin, proofSource: { readCoreProjectedProof: proof }, fetch,
  };
  return { request, original, workload, proof, fetch, deps };
}

describe('Gateway Command Tower private issuer', () => {
  it('leaves Command Tower private issuer default off without reading credentials', async () => {
    const f = fixture();
    await expect(requestCommandTowerPrivateAssertion(f.request, resource, { ...f.deps, enabled: undefined })).resolves.toBeNull();
    await expect(requestCommandTowerPrivateAssertion(f.request, resource, { ...f.deps, proofSource: undefined })).resolves.toBeNull();
    await expect(requestCommandTowerPrivateAssertion(f.request, resource, { ...f.deps, fetch: undefined })).resolves.toBeNull();
    expect(f.proof).not.toHaveBeenCalled();
    expect(f.fetch).not.toHaveBeenCalled();
  });

  it('sends Command Tower private issuer only to the pinned Core endpoint with separate browser and workload credentials', async () => {
    const f = fixture();
    await expect(requestCommandTowerPrivateAssertion(f.request, resource, f.deps)).resolves.toBe(assertion);
    const [seenAudience, deadline] = f.proof.mock.calls[0];
    expect(seenAudience).toBe(audience);
    expect(deadline).toBeInstanceOf(AbortSignal);
    const [target, request] = f.fetch.mock.calls[0];
    expect(target).toBe(endpoint);
    expect(request).toMatchObject({
      method: 'POST', redirect: 'error', signal: deadline,
      headers: { authorization: 'Bearer ' + f.workload, accept: 'application/jwt', 'content-type': 'application/json' },
    });
    expect(JSON.parse(String(request?.body))).toEqual({ version: 3, originalAccessToken: f.original, resource });
    expect(f.fetch).toHaveBeenCalledTimes(1);
  });

  it('rejects Command Tower private issuer requests with an altered browser header or missing guard session', async () => {
    const f = fixture();
    const changed = compact({ ...f.request.user.raw, sid: 'other-session' });
    await expect(requestCommandTowerPrivateAssertion(
      { ...f.request, headers: { authorization: 'Bearer ' + changed } }, resource, f.deps,
    )).resolves.toBeNull();
    await expect(requestCommandTowerPrivateAssertion(
      { ...f.request, user: { ...f.request.user, sid: undefined } }, resource, f.deps,
    )).resolves.toBeNull();
    await expect(requestCommandTowerPrivateAssertion(
      { ...f.request, user: { ...f.request.user, principalType: 'client' } }, resource, f.deps,
    )).resolves.toBeNull();
    expect(f.proof).not.toHaveBeenCalled();
  });

  it('rejects Command Tower private issuer before reading Core proof for another realm or expired browser state', async () => {
    const f = fixture();
    await expect(requestCommandTowerPrivateAssertion(f.request, resource, { ...f.deps, tenantIssuer: tenantIssuer + '/' })).resolves.toBeNull();
    await expect(requestCommandTowerPrivateAssertion(
      { ...f.request, user: { ...f.request.user, tenantId: 'tenant-b' } }, resource, f.deps,
    )).resolves.toBeNull();
    await expect(requestCommandTowerPrivateAssertion(
      { ...f.request, user: { ...f.request.user, raw: { ...f.request.user.raw, exp: 0 } } }, resource, f.deps,
    )).resolves.toBeNull();
    expect(f.proof).not.toHaveBeenCalled();
  });

  it('rejects Command Tower private issuer whenever the configured origin is public, insecure or contains a path', async () => {
    const f = fixture();
    for (const origin of ['https://identity.example.test', 'http://issuer.staging.svc.cluster.local', privateIssuerOrigin + '/extra']) {
      await expect(requestCommandTowerPrivateAssertion(f.request, resource, { ...f.deps, privateIssuerOrigin: origin })).resolves.toBeNull();
    }
    expect(f.proof).not.toHaveBeenCalled();
  });

  it('requires Command Tower private issuer full canonical exact ticket detail', async () => {
    const f = fixture();
    await expect(requestCommandTowerPrivateAssertion(f.request, {
      ...resource, selection: { ...resource.selection, callerScope: 'untrusted' },
    }, f.deps)).resolves.toBeNull();
    await expect(requestCommandTowerPrivateAssertion(f.request, { kind: 'drilldown', query: {} }, f.deps)).resolves.toBeNull();
    expect(f.proof).not.toHaveBeenCalled();
  });

  it('refuses Command Tower private issuer missing, overlapping, expired, or out-of-audience workload credentials', async () => {
    const f = fixture();
    const exp = Math.floor(Date.now() / 1000) + 120;
    const tokenOptions = [
      null, f.original, compact({ aud: [audience], exp: 0 }),
      compact({ aud: [audience, 'other-audience'], exp }), compact({ aud: audience, exp }),
    ];
    for (const selected of tokenOptions) {
      const deps = { ...f.deps, proofSource: { readCoreProjectedProof: async () => selected } };
      await expect(requestCommandTowerPrivateAssertion(f.request, resource, deps)).resolves.toBeNull();
    }
    expect(f.fetch).not.toHaveBeenCalled();
  });

  it('does not retry Command Tower private issuer redirects, origin changes, or unavailable transport', async () => {
    const f = fixture();
    f.fetch.mockResolvedValueOnce(privateResponse(assertion, { redirected: true }));
    f.fetch.mockResolvedValueOnce(privateResponse(assertion, { url: tenantIssuer }));
    f.fetch.mockRejectedValueOnce(new Error('transport refused'));
    for (let i = 0; i < 3; i++) {
      await expect(requestCommandTowerPrivateAssertion(f.request, resource, f.deps)).resolves.toBeNull();
    }
    expect(f.fetch).toHaveBeenCalledTimes(3);
  });

  it('does not return Command Tower private issuer bounced credentials or non-assertion bodies', async () => {
    const f = fixture();
    const invalid = [
      privateResponse(f.original), privateResponse(f.workload), privateResponse('a'.repeat(4097)),
      privateResponse(assertion, { type: 'application/json' }), privateResponse(assertion, { status: 403 }),
    ];
    for (const response of invalid) {
      f.fetch.mockResolvedValueOnce(response);
      await expect(requestCommandTowerPrivateAssertion(f.request, resource, f.deps)).resolves.toBeNull();
    }
  });

  it('bounds Command Tower private issuer waiting when the injected Core proof source stalls', async () => {
    const f = fixture();
    let deadline: AbortSignal | undefined;
    const deps = { ...f.deps, proofSource: {
      readCoreProjectedProof: (_audience: string, signal: AbortSignal) => {
        deadline = signal;
        return new Promise<string | null>(() => undefined);
      },
    } };
    await expect(requestCommandTowerPrivateAssertion(f.request, resource, deps)).resolves.toBeNull();
    expect(deadline?.aborted).toBe(true);
    expect(f.fetch).not.toHaveBeenCalled();
  });
});
