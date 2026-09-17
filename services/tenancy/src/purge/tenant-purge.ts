import {
  TENANT_PURGE_OWNED_COLLECTIONS,
  type TenantPurgeCommand,
  type TenantPurgeResult,
} from '@veyviz/contracts';

/**
 * The seam the purge steps call, and the reason it is a seam at all.
 *
 * The engine's step table must be drivable with no transport — that is how `TENANT_SUSPEND_STEPS`
 * proves it touches no customer data, and it is how these steps prove the opposite claim: that every
 * owner service was actually asked. A spec constructs the engine with a RECORDING port and asserts
 * the exact command list that crossed it, which is unwritable if the steps reach for a client
 * directly.
 *
 * ONE METHOD, TAKING THE COMMAND NAME. Fourteen methods would be fourteen places for the list in
 * `@veyviz/contracts` to be restated, and a restated list is how a service quietly stops being
 * purged. The command is data here for exactly the same reason the step table derives its steps from
 * `TENANT_PURGE_COMMANDS` rather than enumerating them.
 */
export interface TenantPurgePort {
  /**
   * Send one owner service its purge command and return its answer verbatim.
   *
   * IT DOES NOT INTERPRET, AND IT DOES NOT RETRY. Both belong to the engine: the step maps an answer
   * onto the failure taxonomy the engine owns, and the operation's attempt budget is the only retry
   * budget in this service. An adapter with a budget of its own multiplies out to an unbounded one
   * and hides which layer gave up — the same rule `IamIdentityProvisioner` states for its own seam.
   *
   * A transport fault THROWS; an owner's refusal is RETURNED as `{ok: false}`. The two are different
   * facts and the step disposes of them differently, so collapsing them into one channel would make
   * an unreachable service and a service that refused indistinguishable at the point of decision.
   */
  purge(
    command: string,
    request: { tenantId: string; purgeId: string },
  ): Promise<TenantPurgeResult>;
}

export const TENANT_PURGE_PORT = Symbol('TENANT_PURGE_PORT');

/**
 * Why a purge send failed, in the vocabulary the step maps onto the engine's failure codes.
 *
 * `unserved` IS ITS OWN CASE and is the load-bearing one for this whole lane. Nest answers a
 * `{cmd}` with no registered handler with a fixed string rather than a transport error, and thirteen
 * of the fourteen purge commands are in exactly that position today. Read as an outage it would be
 * retried eight times and then recorded as an exhausted attempt budget, which sends an operator to
 * inspect a healthy service; read as a success it would let a purge march to `DELETED` over services
 * that deleted nothing. It is neither, so it is neither code.
 */
export type TenantPurgeSendFailure = 'unreachable' | 'unserved' | 'timeout';

export class TenantPurgeSendError extends Error {
  constructor(
    readonly kind: TenantPurgeSendFailure,
    readonly command: string,
  ) {
    super(`${command}: ${kind}`);
    this.name = 'TenantPurgeSendError';
  }
}

/**
 * This cell has not been told where an owner service lives.
 *
 * Its own class rather than a `TenantPurgeSendFailure` kind, because it is not a send failure: no
 * send was attempted and none could be. The step maps it onto `purgeTargetUnconfigured`, which is a
 * `CONFIGURATION_BLOCKED_CODES` member, so it PARKS — no attempt spent, re-driven every 30 s, and
 * cleared by the deploy that supplies the key.
 *
 * DECLARED HERE, IN THE PURE SEAM, and thrown by the RPC adapter. The engine has to catch it and
 * must not import the adapter to do so — that file loads `@nestjs/microservices` and reads a CA file
 * at module scope, and the engine is what every spec in this service constructs directly.
 */
export class TenantPurgeTargetUnconfiguredError extends Error {
  constructor(
    readonly command: string,
    readonly envKey: string,
  ) {
    super(`${command}: ${envKey} is not set`);
    this.name = 'TenantPurgeTargetUnconfiguredError';
  }
}

/**
 * Nest's fixed answer for a `{cmd}` no handler is registered for. Matched, never assumed — copied
 * from `iam-identity-provisioner.ts`, which learned the same lesson on the same transport.
 */
