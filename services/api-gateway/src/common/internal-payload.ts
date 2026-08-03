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

/**
 * Widens an already-validated DTO to the generic record shape that internal RPC
 * payload types declare.
 *
 * The call sites used to write `dto as unknown as Record<string, unknown>`. That
 * does the same job but is a blank cheque: a double assertion also accepts a
 * string, a number, or an entirely different variable, so swapping the argument
 * for the wrong one still compiles. The `object` constraint here rejects those
 * while still accepting every DTO shape, which an index-signature-based
 * constraint cannot do.
 *
 * This does not validate. Only pass values that a ZodValidationPipe or an
 * equivalent schema check has already accepted.
 */
export function asRpcBody<T extends object>(body: T): Record<string, unknown> {
  return body as unknown as Record<string, unknown>;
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
