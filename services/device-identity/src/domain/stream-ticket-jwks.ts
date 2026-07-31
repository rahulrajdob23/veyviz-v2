// Deep import on purpose: this module uses `node:crypto`, so the contracts barrel does not
// re-export it (the barrel is bundled for the browser and React Native).
import { directReadAudience, streamTicketJwk } from '@veyviz/contracts/dist/direct-feed-ticket';

export type StreamTicketJwks = {
  keys: Array<Record<string, unknown>>;
  notAfter: string;
  audience: string[];
};

/**
 * Public verification material for the hub-minted direct-read stream tickets, handed to the
 * connector beside the CA bundle it already persists.
 *
 * `publicKeyPem` must be the public half of the *same* key api-gateway signs tickets with
 * (`RTSP_PUBLISH_JWT_PRIVATE_KEY_PEM`), which is why the variable that carries it here is named
 * after it. Any other key publishes a `kid` no ticket names, and every direct read then denies
 * `19_no_hub_verification_key` — the failure this whole module exists to make unrepeatable.
 * Nothing here can detect that mistake; the connector's `kid` lookup fails closed on it.
 *
 * Only the public half exists here by construction. A private PEM placed in this service's
 * variable is rejected by `streamTicketJwk` rather than silently converted to its public half, so
 * a misconfiguration that mounts the signing key into device-identity fails loudly instead of
 * shipping quietly.
 *
 * `kid` and the audience spelling come from `@veyviz/contracts`, which api-gateway's
 * `RtspAuthService.buildJwks` also calls. That shared call is the whole point: the first attempt
 * at this courier re-derived `kid` here and got the stamping order wrong.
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
  const pem = input.publicKeyPem?.trim();
  if (!pem) return undefined;
  return {
    keys: [streamTicketJwk(pem)],
    notAfter: input.notAfter,
    audience: [...new Set(input.agentIds)].map((agentId) =>
      directReadAudience(input.tenantId, agentId),
    ),
  };
}
