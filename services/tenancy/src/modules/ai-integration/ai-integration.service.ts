import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { PLATFORM_TENANT_ID } from '@veyviz/contracts';
import type { Model } from 'mongoose';
import { randomUUID } from 'node:crypto';
import {
  AI_CAPABILITY_PURPOSE_PATTERN,
  AI_INTEGRATION_ID_PATTERN,
  AI_INTEGRATION_MODES,
  AI_RESOURCE_ID_PATTERN,
  AI_SERVICE_CLIENT_ID_PATTERN,
  AiIntegrationEntity,
  type AiIntegrationMode,
} from './ai-integration.model';
import {
  AI_INTEGRATION_DESIRED_STATES,
  deriveObservedState,
  furthestPassedStage,
  type AiIntegrationDesiredState,
  type AiIntegrationObservedState,
  type AiIntegrationReadinessGate,
  type AiIntegrationReadinessStage,
} from './ai-integration.readiness';
import {
  AI_SERVICE_CLIENT_AUTHORITY,
  type AiServiceClientAuthority,
} from './service-client-authority';

/** Stable error codes. Callers branch on these, never on the message text. */
export const AI_INTEGRATION_ERROR_CODES = {
  notFound: 'ai_integration_not_found',
  invalidRequest: 'ai_integration_invalid_request',
  nameTaken: 'ai_integration_name_taken',
  platformTenantRefused: 'ai_integration_platform_tenant_refused',
  certificateStillIssued: 'ai_integration_certificate_still_issued',
  serviceClientAuthorityUnavailable: 'ai_integration_service_client_authority_unavailable',
  concurrentUpdate: 'ai_integration_concurrent_update',
} as const;

/** Mongo's duplicate-key error, by code, not by message text. */
function isDuplicateKey(error: unknown): boolean {
  return (error as { code?: unknown })?.code === 11000;
}

/** The wire shape. Field by field, so a column a later work item adds does not publish itself. */
export type AiIntegrationRecord = {
  id: string;
  tenantId: string;
  name: string;
  mode: AiIntegrationMode;
  desiredState: AiIntegrationDesiredState;
  /** Derived on every read. See `deriveObservedState`. */
  observedState: AiIntegrationObservedState;
  /** The furthest CONTIGUOUS passed gate, or absent when not even the first one passed. */
  readinessStage?: AiIntegrationReadinessStage;
  readinessGates: AiIntegrationReadinessGate[];
  capabilityPack: string[];
  siteIds: string[];
  cameraAssignments: {
    cameraId: string;
    assignedAt: string;
    goLiveAt?: string;
    lastResultAt?: string;
    refusedResultCount: number;
  }[];
  serviceClientId?: string;
  certificateSerial?: string;
  redisPublisherId?: string;
  subscriptionIds: string[];
  entitlementRevision: number;
  /** Bumped by every mutation. A caller doing read-modify-write fences on this. */
  revision: number;
  lastHeartbeatAt?: string;
  lastCanaryAt?: string;
  failureCode?: string;
  createdBy: string;
};

/**
 * What a delete answers with.
 *
 * NOT a record with `deletedAt` quietly omitted, which is what this used to return: that shape is
 * indistinguishable from a live-but-disabled integration, so a caller could not tell "switched off"
 * from "gone" and a UI would happily keep showing it. A deletion is its own event and says so.
 */
export type AiIntegrationDeletion = {
  deleted: true;
  id: string;
  tenantId: string;
  /** ISO 8601. */
  deletedAt: string;
};

export type CreateAiIntegrationInput = {
  tenantId: string;
  name: string;
  mode: string;
  capabilityPack: string[];
  siteIds?: string[];
  cameraIds?: string[];
  actorId: string;
};

/**
 * The camera assignment for one service client — the read the layer-4 ingest checkpoint makes.
 *
 * Two lists, not one, because "this service client is not ours" and "this service client is ours
 * and has no cameras" are different facts with different refusals, and a single empty array cannot
 * hold both. RCA class 2 is exactly the habit of collapsing them.
 */
