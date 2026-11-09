import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ClientProxy, ClientProxyFactory, Transport } from '@nestjs/microservices';
import { existsSync, readFileSync } from 'node:fs';
import type { ConnectionOptions } from 'node:tls';
import { firstValueFrom, timeout } from 'rxjs';
import {
  IAM_PROVISIONER_COMMANDS,
  type AdministratorInvitation,
  type IdentityProvisionRequest,
  type InvitationState,
  type TenancyIdentityProvisioner,
} from './identity-provisioner';
import { TENANT_SLUG_PATTERN } from './models/tenant.model';
import {
  TENANCY_DETAIL_CODES,
  TENANCY_EVIDENCE_REF_PATTERN,
  TENANCY_OPERATION_ERROR_CODES,
  TenancyStepError,
  type TenancyDetailCode,
} from './tenant-operation.engine';

/**
 * The IAM half of the saga's identity steps, over internal RPC.
 *
 * WHY THIS IS A SEPARATE FILE FROM `identity-provisioner.ts`. That file is the seam — the
 * interface, the token and the command names — and `tenant-operation.engine.ts` imports it. This
 * adapter imports the engine back, for the failure taxonomy the engine owns. Putting the two in one
 * file would make `engine -> provisioner -> engine` a require cycle, which under CommonJS is fine
 * right up until somebody reads an engine constant at module scope and gets `undefined` at boot.
 * One extra file removes the trap instead of documenting it.
 *
 * SHAPE COPIED FROM `services/device-identity/src/domain/iam-device-runtime.client.ts`, which is
 * the repo's existing service-to-IAM caller: the same env keys, the same `ClientProxyFactory` TCP
 * client, the same close-and-recreate on a transient transport error, the same token resolution
 * (file first, then value). Deviating from it would mean two different answers in this repo to
 * "how does a service call IAM".
 *
 * WHAT IT DELIBERATELY DOES NOT DO:
 *
 * - It does not retry a refusal, and it does not run a retry budget of its own. The operation
 *   engine already retries a step with exponential backoff under a bounded attempt count; a second
 *   budget nested inside the first multiplies out to an unbounded one and hides which layer gave up.
 * - It does not carry a circuit breaker. One saga worker driving tens of in-flight creates does not
 *   generate the call volume a breaker exists to shed, and the engine's backoff already spaces
 *   attempts out. `libs/internal-rpc` is therefore NOT a dependency of this service — see the note
 *   in the lane report.
 * - It never sends a password or a client secret. Invitation calls carry the first administrator's
 *   email, and the purge permission check carries the stored approving operator's principal id.
 *   Other calls converge realm/client/role structure. `preserveExistingPasswords` exists on the Helm bootstrap
 *   path for the incident where an upgrade reset operator passwords, and nothing on this path can
 *   repeat it: no method here sends, generates, receives or logs a credential. The invitation
 *   commands mail a one-time Keycloak action link and this side never sees the token.
 * - It never puts an email address in a `detailSafe`, an `evidenceRef` or a log line. Those land
 *   in `tenant_operations`, which is a CROSS-TENANT collection every platform operator can read,
 *   and a customer's administrator's address is business data. What gets recorded is a code from
 *   the closed vocabulary; what gets logged is the realm and IAM's own operator-safe reason.
 */

/**
 * The realm roles a tenant realm gets, matching the ones the Helm identity bootstrap already
 * creates for every realm (`deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml`,
 * `ensureRealmRole('admin')` / `ensureRealmRole('viewer')`).
 *
 * Fixed rather than derived from the plan on purpose: these are KEYCLOAK realm roles, which carry
 * nothing but a name, and the per-plan authorization that actually decides what a user may do is
 * IAM's own role/binding model — step 5's job, not this one's. Deriving realm roles from a plan
 * would put the entitlement decision in two systems.
 */
export const TENANT_REALM_ROLES = ['admin', 'viewer'] as const;

const IAM_TLS_ENV_KEY = 'IAM_SERVICE_TLS_ENABLED';
const DEFAULT_CA_PATH = '/run/internal-http-pki/internal-http-ca.crt';

/** Nest's fixed answer for a `{ cmd }` no handler is registered for. Matched, never assumed. */
const NO_MESSAGE_HANDLER = /no matching message handler/i;

type ConvergeResourceResult = { resource?: unknown; outcome?: unknown };

/** The half of IAM's `KeycloakConvergeResult` this adapter reads. Duplicated, not imported: */
/* `services/iam` is another lane's owned path and `@veyviz/tenancy` must not depend on it. */
type ConvergeResult = {
  success?: unknown;
  realm?: unknown;
  results?: unknown;
  failedResource?: unknown;
  reason?: unknown;
};

@Injectable()
export class IamIdentityProvisioner implements TenancyIdentityProvisioner, OnModuleDestroy {
  private readonly logger = new Logger(IamIdentityProvisioner.name);
  private client: ClientProxy;
  private readonly host = process.env.IAM_SERVICE_HOST?.trim() || 'iam-service';
  private readonly port = positiveInt(process.env.IAM_SERVICE_PORT, 7013);
  /**
   * Pack 03 sizes the whole identity step at "30-60 s" across three calls, so 30 s per call is
   * generous rather than tight. It stays well inside the engine's 60 s lease, which is renewed at a
   * third of its length while a step runs, so a slow Keycloak cannot cost this worker its claim.
   */
  private readonly rpcTimeoutMs = positiveInt(process.env.TENANCY_IAM_RPC_TIMEOUT_MS, 30_000);

  constructor() {
    this.client = this.createClient();
  }

  async resolvePurgeOperatorPermission(operatorRealm: string, principalId: string): Promise<boolean> {
    const result = await this.send('iam.permissions.resolve', operatorRealm, {
      principalType: 'user', principalId,
    });
    if (!isRecord(result) || !Array.isArray(result.data) || !result.data.every(value => typeof value === 'string')) {
      throw new Error('IAM purge permission response is malformed');
    }
    return result.data.includes('platform.tenants.purge');
  }

