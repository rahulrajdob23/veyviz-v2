/**
 * The operator console's ONE door to `/web-api/platform/**`.
 *
 * Every URL, every `fetch`, every status-to-outcome mapping in this area is here and nowhere else,
 * so reconciling a route whose shape moved is a one-file edit rather than a hunt through three
 * components. That paid for itself: the lifecycle routes were assumed when this module was written and
 * are merged now, and reconciling them against the gateway's real contract — five segments, two
 * different body shapes, one of them refusing the idempotency key the others require — was an edit to
 * `runLifecycleAction` and to the schemas it names, with no component touched.
 *
 * `operator-portal.ts` next door stays pure — schemas and derivations, no I/O — because the server
 * route handlers import it. This module is browser-only.
 *
 * TWO CLASSIFIERS, NEVER `response.ok`. A read answers 200 or it is not a read
 * (`readOutcomeFromResponse`); a write answers the EXACT status its contract declares
 * (`writeOutcomeFromResponse`, with `okStatus` passed in). `ok` spans 200-299, so accepting it
 * would read a create that answered 200 as a finished provision and an approve that answered 202
 * as an approval that has not happened — the defect class this repo has shipped repeatedly.
 */

import {
  inventoryStateFromResponse,
  platformOperationAcceptedSchema,
  platformOperatorInvitedSchema,
  platformStaffListSchema,
  platformOperationListSchema,
  platformOperationSchema,
  platformTenantSummarySchema,
  provisioningStateFromOperation,
  readOutcomeFromResponse,
  writeOutcomeFromResponse,
  type PlatformActionRequest,
  type PlatformInventoryState,
  type PlatformOperationAccepted,
  type PlatformOperationSummary,
  type PlatformOperatorInvited,
  type PlatformOperatorInviteRequest,
  type PlatformReadOutcome,
  type PlatformStaffList,
  type PlatformTenantCreateRequest,
  type PlatformTenantSummary,
  type PlatformWriteOutcome,
  type TenantLifecycleAction,
  type TenantProvisioningState,
} from '@/lib/platform/operator-portal';
import {
  planFeaturesSchema,
  type ComposeRequest,
  type PlanFeatures,
} from '@/lib/platform/plan-features';

const TENANTS_ENDPOINT = '/web-api/platform/tenants';
const OPERATIONS_ENDPOINT = '/web-api/platform/operations';
const OPERATORS_ENDPOINT = '/web-api/platform/operators';

const tenantPath = (tenantId: string, suffix = '') =>
  `${TENANTS_ENDPOINT}/${encodeURIComponent(tenantId)}${suffix}`;

/**
 * The deadline on one progress read.
 *
 * Without one, a read that never answers never fails: it never counts against
 * `MAX_PROGRESS_READ_FAILURES`, never reaches "Check again", and holds the single-flight gate below
 * shut — so every followed customer's progress freezes on the screen for as long as the tab is
 * open, and nothing on the screen says anything is wrong. Ten seconds is far longer than this read
 * has ever taken and far shorter than an operator's patience.
 */
export const PROGRESS_READ_TIMEOUT_MS = 10_000;

/**
 * The deadline on one WRITE, and it is load-bearing rather than tidy.
 *
 * The rule was already written next door for the progress read — "without one, a read that never
 * answers never fails" — and not applied here, which is the more expensive half. Every dialog in
 * this console protects against a duplicate write through ONE branch: the request rejected, so the
 * outcome is UNKNOWN, so the reason is locked, the idempotency key is kept, and the operator is
 * told that pressing again sends the same request. **That branch is only reachable from a `fetch`
 * that rejects.** A connection left open and silent never rejects, so the dialog sat on
 * "Suspending…" indefinitely with its submit disabled and NO warning at all, and the operator's
 * only way out was to close it — which is precisely the path that used to mint a second key.
 *
 * Longer than the read's ten seconds because a write starts a saga at the far end and a false
 * "unknown outcome" is itself expensive; short enough that the operator is told something.
 */
export const WRITE_TIMEOUT_MS = 30_000;

/** What came back, or nothing at all. `null` means the request never produced an answer. */
type RawAnswer = { httpStatus: number; payload: unknown } | null;