export type AiCameraAssignmentView = {
  integrationIds: string[];
  cameraIds: string[];
};

/**
 * Pack 07 WI-1's `AiIntegration` aggregate.
 *
 * TENANT SCOPE IS THE INVARIANT OF THIS FILE. Unlike `tenants` and `tenant_operations`, this
 * collection holds tenant business data — which cameras a customer bought AI for, and which vendor
 * identity is engaged for them. Every method therefore takes `tenantId` as its FIRST argument and
 * every query filters on it; there is deliberately no id-only lookup anywhere here, because such a
 * lookup is one careless caller away from answering across tenants. `tools/security/
 * ai-integration-tenant-scope.mjs` parses every model call in this directory and refuses one whose
 * filter has no `tenantId: requireCustomerTenant(...)` clause — including in files that do not
 * exist yet.
 *
 * WHAT THIS INCREMENT DOES NOT DO, stated here rather than discovered later:
 *
 * - It opens no Operation. WI-1's acceptance requires create/enable/disable to be a pack-01
 *   operation with a timeline, and the step tables that drive operations live in L1's
 *   `tenant-operation.engine.ts` (`STEP_TABLES`), which this lane does not own and which has no
 *   extension seam. Writing rows with an operation type the engine does not know would make every
 *   one of them FAIL with `tenancy_unknown_operation_type`. The seam is requested in
 *   `docs/platform/multi-tenant-provisioning/delivery/contract-requests/l4-1.md`.
 * - It executes nothing. `setDesiredState` records what the tenant asked for; no service client is
 *   created, no subscription is made, no canary runs. `observedState` says `PENDING` for exactly
 *   that reason, and will keep saying it until WI-2 and WI-5 land.
 */
@Injectable()
export class AiIntegrationService {
  constructor(
    @InjectModel(AiIntegrationEntity.name)
    private readonly integrationModel: Model<AiIntegrationEntity>,
    @Optional()
    @Inject(AI_SERVICE_CLIENT_AUTHORITY)
    private readonly serviceClients?: AiServiceClientAuthority,
  ) {}

  async create(input: CreateAiIntegrationInput): Promise<AiIntegrationRecord> {
    const intent = normalizeCreateInput(input);
    const assignedAt = new Date();

    try {
      const created = await this.integrationModel.create({
        id: randomUUID(),
        tenantId: intent.tenantId,
        name: intent.name,
        mode: intent.mode,
        desiredState: AI_INTEGRATION_DESIRED_STATES.disabled,
        // Written explicitly, not left to the schema's `default: 0`. `revision` is the fence every
        // mutation compares against, and a fence that only exists when Mongoose happens to apply a
        // default is not a fence: a row created by a migration, a restored backup or a direct
        // driver insert would carry no `revision`, and then `revision: current.revision ?? 0`
        // matches nothing, so EVERY fenced write against that row fails as a phantom
        // `concurrentUpdate` forever. Cheaper to state the starting value than to depend on which
        // write path created the row.
        revision: 0,
        capabilityPack: intent.capabilityPack,
        siteIds: intent.siteIds,
        cameraAssignments: intent.cameraIds.map((cameraId) => ({
          cameraId,
          assignedAt,
          // No `goLiveAt`. The pair is ordered, not live: billing starts at go-live, and go-live
          // is calibration confirmed plus canary passed, neither of which has happened here.
          refusedResultCount: 0,
        })),
        createdBy: intent.actorId,
      });
      return toAiIntegrationRecord(created as unknown as AiIntegrationEntity);
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      throw new ConflictException({
        code: AI_INTEGRATION_ERROR_CODES.nameTaken,
        message: `an AI integration named ${intent.name} already exists for this tenant`,
      });
    }
  }

  /**
   * Every live integration for one tenant.
   *
   * No try/catch. An empty list is a legitimate answer — a tenant that has bought no AI — and a
   * Mongo failure is not; swallowing the rejection into `[]` would tell a customer paying for
   * eight cameras that they have none, which is RCA class 2 with an invoice attached.
   */
  async list(tenantId: string): Promise<AiIntegrationRecord[]> {
    const documents = await this.integrationModel
      .find({ tenantId: requireCustomerTenant(tenantId), deletedAt: { $exists: false } })
      .lean()
      .exec();
    return documents.map((document) => toAiIntegrationRecord(document as AiIntegrationEntity));
  }