  /**
   * `realm = slug` (pack 03 step 3), and the realm is the ONLY tenant string these calls carry.
   *
   * IAM reads the realm off the envelope `tenantId` and validates it against its own realm grammar;
   * the tenant aggregate id is meaningless to Keycloak and is deliberately not sent.
   */
  ensureRealm(request: IdentityProvisionRequest) {
    return this.converge(IAM_PROVISIONER_COMMANDS.ensureRealm, request, {
      displayName: request.displayName,
    });
  }

  ensureClients(request: IdentityProvisionRequest) {
    // Customer creation uses the same default-off native sign-in policy as the Gateway.
    return this.converge(IAM_PROVISIONER_COMMANDS.ensureClients, request, {
      nativeCredentialLoginEnabled: process.env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED === 'true',
    });
  }

  ensureRealmRoles(request: IdentityProvisionRequest) {
    return this.converge(IAM_PROVISIONER_COMMANDS.ensureRealmRoles, request, {
      roles: [...TENANT_REALM_ROLES],
    });
  }

  /**
   * `iam.tenant.bootstrap-roles` DOES NOT EXIST YET. It is L2's to build, and until it does this
   * call reaches IAM, finds no handler and fails the step with
   * `tenancy_identity_command_unserved` — a code of its own, loud, terminal, and impossible to
   * mistake for either an outage or a bad request.
   *
   * The command is still SENT rather than short-circuited here. A local `throw` would be a second
   * place that has to be found and deleted on the day the handler lands, and the failure it
   * produced would be this service's opinion rather than IAM's answer. Sending it means the step
   * starts working the moment L2 registers the handler, with no change on this side.
   *
   * The request carries the entitlement snapshot pointer (`planId`, `entitlementRevision`) and NO
   * role list: the permission sets are derived by IAM from the snapshot, never supplied by the
   * caller. See `docs/platform/multi-tenant-provisioning/delivery/contract-requests/l1-2.md`.
   */
  bootstrapTenantRoles(request: IdentityProvisionRequest, acceptForeignRoles: boolean) {
    return this.converge(
      IAM_PROVISIONER_COMMANDS.bootstrapTenantRoles,
      request,
      {
        tenantAggregateId: request.tenantId,
        planId: request.planId,
        entitlementRevision: request.entitlementRevision,
        // Sent, never logged. `converge` below logs the command, the realm and a closed-vocabulary
        // detail code on a rejection — none of which is this body — so the capability has no path
        // into a log line from here.
        //
        // Spread rather than assigned, so an absent capability sends NO KEY instead of an explicit
        // `undefined`. IAM's bootstrap handler refuses unknown body fields by name, and a serialized
        // `undefined` is the kind of thing that reads as present to one JSON codec and absent to the
        // next.
        ...(request.entitlementReadCapability
          ? { entitlementReadCapability: request.entitlementReadCapability }
          : {}),
      },
      acceptForeignRoles,
    );
  }

  /**
   * Pack 04 WI-2/WI-3: create the account if absent, mail the one-time link, record the invitation.
   * ONE call, not two — `iam.users.invite` composes the account create (`l2-5.md`).
   *
   * A `success: false` reply is NOT an exception on the wire, so it would sail straight past
   * `toStepError` and be read as a completed dispatch. Every reply is therefore classified here,
   * and the DEFAULT for an answer nobody recognises is retryable — the same inversion, for the same
   * reason, that `converge` documents at length: reporting a dispatch that did not happen leaves a
   * tenant reaching ACTIVE with nobody invited, and nothing retries it because nothing failed.
   */
  async inviteAdministrator(
    request: IdentityProvisionRequest,
    invitation: AdministratorInvitation,
  ): Promise<{ alreadyAccepted: boolean }> {
    const result = await this.send(
      IAM_PROVISIONER_COMMANDS.inviteUser,
      request.slug,
      {
        email: invitation.email,
        role: invitation.role,
        createdByOperationId: invitation.operationId,
      },
      invitation.actorId,
    );

    const reason = invitationReason(result, request.slug, invitation);
    // Two different successes, told apart rather than collapsed: a link was mailed, or the human
    // had already set a password and there was nothing to mail. Both mean the saga may proceed;
    // recording the second as "dispatched" would put a message on the timeline that never went.
    if (reason === undefined) return { alreadyAccepted: false };
    if (reason === ALREADY_ACCEPTED) return { alreadyAccepted: true };
    const disposition = INVITATION_DISPOSITIONS[reason] ?? UNRECOGNISED_INVITATION_REPLY;
    // SANITIZED, and the sanitizer is the only reason a reply's own words may be written at all.
    // See `SAFE_REASON_CODE` for exactly what it admits and what it drops.
    this.logger.warn(
      `${IAM_PROVISIONER_COMMANDS.inviteUser} did not dispatch for realm ${request.slug}: ${
        SAFE_REASON_CODE.test(reason) ? reason : disposition.detailSafe
      }`,
    );
    throw new TenancyStepError(disposition.code, disposition.detailSafe, disposition.retryable);
  }

  /**
   * The activation read (`pack-04:80-85`). Returns what IAM said; it does not decide.
   *
   * The verdict lives in the `activate` step because that is where the rule is written, and a
   * transport that also judged would put half the rule here and half there.
   */
  async readInvitation(request: IdentityProvisionRequest, email: string): Promise<InvitationState> {
    const result = await this.send(IAM_PROVISIONER_COMMANDS.getInvitation, request.slug, { email });
    if (!isRecord(result)) {
      throw new TenancyStepError(
        TENANCY_OPERATION_ERROR_CODES.invitationDispatchIncomplete,
        TENANCY_DETAIL_CODES.invitationReplyMalformed,
        true,
      );
    }
    const view = result as {
      success?: unknown;
      status?: unknown;
      degraded?: unknown;
      reason?: unknown;
    };
    // `success: false` with `invitation_not_found` is a real answer, not a malformed one: it means
    // no invitation exists for this address. It is reported as a status the step can refuse rather
    // than as a transport fault, so the timeline says what is wrong instead of "IAM was unreadable".
    const status =
      typeof view.status === 'string' && view.status.trim()
        ? view.status
        : view.success === false
          ? 'absent'
          : '';
    if (!status) {
      throw new TenancyStepError(
        TENANCY_OPERATION_ERROR_CODES.invitationDispatchIncomplete,
        TENANCY_DETAIL_CODES.invitationReplyMalformed,
        true,
      );
    }
    return {
      status,
      // `=== true`, and the polarity was checked against IAM's source rather than guessed. Its
      // clean path returns `{ success: true, ...view(stored) }` with NO `degraded` key at all and
      // only ever ADDS `degraded: true` when it could not read Keycloak, so treating an absent
      // field as degraded would mark every healthy invitation unreadable and park activation for
      // ever.
      degraded: view.degraded === true,
      ...(typeof view.reason === 'string' ? { reason: view.reason } : {}),
    };
  }