async function call(
  path: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<RawAnswer> {
  const { timeoutMs, ...request } = init;
  try {
    const response = await fetch(path, {
      cache: 'no-store',
      ...request,
      headers: { Accept: 'application/json', ...(request.headers ?? {}) },
      ...(timeoutMs === undefined ? {} : { signal: AbortSignal.timeout(timeoutMs) }),
    });
    const raw = await response.text();
    let payload: unknown = null;
    try {
      payload = raw ? JSON.parse(raw) : null;
    } catch {
      // An unparseable body is not an answer. The status still classifies it, and the schema step
      // downstream refuses `null` — so this degrades to `unreachable`, never to empty data.
      payload = null;
    }
    return { httpStatus: response.status, payload };
  } catch {
    // Refused, timed out, or never left the browser. One thing here: no answer.
    return null;
  }
}

/* ------------------------------------------------------------------------------------------- *
 * Reads. `unreachable` is the answer for anything not understood — there is no branch anywhere
 * below that turns a failure into rows.
 * ------------------------------------------------------------------------------------------- */

export async function readTenantInventory(): Promise<PlatformInventoryState> {
  const answer = await call(TENANTS_ENDPOINT);
  // A request that never left the browser is `unreachable`, not an empty cell.
  if (!answer) return { status: 'unreachable' };
  return inventoryStateFromResponse(answer.httpStatus, answer.payload);
}

/**
 * `GET /web-api/platform/tenants/:id` — one customer.
 *
 * MERGED CONTRACT, not assumed: the gateway has served `GET /api/platform/tenants/:id` since the
 * control-plane lane landed (`platform-tenants.controller.ts`), and the BFF route beside this lane
 * re-projects it through the inventory row schema. The record it answers with carries `createdBy`,
 * `supportAccessPolicy` and `retentionPolicy`; none of those reach here.
 */
export async function readTenant(
  tenantId: string,
): Promise<PlatformReadOutcome<PlatformTenantSummary>> {
  const answer = await call(tenantPath(tenantId));
  if (!answer) return { status: 'unreachable' };
  return readOutcomeFromResponse(answer.httpStatus, answer.payload, platformTenantSummarySchema);
}

/**
 * `GET /web-api/platform/tenants/:id/operations` — every setup record this customer has.
 *
 * **ASSUMED CONTRACT.** `tenancy.operation.list` with a `forTenantId` filter is registered in the
 * owner (`tenancy-command.controller.ts`) and declared in `libs/contracts`, but no gateway route
 * reaches it yet — `mtp/l1-tenant-lifecycle` is building that in a worktree this lane cannot see.
 * The envelope assumed is `{ items: [...] }`, which is the one the tenant inventory already uses.
 *
 * Until it lands this answers `unreachable`, and the detail screen SAYS the setup record could not
 * be read. It does not fall back to inferring progress from the lifecycle badge, which is the
 * inference operator playbook § 13 exists to forbid.
 */
export async function readTenantOperations(
  tenantId: string,
): Promise<PlatformReadOutcome<PlatformOperationSummary[]>> {
  const answer = await call(tenantPath(tenantId, '/operations'));
  if (!answer) return { status: 'unreachable' };
  const outcome = readOutcomeFromResponse(
    answer.httpStatus,
    answer.payload,
    platformOperationListSchema,
  );
  return outcome.status === 'ready' ? { status: 'ready', data: outcome.data.items } : outcome;
}

/**
 * `GET /web-api/platform/operations/:operationId` — ONE setup record, by the id the tenant names.
 *
 * MERGED CONTRACT, and that is why the detail screen reads this instead of the list above. The gateway
 * has served `GET /api/platform/operations/:operationId` since the control-plane lane landed;
 * `GET /api/platform/tenants/:id/operations` has never existed on any gateway, so
 * {@link readTenantOperations} answers `unreachable` for every customer, and the detail screen said
 * "their setup record could not be read" about customers whose record reads perfectly. The tenant
 * record carries `currentOperationId`, so the id needed to read it was already on the screen.
 *
 * The list read is kept rather than deleted: it is the only source of a customer's setup HISTORY, and
 * it starts working the day that gateway route lands. Nothing depends on it today.
 */
export async function readOperation(
  operationId: string,
): Promise<PlatformReadOutcome<PlatformOperationSummary>> {
  const answer = await call(`${OPERATIONS_ENDPOINT}/${encodeURIComponent(operationId)}`);
  if (!answer) return { status: 'unreachable' };
  return readOutcomeFromResponse(answer.httpStatus, answer.payload, platformOperationSchema);
}

/**
 * `GET /web-api/platform/operators` — who we invited to this console.
 *
 * `forbidden` REACHES THE SCREEN RATHER THAN BEING FOLDED INTO `unreachable`, because they lead to
 * opposite actions: one is answered by another operator granting a permission, the other by waiting.
 * `readOutcomeFromResponse` already separates them; this read simply does not throw that away.
 */
export async function readStaff(): Promise<PlatformReadOutcome<PlatformStaffList>> {
  const answer = await call(OPERATORS_ENDPOINT);
  if (!answer) return { status: 'unreachable' };
  return readOutcomeFromResponse(answer.httpStatus, answer.payload, platformStaffListSchema);
}

/* ------------------------------------------------------------------------------------------- *
 * Writes.
 * ------------------------------------------------------------------------------------------- */

/**
 * `POST /web-api/platform/operators` — invite a colleague, or re-send to one already invited.
 *
 * 202, and it is the gateway's declared status rather than a guess: a row is claimed and a link is
 * mailed, and nobody holds a single permission until the human opens it.
 *
 * NO IDEMPOTENCY KEY, and its absence is the decision the gateway's own DTO records: the address IS
 * the key, `iam_invitations` is unique on it, and a second call recycles the account — so pressing
 * twice leaves one live link either way. A key here would promise a dedupe nothing checks.
 *
 * `WRITE_TIMEOUT_MS` so the dialog cannot sit on "Sending…" for ever against a connection left open
 * and silent — the branch the console's unknown-outcome copy is only reachable from.
 */
export async function inviteOperator(
  body: PlatformOperatorInviteRequest,
): Promise<PlatformWriteOutcome<PlatformOperatorInvited>> {
  const answer = await call(OPERATORS_ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    timeoutMs: WRITE_TIMEOUT_MS,
  });
  if (!answer) return { status: 'unavailable' };
  return writeOutcomeFromResponse(answer.httpStatus, answer.payload, {
    okStatus: 202,
    schema: platformOperatorInvitedSchema,
  });
}