  async get(tenantId: string, id: string): Promise<AiIntegrationRecord> {
    return toAiIntegrationRecord(await this.require(tenantId, id));
  }

  /**
   * The one place a mutation is written, so the fence cannot be forgotten by a method that adds one.
   *
   * The filter carries the tenant, the id, the revision the caller read, and `deletedAt` absent.
   * REVISION IS THE PART THAT MATTERS: `desiredState` alone fenced only the field this lane happens
   * to write today, so a concurrent flow attaching a service client or rotating a certificate moved
   * nothing this filter looked at, and the write committed over a row it had never seen. Every
   * mutation `$inc`s it, so any change at all invalidates a stale caller.
   *
   * `runValidators: true` because Mongoose update validators default to OFF — a `$set` bypasses
   * every enum, `match` and validator the schema declares, which is how a literal `"READY"` could be
   * stored in `desiredState` past a TypeScript union that exists only at compile time.
   *
   * THE CALLER'S GUARD GOES IN `$and`, NOT SPREAD INTO THE FILTER. It used to be
   * `...extraFilter` as the last key of the object literal, which meant a caller passing a
   * `tenantId` would have OVERWRITTEN the tenant clause above it — last key wins in an object
   * literal. Neither of the two callers does that today, so nothing was leaking; but a filter whose
   * tenant clause the next caller can silently replace is not a tenant fence, it is a convention.
   * Inside `$and` the guard can only ever narrow the match, never widen it, so the tenant clause is
   * unoverridable by construction rather than by everyone remembering.
   *
   * It also makes the filter READABLE to `tools/security/check-tenant-isolation-source.mjs`, which
   * refuses any filter that is not a plain object literal — a spread hides whether the tenant is
   * scoped at all, so the gate declines to guess. That gate failing on this method is what found
   * the override above.
   */
  private async writeFenced(
    tenantId: string,
    current: AiIntegrationEntity,
    set: Record<string, unknown>,
    guard: Record<string, unknown>,
  ): Promise<void> {
    const result = await this.integrationModel
      .updateOne(
        {
          id: requireIntegrationId(current.id),
          tenantId: requireCustomerTenant(tenantId),
          revision: current.revision ?? 0,
          deletedAt: { $exists: false },
          $and: [guard],
        },
        { $set: set, $inc: { revision: 1 } },
        { runValidators: true },
      )
      .exec();
    if ((result?.matchedCount ?? 0) !== 1) {
      throw new ConflictException({
        code: AI_INTEGRATION_ERROR_CODES.concurrentUpdate,
        message: `AI integration ${current.id} changed while this update was in flight`,
      });
    }
  }

  /**
   * Records what the tenant asked for, as a compare-and-set on the current state.
   *
   * CAS rather than a blind `$set` so two operators toggling the same integration cannot silently
   * overwrite each other: the loser is told `concurrentUpdate` and re-reads, instead of its answer
   * quietly becoming the other one's. An idempotent repeat — asking for the state it is already in
   * — is NOT a conflict and returns the record unchanged; a retry after a timeout must not look
   * like a race.
   */
  async setDesiredState(
    tenantId: string,
    id: string,
    next: AiIntegrationDesiredState,
  ): Promise<AiIntegrationRecord> {
    // Validated BEFORE the read, and against the runtime constant rather than the TypeScript union.
    // The union binds callers that are TypeScript in this repo and nothing else; the payload of an
    // RPC arrives as plain JSON, so `"READY"` — or an object — type-checks nowhere and lands here.
    const desiredState = requireDesiredState(next);
    const current = await this.require(tenantId, id);
    if (current.desiredState === desiredState) return toAiIntegrationRecord(current);

    await this.writeFenced(
      tenantId,
      current,
      { desiredState },
      { desiredState: current.desiredState },
    );
    return toAiIntegrationRecord({
      ...current,
      desiredState,
      revision: (current.revision ?? 0) + 1,
    });
  }