  async onModuleDestroy() {
    await this.client.close();
  }

  /**
   * A step succeeds ONLY on a reply this adapter has read and recognised as a completed converge.
   *
   * The previous shape refused exactly one reply — `success === false` — and returned success for
   * every other value. `undefined`, `null`, `[]`, `{}`, `{ success: 'true' }` and a converge for
   * somebody else's realm all reached the success return. That is the worst available failure on
   * this seam: the engine records identity provisioning as done, the saga walks on, and a tenant
   * reaches ACTIVE with no realm, no clients and no roles — a customer invited into a login that
   * does not exist. Nothing retries it, because nothing thinks anything failed.
   *
   * So the default is inverted: anything not positively recognised is a RETRYABLE upstream failure,
   * which is the disposition this file's own classifier already documents for an unknown answer.
   * The diagnosis goes to the SERVICE LOG; `detailSafe` is a closed vocabulary this file does not
   * get to extend at runtime.
   */
  private async converge(
    command: string,
    request: IdentityProvisionRequest,
    body: Record<string, unknown>,
    /**
     * Whether a `foreign` outcome is a completed converge. Only the repair drive says yes; see
     * `TenancyIdentityProvisioner.bootstrapTenantRoles`. Defaulted false so the three realm-structure
     * converges — which have no reason to meet one — refuse it rather than inherit the permission.
     */
    acceptForeignRoles = false,
  ): Promise<{ evidenceRefs?: string[]; smtpConfigured?: boolean }> {
    const result = await this.send(command, request.slug, body);
    let rejection = convergeRejection(result, request.slug, acceptForeignRoles);
    if (
      !rejection &&
      command === IAM_PROVISIONER_COMMANDS.ensureClients &&
      body.nativeCredentialLoginEnabled === true
    ) {
      const completed = new Set(
        ((result as ConvergeResult).results as ConvergeResourceResult[])
          .filter((entry) => ['created', 'converged', 'unchanged'].includes(String(entry.outcome)))
          .map((entry) => entry.resource),
      );
      const native = 'client:hub-mobile-native-direct';
      if (
        [native, `${native}/protocol-mappers`, `${native}/default-client-scopes`, `${native}/optional-client-scopes`]
          .some((resource) => !completed.has(resource))
      ) {
        rejection = TENANCY_DETAIL_CODES.iamConvergeIncomplete;
      }
    }
    if (rejection) {
      const detail = isRecord(result)
        ? ((result as ConvergeResult).failedResource ?? (result as ConvergeResult).reason)
        : undefined;
      this.logger.warn(
        `${command} did not converge for realm ${request.slug} (${rejection}): ${
          typeof detail === 'string' ? detail : 'no resource reported'
        }`,
      );
      // A CONFIGURATION GAP IS NOT AN INCOMPLETE CONVERGE, and collapsing the two is what made a
      // missing ConfigMap key a permanently FAILED customer. IAM answered, correctly, that the
      // entitlement authority is not configured on this deployment; retrying that eight times
      // supplies no key, and the `tenancy_attempts_exhausted` it lands on is a state the claim query
      // never selects again — so the deploy that fixed it moved nothing. Parked instead: it costs no
      // attempt, says which value is missing, and re-drives itself every 30 s.
      const configuration = configurationBlocker(result);
      if (configuration) {
        throw new TenancyStepError(
          TENANCY_OPERATION_ERROR_CODES.identityEntitlementUnconfigured,
          configuration,
          false,
        );
      }
      // A COLLISION IS NOT AN INCOMPLETE CONVERGE. IAM answered, completely and correctly: the role
      // is there and somebody else wrote it. Re-running finds the same role, so eight attempts buy
      // nothing but delay before the operator sees the reason. `upstreamRejected` for the same
      // disposition it already carries — an answer, and a refusal.
      if (rejection === TENANCY_DETAIL_CODES.iamRoleForeign) {
        throw new TenancyStepError(
          TENANCY_OPERATION_ERROR_CODES.upstreamRejected,
          rejection,
          false,
        );
      }
      throw new TenancyStepError(
        TENANCY_OPERATION_ERROR_CODES.identityConvergeFailed,
        rejection,
        true,
      );
    }

    // `smtpConfigured` is reported by `iam.keycloak.ensure-realm` alone, so on every other command
    // this stays absent. Read as a strict boolean rather than coerced: an IAM that stopped
    // reporting it must not read as "SMTP is configured" — see how the dispatch step treats
    // `undefined` (it refuses).
    const smtpConfigured = isRecord(result) ? result.smtpConfigured : undefined;
    return {
      evidenceRefs: evidenceRefsFrom(result),
      ...(typeof smtpConfigured === 'boolean' ? { smtpConfigured } : {}),
    };
  }

