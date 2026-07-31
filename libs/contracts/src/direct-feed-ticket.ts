import { createHash, createPublicKey } from 'node:crypto';

/**
 * The one derivation of the direct-feed ticket signing key id, and the one spelling of the
 * direct-read audience.
 *
 * Three programs have to agree on both: api-gateway stamps `kid` into every ticket header it
 * signs, device-identity ships the matching public JWK to the connector on enrolment, and the
 * connector selects a verification key by that exact string (connector
 * `stream_auth.py::_verify`, key lookup on `header["kid"]`). A second implementation of this
 * arithmetic is how the first attempt failed: it hashed the JWK *before* stamping `use`/`alg`
 * while the gateway stamped them first, so it published a `kid` no ticket could ever name and
 * every direct read denied `19_no_hub_verification_key`. Both callers now call this function, so
 * that class of drift is unreachable rather than merely tested for.
 */

export function directReadAudience(tenantId: string, agentId: string) {
  return `mediamtx-read-direct:${tenantId}:${agentId}`;
}

/**
 * Public verification JWK for a hub-minted stream ticket, `kid` included.
 *
 * Only an SPKI *public* key is accepted. `createPublicKey` happily takes a private PEM and hands
 * back its public half, so a signing key mounted into a courier's variable by mistake would be
 * published without complaint; this refuses it instead, because a service that never needs the
 * private half must not be able to hold one silently.
 */
export function streamTicketJwk(publicKeyPem: string): Record<string, unknown> & { kid: string } {
  // Env-delivered PEMs routinely arrive with escaped newlines; a key that only differs by
  // whitespace is still the same key and must not yield a different `kid`.
  const pem = publicKeyPem.replace(/\\n/g, '\n').trim();
  if (!pem.includes('BEGIN PUBLIC KEY')) {
    throw new Error(
      'stream ticket verification key must be an SPKI public key; private key material is refused',
    );
  }
  const exported = createPublicKey(`${pem}\n`).export({ format: 'jwk' }) as Record<string, unknown>;
  // `kid` is sha256 over the JWK *as published minus the kid itself*, so the stamping order here
  // is part of the contract, not formatting: `use` and `alg` are inside the hash.
  const jwk = { ...exported, use: 'sig', alg: 'RS256' };
  return {
    ...jwk,
    kid: createHash('sha256').update(JSON.stringify(jwk)).digest('hex').slice(0, 16),
  };
}