  /**
   * WI-1's acceptance: "deleting the aggregate refuses while the referenced service client still
   * has an unrevoked certificate."
   *
   * The refusal is FAIL-CLOSED in both directions that matter:
   *
   * - The answer comes from device-identity, the authority, not from `certificateSerial` on our own
   *   row. A stale absence on our copy would let the integration be deleted while a live
   *   certificate still authenticates the vendor into this tenant — the record of what that vendor
   *   was ever engaged for would be gone while its access continued.
   * - With no adapter wired, the delete is REFUSED rather than allowed. An unanswerable question is
   *   not a "no"; the same reasoning the identity provisioner one directory up applies, and the
   *   alternative is a delete that silently succeeds in every environment where the RPC is not
   *   configured, which today is all of them.
   *
   * An integration that never got a service client (`serviceClientId` absent) has nothing to ask
   * about and is removable — that is a real absence on our own row, not a cached answer about
   * somebody else's.
   */
  async remove(tenantId: string, id: string): Promise<AiIntegrationDeletion> {
    const current = await this.require(tenantId, id);

    if (current.serviceClientId !== undefined) {
      const serviceClientId = requireServiceClientId(current.serviceClientId);
      if (!this.serviceClients) {
        throw new ServiceUnavailableException({
          code: AI_INTEGRATION_ERROR_CODES.serviceClientAuthorityUnavailable,
          message:
            'cannot confirm with device-identity whether this integration still has an unrevoked ' +
            'certificate, so the delete is refused',
        });
      }
      // Exactly `true` and exactly `false`, nothing else. A truthiness check made every malformed
      // reply — `undefined` from an adapter that forgot to return, `null` off a JSON body, a `0`
      // count, an RPC envelope instead of the predicate — read as "no certificate" and PERMIT the
      // delete. The one reply shape this must never guess at is the one that authorises removal.
      const answer = await this.serviceClients.hasUnrevokedCertificate({
        tenantId: current.tenantId,
        serviceClientId,
      });
      if (answer === true) {
        throw new ConflictException({
          code: AI_INTEGRATION_ERROR_CODES.certificateStillIssued,
          message: `service client ${serviceClientId} still has an unrevoked certificate; revoke it before deleting this integration`,
        });
      }
      if (answer !== false) {
        throw new ServiceUnavailableException({
          code: AI_INTEGRATION_ERROR_CODES.serviceClientAuthorityUnavailable,
          message:
            'device-identity answered the certificate question with something that is neither ' +
            'true nor false, so the delete is refused',
        });
      }
    }

    const deletedAt = new Date();
    // The service client is fenced as well as the revision, spelled out rather than folded into the
    // revision check, because it is the specific race this ordering creates: between the authority
    // answering `false` and this write, another flow can attach or swap a service client. That flow
    // bumps the revision too, so either fence alone would catch it — both are here because the
    // second one keeps working if a future writer forgets to bump.
    await this.writeFenced(
      tenantId,
      current,
      { deletedAt, desiredState: AI_INTEGRATION_DESIRED_STATES.disabled },
      current.serviceClientId === undefined
        ? { serviceClientId: { $exists: false } }
        : { serviceClientId: current.serviceClientId },
    );
    return {
      deleted: true,
      id: current.id,
      tenantId: current.tenantId,
      deletedAt: deletedAt.toISOString(),
    };
  }

