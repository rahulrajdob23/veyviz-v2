/**
 * The seam between this aggregate and device-identity, which is the authority for service clients
 * and their certificates.
 *
 * Same shape and same reasoning as `identity-provisioner.ts` one directory up: the interface lives
 * here so this lane can be written and tested, the adapter that actually sends the RPC is wired at
 * the module boundary, and **nothing provides a default**. When the token is absent, the one
 * decision that depends on it (deleting an integration) is REFUSED, not allowed — see
 * `ai-integration.service.ts`.
 */

/**
 * The device-identity commands an adapter must send, pinned here so the spelling cannot drift
 * before the adapter exists. Both already exist in `libs/contracts`
 * (`SERVICE_CLIENT_IDENTITY_COMMANDS`) and are registered in the generated catalog, so this file
 * introduces no new cross-service command and requires no catalog regeneration.
 */
export const AI_SERVICE_CLIENT_COMMANDS = {
  listCertificates: 'service-client.certificates.list',
} as const;

/**
 * The one question this aggregate asks device-identity.
 *
 * It is a QUESTION, not a cached field. `AiIntegrationEntity.certificateSerial` is a reference for
 * humans and for the portal; it is not consulted here, because a stale "no certificate" on our own
 * row is exactly the wrong direction to be wrong in — it would let an integration be deleted while
 * a live certificate still authenticates a vendor into the tenant.
 *
 * Returning a boolean rather than the certificate list is deliberate: certificates are
 * tenant-scoped material and this service has no reason to hold them, so the adapter answers the
 * predicate and keeps the PEMs on the other side of the RPC.
 */
export interface AiServiceClientAuthority {
  hasUnrevokedCertificate(request: { tenantId: string; serviceClientId: string }): Promise<boolean>;
}

export const AI_SERVICE_CLIENT_AUTHORITY = Symbol('AI_SERVICE_CLIENT_AUTHORITY');