  private async send(
    command: string,
    realm: string,
    body: Record<string, unknown>,
    /**
     * The human whose request caused this call, for IAM's own audit trail. Envelope, never body —
     * IAM reads `payload.actorId` and it is optional there.
     *
     * Only the invitation commands carry one, and that asymmetry is the point: the three converges
     * describe realm structure and are driven by the saga rather than by a person, while an
     * invitation mails a credential-equivalent link to a human and IAM writes an audit row for it.
     * A row that says a platform service did it, with no operator named, is a weaker record than
     * the one this service can supply for free.
     */
    actorId?: string,
  ): Promise<unknown> {
    // Read per call, never cached: the token arrives by CSI file mount and is rotated under a
    // running pod. A value captured at construction would keep authenticating with the old one
    // until the next restart, which is a failure that only shows up hours after the rotation.
    //
    // Inside the taxonomy, not outside it. A raw throw from here reached the engine as
    // `tenancy_unexpected_step_error`, which is the code for "nobody knows" — so a broken secret
    // mount on THIS pod read as an unexplained crash and sent the on-call to inspect IAM. The
    // message is NOT logged: it can name a mount path, and this line is written by a service that
    // handles other tenants' data.
    let message: Record<string, unknown>;
    try {
      message = {
        internalToken: readIamToken(),
        tenantId: realm,
        body,
        ...(actorId ? { actorId } : {}),
      };
    } catch {
      this.logger.error(
        `${command} was not sent: this pod cannot read its iam internal service token`,
      );
      throw new TenancyStepError(
        TENANCY_OPERATION_ERROR_CODES.identityTokenUnavailable,
        TENANCY_DETAIL_CODES.iamTokenUnavailable,
        true,
      );
    }
    try {
      return await this.sendOnce(command, message);
    } catch (error) {
      if (!isTransientTransportError(error)) throw this.toStepError(command, error);
      // One reconnect, not a retry budget: a Nest TCP client whose socket died stays dead for every
      // subsequent send, so without this the engine's own retries would each fail instantly against
      // the same broken socket and exhaust the attempt budget without ever reaching IAM.
      await this.client.close().catch(() => undefined);
      this.client = this.createClient();
      try {
        return await this.sendOnce(command, message);
      } catch (retried) {
        throw this.toStepError(command, retried);
      }
    }
  }

  private sendOnce(command: string, message: Record<string, unknown>) {
    return firstValueFrom(
      this.client.send({ cmd: command }, message).pipe(timeout(this.rpcTimeoutMs)),
    );
  }

  /**
   * `protected` and four lines so a spec can drive this adapter over a fake socket without the
   * production path gaining a constructor parameter or an injection token. Same reason and same
   * shape as `TenantOperationEngine.stepsFor`. Everything the specs actually exercise — the token
   * read, the classification, the reconnect, the evidence filter — is the production path unchanged.
   */
  protected createClient(): ClientProxy {
    return ClientProxyFactory.create({
      transport: Transport.TCP,
      options: {
        host: this.host,
        port: this.port,
        tlsOptions: internalClientTlsOptions(this.host),
      },
    });
  }