  /**
   * The addendum's layer-2/layer-4 read: which cameras is this service client engaged for?
   *
   * Only ENABLED integrations contribute. A disabled integration is one the customer switched off;
   * its cameras are not assigned to anybody, and counting them would make "disable" a setting that
   * changes nothing at the checkpoint — RCA class 4.
   *
   * Deleted integrations are excluded by the same filter every other read uses. Their rows survive
   * for the billing record, not as a licence.
   */
  async assignmentFor(tenantId: string, serviceClientId: string): Promise<AiCameraAssignmentView> {
    const documents = (await this.integrationModel
      .find({
        tenantId: requireCustomerTenant(tenantId),
        serviceClientId: requireServiceClientId(serviceClientId),
        desiredState: AI_INTEGRATION_DESIRED_STATES.enabled,
        deletedAt: { $exists: false },
      })
      .lean()
      .exec()) as AiIntegrationEntity[];

    const cameraIds = new Set<string>();
    for (const document of documents) {
      for (const assignment of document.cameraAssignments ?? []) cameraIds.add(assignment.cameraId);
    }
    return {
      integrationIds: documents.map((document) => document.id),
      cameraIds: [...cameraIds],
    };
  }

  /**
   * The ONLY read path, and the reason no id-only lookup exists in this file.
   *
   * `{ id, tenantId }`, never `{ id }`. An integration id is a UUID and unguessable, but
   * unguessable is not a boundary — it is a hope about the caller. Drop `tenantId` from this filter
   * and `ai-integration.service.spec.ts` goes red on the cross-tenant test by name.
   *
   * The id is validated to the canonical UUID grammar before it reaches the filter. Without that,
   * an operator object survives to Mongo: `{ $ne: null }` for `id` matches an ARBITRARY row inside
   * the tenant, which the tenant clause cannot help with because the row is legitimately theirs.
   */
  private async require(tenantId: string, id: string): Promise<AiIntegrationEntity> {
    const document = (await this.integrationModel
      .findOne({
        id: requireIntegrationId(id),
        tenantId: requireCustomerTenant(tenantId),
        deletedAt: { $exists: false },
      })
      .lean()
      .exec()) as AiIntegrationEntity | null;
    if (!document) {
      throw new NotFoundException({
        code: AI_INTEGRATION_ERROR_CODES.notFound,
        message: `no AI integration with id ${id}`,
      });
    }
    return document;
  }
}

/**
 * A tenant id that is a real customer tenant, applied to every query in this file.
 *
 * `PLATFORM_TENANT_ID` is the reserved platform scope (C3): it is what the platform-scope commands
 * carry, and it names no customer. An `ai_integrations` row under `'platform'` would be tenant
 * business data filed under the operator, visible to whichever platform-scope surface reads it
 * next. This is the one string that must never reach these filters, so it is refused at the door
 * rather than assumed absent.
 */
export function requireCustomerTenant(tenantId: unknown): string {
  const value = typeof tenantId === 'string' ? tenantId.trim() : '';
  if (!value) {
    throw new BadRequestException({
      code: AI_INTEGRATION_ERROR_CODES.invalidRequest,
      message: 'tenantId is required',
    });
  }
  if (value === PLATFORM_TENANT_ID) {
    throw new BadRequestException({
      code: AI_INTEGRATION_ERROR_CODES.platformTenantRefused,
      message: `AI integrations belong to a customer tenant; '${PLATFORM_TENANT_ID}' is the reserved platform scope`,
    });
  }
  return value;
}

function invalidRequest(message: string): never {
  throw new BadRequestException({
    code: AI_INTEGRATION_ERROR_CODES.invalidRequest,
    message,
  });
}

/**
 * A bounded primitive, matched against a pattern, before any value reaches a query filter.
 *
 * TypeScript's `string` parameter type is a compile-time promise about callers in this repo. The
 * values that actually arrive come off an RPC payload as parsed JSON, so `{ $ne: null }` and
 * `{ $gt: '' }` are ordinary objects that satisfy nothing at runtime and become Mongo OPERATORS
 * once they land in a filter. Cross-tenant reads stay blocked by the tenant clause, but an operator
 * still selects an arbitrary row inside the tenant, which no caller asked for.
 */
function requirePrimitiveId(value: unknown, pattern: RegExp, field: string): string {
  if (typeof value !== 'string' || !pattern.test(value.trim())) {
    invalidRequest(`${field} is not a usable identifier`);
  }
  return (value as string).trim();
}

export function requireIntegrationId(id: unknown): string {
  return requirePrimitiveId(id, AI_INTEGRATION_ID_PATTERN, 'id');
}

