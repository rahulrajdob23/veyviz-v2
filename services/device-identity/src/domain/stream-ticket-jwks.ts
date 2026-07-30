import { createHash, createPublicKey } from 'node:crypto';

const DIRECT_READ_AUDIENCE_PREFIX = 'mediamtx-read-direct';

export type StreamTicketJwks = {
  keys: Array<Record<string, unknown>>;
  notAfter: string;
  audience: string[];
};

/**
 * Public verification material for the hub-minted direct-read stream tickets, handed to the
 * connector beside the CA bundle it already persists.
 *
 * Only the public half exists here by construction. The RS256 private key stays in api-gateway
 * (`RTSP_PUBLISH_JWT_PRIVATE_KEY_PEM`); a private PEM placed in this service's variable is
 * rejected rather than silently converted to its public half, so a misconfiguration that mounts
 * the signing key into device-identity fails loudly instead of shipping quietly.
 *
 * `kid` is derived exactly as `RtspAuthService.buildJwks` derives it — sha256 over the canonical
 * JWK JSON, first 16 hex characters — so the connector's `kid` match succeeds against tickets the
 * gateway signs. Verified empirically that node's `createPublicKey(pem).export({ format: 'jwk' })`
 * and jose's `exportJWK` serialise byte-identically for an RSA public key, which is what makes the
 * two independent derivations agree.
 *
 * An absent key returns `undefined`: the response simply omits the field, the connector has
 * nothing to verify a ticket with, and direct delivery stays off. Absence is the fail-closed
 * state, never a fabricated key.
 */
export function buildStreamTicketJwks(input: {
  tenantId: string;
  agentIds: string[];
  notAfter: string;
  publicKeyPem?: string;
}): StreamTicketJwks | undefined {
  const pem = input.publicKeyPem?.replace(/\\n/g, '\n').trim();
  if (!pem) return undefined;
  if (!pem.includes('BEGIN PUBLIC KEY')) {
    throw new Error(
      'STREAM_TICKET_JWT_PUBLIC_KEY_PEM must be an SPKI public key; private key material is refused',
    );
  }
  const jwk = createPublicKey(`${pem}\n`).export({ format: 'jwk' }) as Record<string, unknown>;
  const kid = createHash('sha256').update(JSON.stringify(jwk)).digest('hex').slice(0, 16);
  return {
    keys: [{ ...jwk, use: 'sig', alg: 'RS256', kid }],
    notAfter: input.notAfter,
    audience: [...new Set(input.agentIds)].map(
      (agentId) => `${DIRECT_READ_AUDIENCE_PREFIX}:${input.tenantId}:${agentId}`,
    ),
  };
}