/** `POST /web-api/platform/tenants` — 202, because nothing is provisioned by the time it answers. */
export async function createTenant(
  body: PlatformTenantCreateRequest,
): Promise<PlatformWriteOutcome<PlatformOperationAccepted>> {
  const answer = await call(TENANTS_ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    timeoutMs: WRITE_TIMEOUT_MS,
  });
  if (!answer) return { status: 'unavailable' };
  return writeOutcomeFromResponse(answer.httpStatus, answer.payload, {
    okStatus: 202,
    schema: platformOperationAcceptedSchema,
  });
}

/**
 * `POST /web-api/platform/tenants/:id/approve` — 200, because `approvedBy` is written before the
 * owner replies. No body: the approver comes from the verified session at the gateway, and a body
 * here could only ever be a caller trying to name somebody else.
 */
export async function approveTenant(
  tenantId: string,
): Promise<PlatformWriteOutcome<PlatformTenantSummary>> {
  const answer = await call(tenantPath(tenantId, '/approve'), {
    method: 'POST',
    timeoutMs: WRITE_TIMEOUT_MS,
  });
  if (!answer) return { status: 'unavailable' };
  return writeOutcomeFromResponse(answer.httpStatus, answer.payload, {
    okStatus: 200,
    schema: platformTenantSummarySchema,
  });
}

/**
 * `POST /web-api/platform/tenants/:id/{suspend,reactivate,retry,delete,accept-verification}` — 202.
 *
 * MERGED CONTRACT, and the 202 is now read off the gateway rather than reasoned about: all five carry
 * `@HttpCode(HttpStatus.ACCEPTED)` and answer `{ tenantId, operationId, state }`. Each enqueues or
 * re-arms an operation and the engine does the work on its next poll, so a 200 would tell an operator
 * the customer was fixed, or stopped, at a moment when they demonstrably were not. Approve is the
 * exception at 200 because it only stamps a field.
 *
 * THE BODY IS PER ACTION, which is the half a shared type got wrong. `retry` and `accept-verification`
 * refuse an idempotency key at the owner, so the parameter takes the union and {@link buildActionBody}
 * constructs the right member — a body assembled from a superset was a 400 on two of these five routes.
 */
export async function runLifecycleAction(
  action: TenantLifecycleAction,
  tenantId: string,
  body: PlatformActionRequest,
): Promise<PlatformWriteOutcome<PlatformOperationAccepted>> {
  const answer = await call(tenantPath(tenantId, `/${action}`), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    timeoutMs: WRITE_TIMEOUT_MS,
  });
  if (!answer) return { status: 'unavailable' };
  return writeOutcomeFromResponse(answer.httpStatus, answer.payload, {
    okStatus: 202,
    schema: platformOperationAcceptedSchema,
  });
}