export function requireServiceClientId(serviceClientId: unknown): string {
  return requirePrimitiveId(serviceClientId, AI_SERVICE_CLIENT_ID_PATTERN, 'serviceClientId');
}

/**
 * The desired state, checked against the runtime constant.
 *
 * `AiIntegrationDesiredState` is erased at compile time and `updateOne` runs no schema validators
 * unless asked, so before this existed a caller could store the literal `"READY"` in `desiredState`
 * — a value the ladder treats as a derived verdict and the schema enum would have refused — and
 * every subsequent read would then report the integration `DISABLED`, because `"READY"` is not
 * `"ENABLED"`. A state nobody can reach through the product, silently wrong in the safe direction,
 * is still a record the operator portal cannot explain.
 */
export function requireDesiredState(next: unknown): AiIntegrationDesiredState {
  const allowed = Object.values(AI_INTEGRATION_DESIRED_STATES) as readonly string[];
  if (typeof next !== 'string' || !allowed.includes(next)) {
    invalidRequest(`desiredState must be one of ${allowed.join(', ')}`);
  }
  return next as AiIntegrationDesiredState;
}

type NormalizedCreateIntent = {
  tenantId: string;
  name: string;
  mode: AiIntegrationMode;
  capabilityPack: string[];
  siteIds: string[];
  cameraIds: string[];
  actorId: string;
};

/**
 * Every field a create may carry. Anything else is REFUSED, not ignored.
 *
 * `strict: 'throw'` on the schema does not cover this path and it is worth being explicit about
 * why: `create()` builds an allowlisted object out of the normalized intent, so Mongoose never sees
 * the caller's payload at all. An unknown key — `observedState`, `revision`, `deletedAt`,
 * `vendorApiKey` — was therefore dropped by THIS function with a `201` and no word to anyone. The
 * schema strictness is still the backstop for anything that writes documents directly; this is the
 * guard at the boundary the caller actually reaches.
 */
export const AI_INTEGRATION_CREATE_FIELDS = [
  'tenantId',
  'name',
  'mode',
  'capabilityPack',
  'siteIds',
  'cameraIds',
  'actorId',
] as const;

/**
 * Explicit validation, not Zod — this service does not depend on it and `tenancy.service.ts` made
 * the same call for the same reason.
 *
 * The capability pack is required and must be NON-EMPTY: an integration with no purposes is a
 * service client that can do nothing, and creating one silently is a customer waiting for results
 * that can never arrive.
 */
export function normalizeCreateInput(input: CreateAiIntegrationInput): NormalizedCreateIntent {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    invalidRequest('an AI integration create request must be an object');
  }
  const allowed = new Set<string>(AI_INTEGRATION_CREATE_FIELDS);
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) invalidRequest(`unknown field ${key} on an AI integration create`);
  }

  const text = (value: unknown, field: string) => {
    if (value === undefined) return '';
    if (typeof value !== 'string') invalidRequest(`${field} must be a string`);
    return (value as string).trim();
  };

  const tenantId = requireCustomerTenant(input?.tenantId);
  const name = text(input?.name, 'name');
  const mode = text(input?.mode, 'mode');
  const actorId = text(input?.actorId, 'actorId');
  const capabilityPack = uniqueTokens(input?.capabilityPack, 'capabilityPack', true);
  const siteIds = uniqueTokens(input?.siteIds, 'siteIds', false);
  const cameraIds = uniqueTokens(input?.cameraIds, 'cameraIds', false);

  if (!name) invalidRequest('name is required');
  if (!actorId) invalidRequest('actorId is required');
  if (!(AI_INTEGRATION_MODES as readonly string[]).includes(mode)) {
    invalidRequest(`mode must be one of ${AI_INTEGRATION_MODES.join(', ')}`);
  }
  if (capabilityPack.length === 0) invalidRequest('capabilityPack must name at least one purpose');
  for (const purpose of capabilityPack) {
    if (!AI_CAPABILITY_PURPOSE_PATTERN.test(purpose)) {
      invalidRequest(`capabilityPack entry ${purpose} is not a device-identity purpose token`);
    }
  }
  for (const resourceId of [...siteIds, ...cameraIds]) {
    if (!AI_RESOURCE_ID_PATTERN.test(resourceId)) {
      invalidRequest(`${resourceId} is not a usable site or camera id`);
    }
  }

  return {
    tenantId,
    name,
    mode: mode as AiIntegrationMode,
    capabilityPack,
    siteIds,
    cameraIds,
    actorId,
  };
}