export const NO_MESSAGE_HANDLER = /no matching message handler/i;

/**
 * Read an owner's reply to `command` as a `TenantPurgeResult`, or return `undefined` when it is not
 * one.
 *
 * `undefined` IS THE ANTI-FAKE-HANDLER RULE, and it is the whole reason this function exists rather
 * than a cast. A reply of `{ok: true}` with no `deleted` map is refused: a handler that reports
 * success without having enumerated the collections it owns has not demonstrated that it looked, and
 * crediting it would let the purge advance over a service that deleted nothing. That is the exact
 * defect class this lane was written against, so it is refused by the reader rather than by a review.
 *
 * THAT RULE HAD A `{}`-WIDE HOLE, AND THIS IS WHERE IT CLOSES. `{ok: true, deleted: {}}` used to be
 * accepted: it summed to zero, recorded `owner_purged_nothing_left` — a SUCCESS — and moved the purge
 * on toward `DELETED`. A stub returning exactly that is the cheapest thing an implementer can write
 * for an owner with no handler, and it walked the entire fan-out having enumerated nothing. So the
 * reply now has to NAME what it looked at: a count for every entry in
 * `TENANT_PURGE_OWNED_COLLECTIONS[command]`, zero allowed and zero expected on a re-drive, and a map
 * that does not cover them is refused. Naming a collection with a zero says the handler looked there;
 * omitting it says nothing at all, and those are different facts that used to read the same.
 *
 * EXTRA KEYS PASS. An owner reporting beyond its declared collections has still accounted for what it
 * owes, and refusing the surplus would break a handler for being more forthcoming than required.
 *
 * THE COMMAND IS A PARAMETER RATHER THAN READ OFF THE REPLY, because a reply that chose which rule it
 * is measured against is not measured. It is the command the driver is sending, so it comes from
 * `TENANT_PURGE_COMMANDS` — and a command the contract does not declare still gets the floor below
 * rather than a pass, so an undeclared command cannot become the one place `{}` still works.
 *
 * A NON-OBJECT REPLY IS ALSO `undefined`, including `null` and including a bare `true`. An owner that
 * answers something this driver cannot read has not answered.
 */
export function readPurgeResult(reply: unknown, command: string): TenantPurgeResult | undefined {
  if (typeof reply !== 'object' || reply === null) return undefined;
  const value = reply as Record<string, unknown>;
  if (value.ok === true) {
    const deleted = value.deleted;
    if (typeof deleted !== 'object' || deleted === null || Array.isArray(deleted)) return undefined;
    const counts: Record<string, number> = {};
    for (const [collection, count] of Object.entries(deleted as Record<string, unknown>)) {
      // A count that is not a finite number is not a count. Refused rather than coerced to zero:
      // `Number(undefined)` is NaN and `Number(null)` is 0, and either would let a malformed reply
      // read as a well-formed one that happened to delete nothing.
      if (typeof count !== 'number' || !Number.isFinite(count)) return undefined;
      counts[collection] = count;
    }
    const owed = TENANT_PURGE_OWNED_COLLECTIONS[command as TenantPurgeCommand];
    // THE FLOOR, AND IT IS ONLY REACHABLE FROM A COMMAND THE CONTRACT DOES NOT DECLARE — `owed` is
    // typed total over `TenantPurgeCommand`. The vacuous `{}` is refused there too, so a command that
    // reaches the driver ahead of its contract entry does not become the one place a stub still works.
    if (!owed) return Object.keys(counts).length > 0 ? { ok: true, deleted: counts } : undefined;
    if (owed.some((collection) => !Object.prototype.hasOwnProperty.call(counts, collection))) {
      return undefined;
    }
    return { ok: true, deleted: counts };
  }
  if (value.ok === false) {
    const reason = typeof value.reason === 'string' ? value.reason.trim() : '';
    return {
      ok: false,
      // A refusal with no reason is still a refusal — it must never fall through to the success
      // branch — so the reason is defaulted rather than the reply being rejected.
      reason: reason || 'purge_refused_without_reason',
      ...(value.retryable === true ? { retryable: true } : {}),
    };
  }
  return undefined;
}