/**
 * `GET /web-api/platform/tenants/:id/plan-features` — owner decision D15's Plan & Features read.
 *
 * MERGED CONTRACT: `platform-tenants.controller.ts#getPlanFeatures` serves it under
 * `platform.tenants.view`, the same key as the customer detail read this section renders inside.
 *
 * A SEPARATE READ FROM `readTenant`, deliberately. The tenant record is what a customer IS; this is
 * what they are entitled to, and it costs an entitlement resolution on the owner. Folding it into
 * the detail read would make every visit to a customer page pay for a section the operator may never
 * open, and would blank the whole page whenever the plan catalogue is unconfigured.
 */
export async function readPlanFeatures(
  tenantId: string,
): Promise<PlatformReadOutcome<PlanFeatures>> {
  const answer = await call(tenantPath(tenantId, '/plan-features'));
  if (!answer) return { status: 'unreachable' };
  return readOutcomeFromResponse(answer.httpStatus, answer.payload, planFeaturesSchema);
}

/**
 * `POST /web-api/platform/tenants/:id/modules` — owner decision D15's compose.
 *
 * 200, NOT 202, and it is the gateway's declared status rather than a guess: this write opens no
 * operation. The composition is on the aggregate by the time it answers and the reply IS the new
 * state, so the screen renders what it was handed rather than following a timeline.
 *
 * NO IDEMPOTENCY KEY. The composition is the request — the same array sent twice is the same end
 * state — and `expectedModuleRevision` is a stronger guarantee than a key would be: it also refuses
 * a DIFFERENT second write from another operator, which is the case a key cannot see.
 *
 * `WRITE_TIMEOUT_MS`, like every other write here, so the section cannot sit on "Saving…" against a
 * connection left open and silent — the branch the unknown-outcome copy is only reachable from.
 */
export async function composeModules(
  tenantId: string,
  body: ComposeRequest,
): Promise<PlatformWriteOutcome<PlanFeatures>> {
  const answer = await call(tenantPath(tenantId, '/modules'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    timeoutMs: WRITE_TIMEOUT_MS,
  });
  if (!answer) return { status: 'unavailable' };
  return writeOutcomeFromResponse(answer.httpStatus, answer.payload, {
    okStatus: 200,
    schema: planFeaturesSchema,
  });
}

/* ------------------------------------------------------------------------------------------- *
 * Progress polling.
 * ------------------------------------------------------------------------------------------- */

async function readOneOperation(
  operationId: string,
  timeoutMs: number,
): Promise<TenantProvisioningState | null> {
  const answer = await call(`${OPERATIONS_ENDPOINT}/${encodeURIComponent(operationId)}`, {
    timeoutMs,
  });
  if (!answer || answer.httpStatus !== 200) {
    return null;
  }
  const parsed = platformOperationSchema.safeParse(answer.payload);
  // `null` is a FAILED READ — counted by `progressAfterRead`, never rendered as a state, because a
  // screen that forgets its failed reads polls a dead BFF for ever.
  return parsed.success ? provisioningStateFromOperation(parsed.data) : null;
}

/**
 * One batch of progress reads, and AT MOST ONE BATCH AT A TIME.
 *
 * The gate lives here rather than at each call site, and that is the whole point of the function.
 * The first read, the poll, the refresh after an approval and the operator's own "Check again" all
 * arrive through this one door — and the last of those is a button a worried operator presses
 * repeatedly, so an unguarded call site is a console amplifying the outage it is reporting. Four
 * call sites each remembering to check a flag is three chances to forget. The check-and-set is
 * atomic because nothing awaits between them.
 *
 * `inFlight` is the CALLER's — a React ref satisfies `{ current: boolean }` — so the screen can
 * disable the retry while a batch is out rather than accepting a click it will drop.
 *
 * `timeoutMs` is an argument only so that this function's own test need not wait ten seconds.
 */
export async function readProgressBatch(
  entries: Array<[string, string]>,
  inFlight: { current: boolean },
  apply: (tenantId: string, read: TenantProvisioningState | null) => void,
  timeoutMs: number = PROGRESS_READ_TIMEOUT_MS,
): Promise<void> {
  if (inFlight.current || entries.length === 0) {
    return;
  }
  inFlight.current = true;
  try {
    await Promise.all(
      entries.map(async ([tenantId, operationId]) => {
        apply(tenantId, await readOneOperation(operationId, timeoutMs));
      }),
    );
  } finally {
    inFlight.current = false;
  }
}
