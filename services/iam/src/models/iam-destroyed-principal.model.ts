import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

/**
 * One Keycloak UUID this service has destroyed, kept FOR EVER so no binding can ever be written
 * against it again.
 *
 * **THIS IS THE ROUND-8 FENCE, AND IT IS THE ROOT CAUSE THE ORPHAN BOOKKEEPING WAS STANDING IN
 * FOR.** `IamService.upsertBinding` accepted any nonblank `principalId` and never asked whether it
 * named an account that still exists, so a binding could START against a destroyed UUID at any
 * later moment. Cross-engine review's exact words: "no finite wait proves that no future orphan
 * write can occur". That is true of any grace period, any recount and any sweep — the invitation
 * row's `orphanCandidates` list can only ever report orphans that have already happened.
 *
 * With this collection in the way, only ONE class of orphan write is still reachable: a MongoDB
 * transaction that had already read past the fence before the tombstone was written and commits
 * afterwards. That is exactly what `ORPHAN_CANDIDATE_GRACE_MS` bounds, so the two together are a
 * closed argument rather than a narrowing:
 *
 * - a binding transaction that STARTS after the tombstone lands is REFUSED (this fence);
 * - a binding transaction already in flight when it lands either commits inside
 *   `transactionLifetimeLimitSeconds` or is aborted, and the grace outlasts both (the sweep).
 *
 * WHY A TOMBSTONE RATHER THAN ASKING KEYCLOAK. A `readUserAccount` on every binding write would be
 * a permanent fence too, and a stronger one — it refuses any deleted account rather than only the
 * ones this service destroyed. It was refused because it makes the one security-critical
 * authorization write in this service depend on Keycloak being reachable and configured: IAM
 * deployments that never set the admin credentials would lose the ability to write ANY binding, and
 * fail-open would make the fence a decoration. A local read is always answerable, so it can fail
 * closed honestly.
 *
 * WHY IT IS NEVER PRUNED. Keycloak mints ids with `KeycloakModelUtils.generateId()` and never
 * reissues one, so a tombstone is permanently true — there is no future in which this UUID becomes
 * a legitimate principal again. Retiring it on a timer would restore precisely the "no finite wait"
 * hole. Growth is one small document per account this service ever destroys, which is one per
 * invitation recycle or revoke.
 *
 * WHAT IT COSTS, AND WHO IT FAILS: an operator whose binding write races an invitation recycle now
 * gets a refusal naming the principal instead of a silent grant that resolves to nothing. That is
 * the intended trade — the finding was that they were NOT told. It also means the window between
 * the tombstone and the delete refuses binding writes against an account that is still alive for a
 * few milliseconds more; it is about to be destroyed, so a binding written there would be orphaned
 * anyway.
 *
 * DELETED IN EXACTLY ONE CASE: the delete failed AND the account was read back and found alive, so
 * nothing was destroyed and the tombstone is simply wrong. See
 * `TenantInvitationService.dropCandidateIfAccountSurvived`.
 */
@Schema({ collection: 'iam_destroyed_principals', versionKey: false, timestamps: true })
export class IamDestroyedPrincipalEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  /** The Keycloak UUID that was destroyed. Never an email address — see `pack-04:3-6`. */
  @Prop({ required: true, index: true })
  principalId!: string;

  @Prop({ required: true })
  destroyedAt!: Date;
}

export const IamDestroyedPrincipalSchema = SchemaFactory.createForClass(
  IamDestroyedPrincipalEntity,
);

IamDestroyedPrincipalSchema.index({ tenantId: 1, principalId: 1 }, { unique: true });
