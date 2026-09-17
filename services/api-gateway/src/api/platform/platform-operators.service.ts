import {
  BadGatewayException,
  ConflictException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { IamService } from '../iam/iam.service';
import type { RequestUser } from '../../auth/types';
import { readPlatformOperatorRealm } from './platform-realm.guard';
import type { PlatformOperatorInviteInput } from './platform-operators.dto';
import { requireHumanOperator } from './platform-tenants.service';

/** The inviting operator's subject off one owner row, or nothing if the row does not carry one. */
function readInvitedBy(item: unknown): string | undefined {
  const value = (item as { invitedBy?: unknown } | null)?.invitedBy;
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/**
 * Veyviz's own staff, on the realm this cell calls its operator realm.
 *
 * **NOTHING HERE INVENTS AN INVITATION MECHANISM.** `services/iam` already mints the Keycloak
 * account, mails the one-time `UPDATE_PASSWORD` link through the realm's own SMTP block, records
 * the row, retires the previous link on a resend, and binds the human to `prod.admin` when they
 * accept — all of it proven live on `veyviz-staging` for customer administrators. This class points
 * that machinery at the operator realm and decides two things the caller must not: WHICH realm, and
 * WHAT the invitee will be able to do.
 *
 * WHY IT IS NOT `/api/iam/**`. `PlatformRealmGuard` confines an operator session to `/api/platform`
 * and refuses it everywhere else, so the existing user-and-invitation routes under `/api/iam` are
 * unreachable for the only audience that would use them — and `prod.admin` holds no `iam.*` key
 * either, so it would be refused twice over. This surface exists because that fence exists, not
 * because the underlying commands were missing.
 *
 * WHY THERE IS NO REVOKE HERE, stated rather than left as a silence. An unredeemed invitation could
 * be killed today — `iam.users.invitation.revoke` exists and the gateway already relays it — but
 * removing a BOUND operator needs a binding delete, and `/api/iam/bindings` is refused by the same
 * inverse fence. Shipping half of "remove an operator" would put a Remove button on the console
 * that works before somebody accepts and silently does nothing after, which is worse than no
 * button. It is a separate lane, and it needs `platform.operators.revoke` with a route behind it.
 */
@Injectable()
export class PlatformOperatorsService {
  constructor(private readonly iam: IamService) {}

  /**
   * THE REALM, DECIDED HERE AND NOWHERE ELSE.
   *
   * `readPlatformOperatorRealm` is the same function `PlatformRealmGuard` reads, so the realm this
   * writes to cannot drift from the realm a caller had to be signed in to in order to arrive. Two
   * readers of the same setting is how a fence and the thing it fences end up disagreeing.
   *
   * UNSET IS A 503, NOT A DEFAULT AND NOT A 500. The guard already refuses every platform request
   * when the key is unset, so this branch is unreachable through the routes — it exists because a
   * default here would be the exact fail-open the guard's own header refuses: a value invented by
   * this file would name a realm that `PlatformRealmGuard` does not admit, and an invitation would
   * be mailed to somebody who can never sign in with it. 503 says the deployment is incomplete,
   * which is true and is fixed by a deploy rather than by a retry.
   */
  private operatorRealm(): string {
    const realm = readPlatformOperatorRealm();
    if (!realm) {
      throw new ServiceUnavailableException(
        'platform operator realm is not configured',
      );
    }
    return realm;
  }

  /**
   * Every invitation this realm has, converged by the owner before it answers.
   *
   * **IT IS NOT A CENSUS OF WHO CAN SIGN IN, and `TenantInvitationService.list` says so in its own
   * header.** It lists everyone this product invited; a Keycloak account created another way holds
   * no row and does not appear. The console's copy states that rather than implying completeness —
   * a staff list that quietly omits a staff member is worse than one that admits its own scope.
   *
   * `Array.isArray` on the owner's reply, and a throw when it is not: a malformed or failed read
   * must never reach the console as an empty staff list. "Nobody else has been invited" and "the
   * read did not work" are different sentences and the console renders them differently, so the
   * distinction has to survive this boundary. Same rule, same reason, as `listTenants`.
   *
   * `invitedBy` IS REPLACED BEFORE IT LEAVES, never relayed. See `nameInviters`.
   */
  async listOperators(): Promise<{ items: unknown[]; truncated: boolean }> {
    const realm = this.operatorRealm();
    const result = await this.iam.listTenantInvitations(realm);
    const items = (result as { items?: unknown })?.items;
    if (!Array.isArray(items)) {
      throw new BadGatewayException(
        'iam.users.invitations.list did not return an invitation list',
      );
    }
    return {
      items: await this.nameInviters(realm, items),
      truncated: (result as { truncated?: unknown }).truncated === true,
    };
  }

  /**
   * THE SUBJECT NEVER CROSSES. `invitedBy` is a Keycloak subject — an opaque identifier — and
   * `IamInvitationEntity` says in its own docblock that resolving it to a person is the console's
   * job through `iam.users.display-name.resolve`. It is done HERE rather than in the browser for
   * the reason that command is unreachable from there: `PlatformRealmGuard`'s inverse fence refuses
   * an operator session everywhere outside `/api/platform`, so a console call to `/api/iam/**`
   * meets a 403 before it meets anything else. This service already holds `IamService`, so the
   * existing seam is one call away and no new route or command is owed.
   *
   * REPLACED, NOT ADDED BESIDE. The key is deleted first and re-added only with a name, so the
   * standing constraint — never render an internal identifier — is enforced by the shape of what is
   * returned rather than by every consumer remembering to prefer one field over another.
   *
   * AN UNRESOLVED SUBJECT IS AN ABSENT ONE. `resolveUserDisplayName` answers `undefined` for a
   * deleted account, an unconfigured admin client or a Keycloak that did not answer, and the RPC
   * itself can reject; all three land on the same branch, which drops the field and lets the console
   * say "not recorded". Falling back to the subject would leak exactly the identifier this exists to
   * keep out, and it would leak it precisely when something is already wrong.
   *
   * ONE LOOKUP PER PERSON, not per row: one operator invites many colleagues, and a staff list is
   * small enough that deduping is the whole optimisation it needs.
   */
  private async nameInviters(
    realm: string,
    items: unknown[],
  ): Promise<unknown[]> {
    const subjects = [
      ...new Set(
        items.map(readInvitedBy).filter((sub): sub is string => Boolean(sub)),
      ),
    ];
    if (subjects.length === 0) return items;

    const names = new Map<string, string>();
    await Promise.all(
      subjects.map(async (sub) => {
        const name = await this.iam
          .resolveUserDisplayName(realm, sub)
          .catch(() => undefined);
        if (name?.trim()) names.set(sub, name.trim());
      }),
    );

    return items.map((item) => {
      const sub = readInvitedBy(item);
      if (!sub) return item;
      const { invitedBy: _subject, ...rest } = item as Record<string, unknown>;
      const name = names.get(sub);
      return name ? { ...rest, invitedBy: name } : rest;
    });
  }

  /**
   * Invite a colleague, or re-send to one already invited.
   *
   * **ONE ROUTE FOR BOTH, BECAUSE THE OWNER ALREADY MAKES THEM ONE OPERATION.**
   * `TenantInvitationService.invite` refuses only `accepted`, `revoked` and `revoking`; a `pending`
   * address falls through to `recycleAccount`, which deletes the Keycloak account — retiring every
   * link ever minted for it — rebuilds it, and mails a fresh one. So "invite" and "re-send" are the
   * same call with the same guarantee: at most one link is redeemable at any moment. A separate
   * resend route would be a second spelling of one owner operation, and the console would have to
   * guess which one to call from state it read a moment ago.
   *
   * **THE ONE-SHOT REFUSAL THIS ROUTE EXISTS TO REMOVE IS NOT IN `invite` AT ALL.** It is in
   * `OperatorRealmBootstrapService.ensureInvitation`, which settles a `pending` invitation as
   * `unchanged` and mails nothing — correct for a Helm post-upgrade hook that runs on every deploy,
   * and exactly wrong as the only way to add a second operator. This route calls `invite` directly
   * and inherits none of it.
   *
   * `role` IS PINNED, and it is the field a privilege parameter would have been. See
   * `OPERATOR_ADMIN_REALM_ROLE`.
   *
   * 202 RATHER THAN 201, and it is a contract rather than a preference. What has certainly happened
   * when this answers is that a row was claimed and a link was mailed. What has NOT happened is that
   * anybody holds any permission: the human must redeem the link and set a password, and only then
   * does a read converge their binding to `prod.admin`. A 201 would say the operator exists.
   *
   * THE OWNER'S REFUSALS ARE RELAYED BY CODE, not flattened. `invite` answers `{success: false,
   * reason}` for a closed vocabulary — an address already accepted, a revoked invitation, the send
   * cap, an account it does not own — and each is something a human at the console can act on
   * differently. A 409 carrying the reason is the honest shape: the request was well-formed and the
   * owner declined it. Collapsing them into one 400 is what leaves a console with four sentences for
   * fourteen answers.
   */
  async inviteOperator(
    input: PlatformOperatorInviteInput,
    user: RequestUser | undefined,
  ): Promise<{ email: string; expiresAt: string }> {
    // The acting human, from the verified session. `requireHumanOperator` also refuses a service
    // client or a device principal — reused rather than re-written, because a second copy of "only a
    // human may act here" is a second place for it to be relaxed.
    const operator = requireHumanOperator(user);

    const result = (await this.iam.inviteTenantUser(
      this.operatorRealm(),
      {
        email: input.email,
        // PINNED. `admin` is the Keycloak realm role `OperatorRealmBootstrapService` stamps and the
        // only key of `TENANT_BOOTSTRAP_ROLE_IDS` that maps to `prod.admin` — the role that carries
        // `OPERATOR_PERMISSION_IDS`. Restated here rather than imported because `services/iam` is a
        // different service and the boundary is not crossed; if the two ever disagree, iam's is
        // authoritative and this is the bug. A realm role outside that map grants NOTHING and only
        // says so in a log line, so a typo here mints an operator who can sign in and do nothing —
        // which is why `platform-operators.controller.spec.ts` pins the literal.
        role: 'admin',
      },
      operator.sub,
    )) as { success?: unknown; reason?: unknown; expiresAt?: unknown } | null;

    if (!result || typeof result !== 'object') {
      throw new BadGatewayException('iam.users.invite did not return a result');
    }

    if (result.success !== true) {
      // The owner looked and declined. `reason` is its closed operator-safe vocabulary — no address,
      // no token, no Keycloak payload — so it is relayed verbatim for the console to turn into a
      // sentence. An answer with no reason at all is not a refusal this gateway can describe, so it
      // is a fault rather than a made-up one.
      const reason =
        typeof result.reason === 'string' && result.reason.trim()
          ? result.reason.trim()
          : undefined;
      if (!reason) {
        throw new BadGatewayException(
          'iam.users.invite refused without a reason',
        );
      }
      throw new ConflictException(reason);
    }

    // Field by field, never a spread. The owner's `InvitationView` carries the Keycloak user id and
    // the inviting operator's subject; neither has any business in a browser, and a spread here is
    // how they would arrive the day a field is added upstream.
    //
    // `expiresAt` IS REQUIRED RATHER THAN OPTIONAL, and a missing one is a fault. It is the only
    // thing this answer tells an operator that they did not already know — the link dies in 24
    // hours — and the console's whole reason for showing it is so a colleague is warned in time.
    // Defaulting it would be inventing a deadline; omitting it would leave the screen silent about
    // the one fact that expires.
    //
    // NO `status` FIELD, deliberately: it could only ever read `pending`, because that is what a
    // successful invite writes. A constant dressed as data is a field somebody later believes.
    if (typeof result.expiresAt !== 'string' || !result.expiresAt.trim()) {
      throw new BadGatewayException(
        'iam.users.invite did not return the invitation expiry',
      );
    }
    return { email: input.email, expiresAt: result.expiresAt };
  }
}
