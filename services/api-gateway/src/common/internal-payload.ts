import {
  type InternalCommandName,
  parseApiGatewayCommandPayload,
} from '@veyviz/contracts';

/**
 * The one field every internal RPC payload carries. Fifteen gateway services
 * each declared a private, byte-identical copy of this; they now compose this
 * one so a change to the internal envelope cannot land in fourteen of them.
 */
export type InternalMessage = {
  internalToken?: string;
};

/**
 * Stamps the shared INTERNAL_SERVICE_TOKEN onto an internal RPC payload.
 *
 * Owners that authenticate the gateway with their own token (device-identity,
 * iam, redis-publisher-lifecycle, service-clients) use
 * `requireOwnerInternalToken` instead — do not route those through here.
 * The token is read per call, not cached, because tests and CSI secret
 * rotation both change it at runtime.
 */
export function withInternalToken<T>(
  payload: T,
): T & { internalToken: string } {
  const internalToken = process.env.INTERNAL_SERVICE_TOKEN?.trim();
  if (!internalToken) {
    throw new Error(
      'INTERNAL_SERVICE_TOKEN is required for internal service calls.',
    );
  }
  return { ...payload, internalToken };
}

/** Token-stamps a payload and validates it against the internal command contract. */
export function withContractPayload<T>(
  command: InternalCommandName,
  payload: T,
): T {
  return parseApiGatewayCommandPayload(
    command,
    withInternalToken(payload),
  ) as T;
}