  /**
   * Three dispositions, and the difference between them is the whole point of this method.
   *
   * 1. NO HANDLER — IAM answered that it does not serve this command. Terminal, with its own code,
   *    because retrying never registers a handler and an operator has to be told the truth: this
   *    build calls a command the other side has not shipped.
   * 2. REFUSED — IAM read the request and returned a 4xx. Terminal: the same request will be
   *    refused identically forever, so spending eight attempts on it only delays the fix.
   * 3. EVERYTHING ELSE — unreachable, timed out, 5xx, or an error shape nobody here recognises.
   *    Retryable, and that is the deliberate DEFAULT: mistaking an outage for a refusal strands a
   *    half-provisioned tenant on a human, while mistaking a refusal for an outage costs the
   *    attempt budget and then records `tenancy_attempts_exhausted`. Only one of those is quiet.
   *
   * The reason is logged and never persisted. The operation record is a cross-tenant timeline, so
   * `detailSafe` carries a code from the closed vocabulary and diagnosis stays in the service log.
   */
  private toStepError(command: string, error: unknown): TenancyStepError {
    if (error instanceof TenancyStepError) return error;
    const text = errorText(error);
    const status = statusOf(error);

    // ONLY when no status was stated. Nest's `ServerTCP` rejects an unregistered pattern with the
    // bare sentence and nothing else — no Error, no status — so a status-BEARING error that happens
    // to quote that sentence is a different animal: an IAM 500 whose body relays it, or a proxy
    // echoing an upstream message. Matching on the text alone turned that transient into a terminal
    // `tenancy_identity_command_unserved` and failed the tenant permanently. A 5xx stays retryable
    // no matter what it says.
    if (status === undefined && NO_MESSAGE_HANDLER.test(text)) {
      this.logger.error(
        `${command} is not served by the iam service: no message handler is registered for it`,
      );
      return new TenancyStepError(
        TENANCY_OPERATION_ERROR_CODES.identityCommandUnserved,
        TENANCY_DETAIL_CODES.iamCommandNotServed,
        false,
      );
    }

    if (status !== undefined && status >= 400 && status < 500) {
      this.logger.error(`${command} was refused by the iam service with status ${status}`);
      return new TenancyStepError(
        TENANCY_OPERATION_ERROR_CODES.upstreamRejected,
        TENANCY_DETAIL_CODES.iamRejectedRequest,
        false,
      );
    }

    // The name/status, never the free text: a driver or vendor error quotes the request that
    // caused it, and this line is written by a service that handles other tenants' data.
    this.logger.warn(
      `${command} did not reach the iam service (status ${status ?? 'none'}); the step will be retried`,
    );
    return new TenancyStepError(
      TENANCY_OPERATION_ERROR_CODES.upstreamUnavailable,
      TENANCY_DETAIL_CODES.iamUnreachable,
      true,
    );
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

type InvitationDisposition = {
  code: string;
  detailSafe: TenancyDetailCode;
  retryable: boolean;
};

/**
 * Every refusal reason `l2-5.md` documents, mapped to what the saga should DO about it.
 *
 * The reasons are IAM's closed operator-safe vocabulary (`INVITATION_REASONS` in
 * `services/iam/src/domain/tenant-invitation.service.ts`) plus the `keycloak_actions_email_*`
 * family, which is dynamic (`..._failed_<status>`) and is therefore matched by prefix below rather
 * than enumerated here.
 *
 * WHY THE TERMINAL SET COLLAPSES INTO TWO CODES RATHER THAN NINE. `detailSafe` is a closed
 * vocabulary persisted on a cross-tenant timeline, so IAM's reason string cannot be relayed
 * verbatim — `safeDetail` would replace it with the withheld marker. What matters on the timeline
 * is the ACTION, and there are two: `invitation_request_invalid` means this service sent something
 * IAM will not accept and the defect is on THIS side, while `invitation_refused` means IAM read a
 * real request and refused it over the state of the account, which only an operator can resolve.
 * The exact reason is written to the service log on every refusal, which is where the diagnosis
 * belongs and where `converge` already puts its own.
 *
 * DECLARED CEILING: `invitation_account_not_owned` — an account already exists at this address and
 * IAM cannot show it created it — lands in `invitation_refused` with everything else in that
 * family. It is the most likely of them in practice (it is what `iam.users.create` followed by an
 * invite produces), and an operator reading the timeline learns "IAM refused, go look" rather than
 * "an account is already there". They then read the log line. Giving it its own code is a
 * vocabulary change worth making the first time somebody actually hits it.
 */
const INVITATION_DISPOSITIONS: Readonly<Record<string, InvitationDisposition>> = {
  // --- retryable: nothing durable is wrong, the send simply did not complete -----------------
  //
  // `invitation_resend_limit` is RETRYABLE ON PURPOSE and `l2-5.md` says so in as many words: as
  // many links as may be simultaneously live already are, and it clears once every minted link has
  // expired. It has its own detail code because the wait is measured in HOURS while the engine's
  // backoff is capped at 60 s over a bounded attempt count — so this one will realistically exhaust
  // the budget and land on `tenancy_attempts_exhausted` carrying this detail. That is the honest
  // outcome: the operation failed, the reason is on the record, and a re-drive after the link
  // window succeeds. It is NOT recorded as terminal, which is what the contract forbids.
  invitation_resend_limit: {
    code: TENANCY_OPERATION_ERROR_CODES.invitationDispatchIncomplete,
    detailSafe: TENANCY_DETAIL_CODES.invitationResendLimit,
    retryable: true,
  },
  // Somebody else moved the invitation between IAM's read and its write. Nothing was sent and
  // nothing was overwritten — retryable by construction.
  invitation_state_changed: {
    code: TENANCY_OPERATION_ERROR_CODES.invitationDispatchIncomplete,
    detailSafe: TENANCY_DETAIL_CODES.invitationSendIncomplete,
    retryable: true,
  },
  // The row is claimed for revocation and the delete has not been confirmed. Re-driving is what
  // settles it; it is not a state this saga can act on any other way.
  invitation_revocation_incomplete: {
    code: TENANCY_OPERATION_ERROR_CODES.invitationDispatchIncomplete,
    detailSafe: TENANCY_DETAIL_CODES.invitationSendIncomplete,
    retryable: true,
  },
  // The account was deleted out from under the row. `l2-5.md`: "the next `invite` builds a fresh
  // account and proceeds" — so this is precisely a retry.
  invitation_account_missing: {
    code: TENANCY_OPERATION_ERROR_CODES.invitationDispatchIncomplete,
    detailSafe: TENANCY_DETAIL_CODES.invitationSendIncomplete,
    retryable: true,
  },
  // Keycloak was asked to mail the link and did not. The invitation ROW exists (IAM writes it
  // before the mail), so the step re-drives and the resend is the recovery. Collapsed from the
  // whole `keycloak_actions_email_*` family by `invitationReason`, because the HTTP status is part
  // of the reason string and enumerating them would be a table of every status Keycloak can return.
  keycloak_actions_email: {
    code: TENANCY_OPERATION_ERROR_CODES.invitationDispatchIncomplete,
    detailSafe: TENANCY_DETAIL_CODES.invitationSendIncomplete,
    retryable: true,
  },
  // IAM could not read its own binding store, so it refused rather than guessing. An outage.
  invitation_binding_check_failed: {
    code: TENANCY_OPERATION_ERROR_CODES.invitationDispatchIncomplete,
    detailSafe: TENANCY_DETAIL_CODES.invitationSendIncomplete,
    retryable: true,
  },

  // --- terminal: this service sent something IAM will not accept -----------------------------
  //
  // Both are defects on THIS side and both are unreachable today — `normalizeCreateInput` refuses
  // an address IAM's grammar would refuse, and the role is a literal. They are mapped rather than
  // left to the default because "unreachable" is a statement about today's code, and the default
  // is retryable: a genuinely invalid request retried eight times is eight identical refusals and
  // then a failure code that says "attempts exhausted" instead of "the request was wrong".
  invitation_invalid_email: {
    code: TENANCY_OPERATION_ERROR_CODES.upstreamRejected,
    detailSafe: TENANCY_DETAIL_CODES.invitationRequestInvalid,
    retryable: false,
  },
  invitation_invalid_role: {
    code: TENANCY_OPERATION_ERROR_CODES.upstreamRejected,
    detailSafe: TENANCY_DETAIL_CODES.invitationRequestInvalid,
    retryable: false,
  },

  // --- terminal: IAM read a real request and refused over the account's state ----------------
  //
  // All of these need a human to look at a Keycloak account or at an earlier decision. Retrying
  // produces the identical refusal, so the attempt budget is not spent on them.
  invitation_account_not_owned: {
    code: TENANCY_OPERATION_ERROR_CODES.upstreamRejected,
    detailSafe: TENANCY_DETAIL_CODES.invitationRefused,
    retryable: false,
  },
  invitation_account_tampered: {
    code: TENANCY_OPERATION_ERROR_CODES.upstreamRejected,
    detailSafe: TENANCY_DETAIL_CODES.invitationRefused,
    retryable: false,
  },
  invitation_account_in_use: {
    code: TENANCY_OPERATION_ERROR_CODES.upstreamRejected,
    detailSafe: TENANCY_DETAIL_CODES.invitationRefused,
    retryable: false,
  },
  invitation_account_binding_orphaned: {
    code: TENANCY_OPERATION_ERROR_CODES.upstreamRejected,
    detailSafe: TENANCY_DETAIL_CODES.invitationRefused,
    retryable: false,
  },
  invitation_orphan_backlog: {
    code: TENANCY_OPERATION_ERROR_CODES.upstreamRejected,
    detailSafe: TENANCY_DETAIL_CODES.invitationRefused,
    retryable: false,
  },
  invitation_account_disabled: {
    code: TENANCY_OPERATION_ERROR_CODES.upstreamRejected,
    detailSafe: TENANCY_DETAIL_CODES.invitationRefused,
    retryable: false,
  },
  invitation_revoked: {
    code: TENANCY_OPERATION_ERROR_CODES.upstreamRejected,
    detailSafe: TENANCY_DETAIL_CODES.invitationRefused,
    retryable: false,
  },
  invitation_not_found: {
    code: TENANCY_OPERATION_ERROR_CODES.upstreamRejected,
    detailSafe: TENANCY_DETAIL_CODES.invitationRefused,
    retryable: false,
  },
};

/**
 * The default, and it is the same inversion `converge` argues for: an answer nobody here
 * recognises is a RETRYABLE failure, never a pass. A new IAM reason arriving on a deploy must not
 * be able to report an invitation dispatched that was not.
 */
const UNRECOGNISED_INVITATION_REPLY: InvitationDisposition = {
  code: TENANCY_OPERATION_ERROR_CODES.invitationDispatchIncomplete,
  detailSafe: TENANCY_DETAIL_CODES.invitationReplyMalformed,
  retryable: true,
};

/**
 * `undefined` means IAM mailed the link. `ALREADY_ACCEPTED` means there was nothing to mail and
 * that is also fine. Anything else is the reason the dispatch did not happen.
 *
 * `invitation_already_accepted` is a SUCCESS and `l2-5.md` is explicit about it — the human has
 * already set their password, so re-sending would be a credential reset rather than an invitation.
 * Treating it as a failure would strand a tenant whose administrator is already working.
 *
 * DELIVERY IS TAKEN FROM THIS REPLY AND NOWHERE ELSE. The invitation row is written BEFORE the
 * mail (`l2-5.md`, corrected in its round 2), so a stored `pending` is evidence that a send was
 * ATTEMPTED, not that Keycloak accepted it. `success: true` here is the only statement that the
 * send itself came back clean.
 */
const ALREADY_ACCEPTED = 'invitation_already_accepted';

/**
 * The ONLY text from an IAM reply that may be interpolated into a log line.
 *
 * WHAT IT ADMITS, exactly: a lowercase ASCII identifier, first character `a`-`z`, thereafter
 * `a`-`z`, `0`-`9` or `_`, at most 64 characters, anchored at both ends. That is the grammar every
 * reason IAM actually returns already satisfies — `invitation_resend_limit`,
 * `keycloak_actions_email_failed_500` — so a future reason code keeps its diagnostic value.
 *
 * WHAT IT DROPS, and why the grammar is drawn here rather than somewhere more generous: no `@`, no
 * `.`, no `:`, no `/`, no `+`, no `=`, no `-`, no uppercase letter, no whitespace and no character
 * outside ASCII. An email address cannot match (`@` and `.`), a URL cannot (`:` and `/`), a
 * Keycloak action token or a base64 credential cannot (uppercase, `-`, `_` is allowed but the
 * others are not, and 64 characters is shorter than any of them), and a free-text provider error
 * cannot (spaces and punctuation). An unmapped reason is by definition outside this file's
 * allowlist, so it is upstream text of unknown shape; when it is not a bare code, the mapped detail
 * code is logged in its place and the reply's own words are written nowhere.
 *
 * WHAT IT DOES NOT DEFEND, stated rather than implied: a reason that IS a bare snake_case
 * identifier and still names a human — `invitation_for_jane_doe` — passes. The grammar bounds the
 * CHARACTER SET, not the semantics, and no filter here can do the latter.
 */
const SAFE_REASON_CODE = /^[a-z][a-z0-9_]{0,63}$/;

/**
 * A `success: true` IS NOT ENOUGH, and that was the round-1 hole: any object carrying the flag was
 * read as "the link went to the address we asked about". IAM echoes the invitation it acted on —
 * `tenantId`, `email`, `role`, `status` are all required fields of its `InvitationView` — so the
 * reply can be bound to the request rather than believed. A reply naming a different address, or
 * naming none, is not a dispatch: it falls to `UNRECOGNISED_INVITATION_REPLY`, which is retryable
 * and never counted as a send.
 *
 * BOTH SIDES ARE ALREADY NORMALISED, so this is an exact comparison and not a fold. IAM lowercases
 * and trims the address before it keys an invitation on it (`normalizeEmail`), and
 * `normalizeCreateInput` lowercases and trims it before it reaches the aggregate — so an honest
 * reply needs no tolerance, and tolerance here would be the same mistake the realm comparison in
 * `convergeRejection` documents having made.
 *
 * `status` IS PINNED TO `pending` because that is the only status a successful `invite` can return:
 * IAM writes `status: 'pending'` on the record it then views back. `accepted` arrives on the
 * `success: false` / `invitation_already_accepted` path instead, which is handled above.
 *
 * `createdByOperationId` IS DELIBERATELY NOT COMPARED. It is the one optional field of the view, so
 * binding on it would refuse a reply that is otherwise provably ours the day IAM stops echoing it —
 * a false refusal costs a real tenant its administrator, and the four required fields already
 * establish which invitation this answer is about.
 */
function invitationReason(
  result: unknown,
  realm: string,
  invitation: AdministratorInvitation,
): string | undefined {
  if (!isRecord(result)) return 'invitation_reply_not_a_record';
  if (result.success === true) {
    return result.tenantId === realm &&
      result.email === invitation.email &&
      result.role === invitation.role &&
      result.status === 'pending'
      ? undefined
      : 'invitation_reply_mismatch';
  }
  if (result.success !== false) return 'invitation_reply_not_a_record';
  const reason = typeof result.reason === 'string' ? result.reason.trim() : '';
  if (reason === ALREADY_ACCEPTED) return reason;
  // The `keycloak_actions_email_*` family: `..._failed_<status>` and `..._error`. The row exists
  // and the mail did not go, so a re-drive re-sends — retryable, and matched by prefix because the
  // HTTP status is part of the string.
  if (reason.startsWith('keycloak_actions_email')) return 'keycloak_actions_email';
  return reason || 'invitation_reply_not_a_record';
}

/**
 * The IAM refusal reasons that mean "this DEPLOYMENT is not configured", mapped to the detail code
 * this service persists for each.
 *
 * Duplicated string literals rather than an import, for the reason stated on `ConvergeResult` above:
 * `services/iam` is another lane's owned path and `@veyviz/tenancy` must not depend on it. They are
 * `TENANT_ROLE_BOOTSTRAP_REASONS.readerUnconfigured` and `.planCatalogueUnconfigured` in
 * `services/iam/src/domain/tenant-role-bootstrap.service.ts`, which is the authority for both.
 *
 * A reason NOT in this map keeps the old disposition — a retryable incomplete converge — so a
 * version skew that invents a new reason code is retried rather than parked forever on a fault no
 * deploy fixes. Fail toward the budget, not toward the park.
 */
const CONFIGURATION_BLOCKER_REASONS: ReadonlyMap<string, string> = new Map([
  [
    'entitlement_snapshot_reader_unconfigured',
    TENANCY_DETAIL_CODES.iamEntitlementReaderNotConfigured,
  ],
  [
    'entitlement_plan_catalogue_unconfigured',
    TENANCY_DETAIL_CODES.iamEntitlementPlanCatalogueNotConfigured,
  ],
]);

function configurationBlocker(result: unknown): string | undefined {
  if (!isRecord(result)) return undefined;
  const reason = (result as ConvergeResult).reason;
  return typeof reason === 'string' ? CONFIGURATION_BLOCKER_REASONS.get(reason) : undefined;
}

/**
 * Exactly what IAM's `KeycloakConvergeOutcome` can be. A FIFTH value is a version skew, not a pass.
 *
 * `foreign` arrived with the role-repair sweep: IAM reports it for a role that exists and carries no
 * `entitlementRevision` stamp, meaning IAM did not write that role and declined to overwrite it. It
 * is a legitimate COMPLETED converge — zero writes, by decision — so it belongs in this set rather
 * than in the malformed branch. A tenancy older than that IAM refuses the step instead of passing
 * it, which is the safe direction and the reason this set is closed at all.
 *
 * BEING READABLE IS NOT BEING ACCEPTABLE, and that split is why `FOREIGN_OUTCOME` is named
 * separately below. This set answers "can this adapter interpret the reply"; `acceptForeignRoles`
 * answers "is a declined write an acceptable result for the operation that asked". A create says no.
 */
const FOREIGN_OUTCOME = 'foreign';
const CONVERGE_OUTCOMES: ReadonlySet<string> = new Set([
  'created',
  'converged',
  'unchanged',
  FOREIGN_OUTCOME,
]);

/**
 * `undefined` means "this is a completed converge for the realm we asked about". Anything else is
 * the detail code for why it is not, and every one of them is retryable at the call site.
 *
 * The shape is IAM's `KeycloakConvergeResult`
 * (`services/iam/src/domain/keycloak-provisioner.service.ts`): `success`, `realm`, and a `results`
 * array of `{ resource, outcome }`. It is validated rather than trusted because the two services
 * deploy independently — the reply is the only evidence the step has, and an unreadable reply is
 * not weaker evidence than a good one, it is none.
 *
 * REALM IS COMPARED EXACTLY, and that is a correction. It used to be trimmed and lowercased on both
 * sides, which was written as tolerance for a slug grammar that might one day admit an uppercase
 * letter. It bought nothing: IAM canonicalises the realm before echoing it (`assertRealm`), and the
 * slug is already a lowercase DNS label the store refuses to hold in any other form — so no honest
 * reply needs the fold. What the fold DID admit is a reply that is not for the realm we asked
 * about: `ACME-CORP`, `" acme-corp "`, and `Kgf-studio` (KELVIN SIGN, which JS lowercases to
 * `k`) all compared equal. Accepting one of those marks identity provisioning successful for a
 * realm that does not exist, the saga walks on to ACTIVE, and the customer is invited into a login
 * nobody created. The reply is also checked against `TENANT_SLUG_PATTERN`, so a realm that is not a
 * legal slug at all cannot satisfy the comparison by matching a stored value that never should
 * have been stored.
 */
function convergeRejection(
  result: unknown,
  slug: string,
  acceptForeignRoles: boolean,
): string | undefined {
  if (!isRecord(result)) return TENANCY_DETAIL_CODES.iamConvergeMalformed;
  const converge = result as ConvergeResult;

  // IAM reporting a converge it started and could not finish: it names the resource it died on and
  // an operator-safe reason. Its own detail code, because it is the one reply here that is IAM
  // working correctly and telling the truth about a partial run.
  if (converge.success === false) return TENANCY_DETAIL_CODES.iamConvergeIncomplete;
  if (converge.success !== true) return TENANCY_DETAIL_CODES.iamConvergeMalformed;

  if (typeof converge.realm !== 'string' || !converge.realm.trim()) {
    return TENANCY_DETAIL_CODES.iamConvergeMalformed;
  }
  if (converge.realm !== slug || !TENANT_SLUG_PATTERN.test(converge.realm)) {
    return TENANCY_DETAIL_CODES.iamConvergeRealmMismatch;
  }

  if (!Array.isArray(converge.results)) return TENANCY_DETAIL_CODES.iamConvergeMalformed;
  for (const entry of converge.results) {
    if (!isRecord(entry)) return TENANCY_DETAIL_CODES.iamConvergeMalformed;
    if (typeof entry.resource !== 'string' || !entry.resource.trim()) {
      return TENANCY_DETAIL_CODES.iamConvergeMalformed;
    }
    if (typeof entry.outcome !== 'string' || !CONVERGE_OUTCOMES.has(entry.outcome)) {
      return TENANCY_DETAIL_CODES.iamConvergeMalformed;
    }
    // Checked per entry rather than over the whole reply, because one declined role is enough: a
    // create whose `prod.admin` was declined and whose `prod.viewer` was written has still handed
    // half the realm to a previous occupant of the slug.
    if (entry.outcome === FOREIGN_OUTCOME && !acceptForeignRoles) {
      return TENANCY_DETAIL_CODES.iamRoleForeign;
    }
  }

  return undefined;
}

/**
 * The `prefix:value` references IAM reports, and ONLY the ones the engine's grammar admits.
 *
 * WHY A FILTER RATHER THAN A PASSTHROUGH. The engine's evidence allowlist is ALL-OR-NOTHING: one
 * reference it cannot read replaces the WHOLE list with the withheld marker, and the step records no
 * evidence at all. So a single new resource kind on IAM's side — `customer:acme`, `scope:x`, or the
 * `client:<id>/protocol-mappers` sub-resources it already reports — would erase every realm, client
 * and role reference beside it and leave an operator diagnosing a provisioning failure with nothing.
 *
 * Dropping the unreadable entries here and keeping the rest is the opposite trade from the engine's,
 * and both are right for where they sit: the engine is the last line before a cross-tenant store and
 * must not be trusted to filter; this is a known upstream whose extra resource kinds are noise, not
 * a payload. An earlier version rejected only slashes, so `customer:acme` passed and poisoned the
 * list one level down.
 *
 * ONE GRAMMAR, NOT TWO. This used to carry its own narrower copy of the engine's pattern, and the
 * copy dropped references IAM legitimately reports: every client sub-resource
 * (`client:hub-web/protocol-mappers`, `.../default-client-scopes`, `.../optional-client-scopes`)
 * and every role whose name has a capital letter, which IAM's own role grammar permits. Those are
 * the proof that mappers and scopes converged, and the audit timeline lost them silently. Both
 * sides now test `TENANCY_EVIDENCE_REF_PATTERN`, so "what IAM may report" and "what the engine will
 * store" cannot drift apart again.
 */
export function evidenceRefsFrom(result: unknown): string[] | undefined {
  if (!isRecord(result) || !Array.isArray(result.results)) return undefined;
  const refs = (result.results as ConvergeResourceResult[])
    .map((entry) => (isRecord(entry) && typeof entry.resource === 'string' ? entry.resource : ''))
    .filter((resource) => TENANCY_EVIDENCE_REF_PATTERN.test(resource));
  return refs.length > 0 ? refs : undefined;
}

/**
 * A status the owner service actually stated, from any of the three places it can arrive.
 *
 * Both ends run `HttpRpcExceptionFilter`, so an IAM `BadRequestException` crosses the wire as a
 * plain `{ status, statusCode, code, message }` object rather than as an exception — there is no
 * `getStatus()` on the far side of a TCP hop, and reading only for one would classify every
 * refusal as an outage.
 */
export function statusOf(error: unknown): number | undefined {
  for (const candidate of [error, isRecord(error) ? error.response : undefined]) {
    if (!isRecord(candidate)) continue;
    for (const key of ['status', 'statusCode']) {
      const raw = candidate[key];
      const parsed = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
      if (Number.isFinite(parsed) && parsed >= 100 && parsed <= 599) return Math.trunc(parsed);
    }
  }
  return undefined;
}

/** A rejection can be a string, an Error or a plain relayed object. All three are read. */
function errorText(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message;
  if (isRecord(error)) {
    const message = error.message ?? error.err ?? error.error;
    if (typeof message === 'string') return message;
  }
  return '';
}

/** The transport faults a reconnect can actually fix. Same set device-identity's client uses. */
function isTransientTransportError(error: unknown): boolean {
  const text = errorText(error);
  const code = isRecord(error) && typeof error.code === 'string' ? error.code : '';
  return (
    /ECONNRESET|ECONNREFUSED|EPIPE|ETIMEDOUT|TimeoutError/i.test(code) ||
    /socket disconnected|connection (?:closed|refused|reset)|timed? out|timeout has occurred/i.test(
      text,
    )
  );
}

/**
 * File first — and if a file is configured, the file is the ONLY answer.
 *
 * A CONFIGURED SOURCE THAT FAILS IS AN ERROR, NOT A CUE TO TRY SOMETHING ELSE. The previous shape
 * fell through to `IAM_INTERNAL_SERVICE_TOKEN` whenever the mount was missing or empty, which is
 * precisely the state a broken CSI mount is in DURING A ROTATION: the pod would quietly keep
 * authenticating with whatever stale value was left in the environment, and either every tenant
 * would fail with an IAM refusal that names the wrong cause, or — worse — the old credential would
 * still work and the rotation would look successful while nothing had rotated. Silent fallback is
 * how a deployment ends up on a credential nobody chose.
 *
 * Throws rather than sending an empty token. An unauthenticated call comes back as a 403, which
 * this adapter classifies as terminal, so an empty send would present as "IAM refused every tenant"
 * instead of as the misconfiguration it is. `send()` converts this into a classified step error.
 */
function readIamToken(): string {
  const path = process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE?.trim();
  if (path) {
    if (!existsSync(path)) {
      throw new Error('IAM_INTERNAL_SERVICE_TOKEN_FILE is configured but the file is not present');
    }
    const fileToken = readFileSync(path, 'utf8').trim();
    if (!fileToken) {
      throw new Error('IAM_INTERNAL_SERVICE_TOKEN_FILE is configured but the file is empty');
    }
    return fileToken;
  }

  const token = process.env.IAM_INTERNAL_SERVICE_TOKEN?.trim();
  if (!token) {
    throw new Error(
      'IAM_INTERNAL_SERVICE_TOKEN (or IAM_INTERNAL_SERVICE_TOKEN_FILE) is required for tenancy to provision identity',
    );
  }
  return token;
}

/** Outbound client TLS, on by default, failing closed when the CA is missing. */
function internalClientTlsOptions(servername: string): ConnectionOptions | undefined {
  const enabled = (
    process.env[IAM_TLS_ENV_KEY] ??
    process.env.INTERNAL_SERVICE_TLS_ENABLED ??
    'true'
  )
    .trim()
    .toLowerCase();
  if (['false', '0', 'off'].includes(enabled)) return undefined;
  const caPath = process.env.INTERNAL_SERVICE_CA_CERT_FILE?.trim() || DEFAULT_CA_PATH;
  if (!existsSync(caPath)) {
    if (process.env.NODE_ENV === 'test') return undefined;
    throw new Error(`INTERNAL_SERVICE_CA_CERT_FILE is missing: ${caPath}`);
  }
  return {
    ca: [readFileSync(caPath)],
    minVersion: 'TLSv1.2',
    rejectUnauthorized: true,
    servername,
  };
}

function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}