/**
 * Trimmed and de-duplicated, order preserved — and REFUSING anything that is not a list of strings.
 *
 * This used to answer `[]` for a non-array and skip non-string elements. Both are the same mistake:
 * `capabilityPack: 'alerts_ingest'` became an empty pack and `cameraIds: ['cam-1', null, 42]`
 * became a one-camera grid, each with a `201` and no indication that the caller's request had been
 * partly discarded. On the grid that is the billing record, a silently shorter list is a customer
 * paying for cameras nothing was ever told about.
 *
 * De-duplication stays, and is not tidiness: the same camera listed twice is a pair a later revenue
 * calculation counts twice.
 */
function uniqueTokens(values: unknown, field: string, required: boolean): string[] {
  if (values === undefined) {
    if (required) invalidRequest(`${field} is required`);
    return [];
  }
  if (!Array.isArray(values)) invalidRequest(`${field} must be an array of strings`);
  const seen = new Set<string>();
  for (const value of values as unknown[]) {
    if (typeof value !== 'string' || !value.trim()) {
      invalidRequest(`${field} must contain only non-empty strings`);
    }
    seen.add((value as string).trim());
  }
  return [...seen];
}

/**
 * Field by field, not a spread of the document.
 *
 * A spread would put `_id`, `schemaVersion`, `deletedAt` and the mongoose timestamps on the wire,
 * and would silently publish every column a later work item adds. `observedState` and
 * `readinessStage` are computed HERE and nowhere else, which is what keeps them from disagreeing
 * with the gates they are computed from.
 */
export function toAiIntegrationRecord(document: AiIntegrationEntity): AiIntegrationRecord {
  const readinessGates = (document.readinessGates ?? []) as AiIntegrationReadinessGate[];
  const readinessStage = furthestPassedStage(readinessGates);
  return {
    id: document.id,
    tenantId: document.tenantId,
    name: document.name,
    mode: document.mode,
    desiredState: document.desiredState,
    observedState: deriveObservedState(document),
    ...(readinessStage ? { readinessStage } : {}),
    readinessGates: readinessGates.map((gate) => ({ ...gate })),
    capabilityPack: [...(document.capabilityPack ?? [])],
    siteIds: [...(document.siteIds ?? [])],
    cameraAssignments: (document.cameraAssignments ?? []).map((assignment) => ({
      cameraId: assignment.cameraId,
      assignedAt: assignment.assignedAt.toISOString(),
      ...(assignment.goLiveAt ? { goLiveAt: assignment.goLiveAt.toISOString() } : {}),
      ...(assignment.lastResultAt ? { lastResultAt: assignment.lastResultAt.toISOString() } : {}),
      refusedResultCount: assignment.refusedResultCount ?? 0,
    })),
    ...(document.serviceClientId === undefined
      ? {}
      : { serviceClientId: document.serviceClientId }),
    ...(document.certificateSerial === undefined
      ? {}
      : { certificateSerial: document.certificateSerial }),
    ...(document.redisPublisherId === undefined
      ? {}
      : { redisPublisherId: document.redisPublisherId }),
    subscriptionIds: [...(document.subscriptionIds ?? [])],
    entitlementRevision: document.entitlementRevision ?? 0,
    revision: document.revision ?? 0,
    ...(document.lastHeartbeatAt
      ? { lastHeartbeatAt: document.lastHeartbeatAt.toISOString() }
      : {}),
    ...(document.lastCanaryAt ? { lastCanaryAt: document.lastCanaryAt.toISOString() } : {}),
    ...(document.failureCode === undefined ? {} : { failureCode: document.failureCode }),
    createdBy: document.createdBy,
  };
}
