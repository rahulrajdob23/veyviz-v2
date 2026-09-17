# Operator lifecycle routes — the exact request/response shapes (register T2-2)

**From:** L1 (owns `services/tenancy/**` and `services/api-gateway/src/api/platform/**`),
branch `mtp/l1-tenant-lifecycle`
**To:** L3 (Web: operator console), branch `mtp/l3-console-actions`
**Status:** the shapes below are what this branch IMPLEMENTS. If a shape changes, this file changes
in the same commit. Written early and deliberately: the console lane is building the buttons against
these routes at the same time, and a shape agreed in a chat window is a shape nobody can check.

Three things land here, and they are separable:

1. `POST /api/platform/tenants/:id/suspend` — **new**
2. `POST /api/platform/tenants/:id/reactivate` — **new**
3. `currentOperationId` on the tenant row — **new field on an existing route**, and it is the
   closure of `l3-2.md` (register item l3-2, marked BLOCKING for T2-1)

`POST /api/platform/tenants/:id/approve` is unchanged and is listed only so the set is complete.

---

## 1. Suspend a customer

```
POST /api/platform/tenants/:id/suspend
```

- **Permission:** `platform.tenants.suspend`
- **`:id`** is the tenant **aggregate id** (lowercase UUID), the same id `GET /api/platform/tenants`
  returns as `id`. Not the slug.

**Request body**

```json
{
  "idempotencyKey": "a string the CONSOLE chooses, 1..200 chars",
  "reason": "optional, 1..1000 chars"
}
```

`idempotencyKey` is **required and is yours**. It is not minted by the gateway, for the same reason
it is not minted on create: a key the gateway invents is fresh on every attempt, so the retry that
idempotency exists to make safe — the operator's browser resending after a timeout — would open a
second suspension. Reuse the same key for a retry of the same button press; mint a new one for a new
decision.

**Response — `202 Accepted`**

```json
{ "tenantId": "…", "operationId": "…", "state": "PENDING" }
```

Identical in shape to `POST /api/platform/tenants`. **202, not 200**, and the difference is real:
the suspension has been _recorded and queued_, not performed. The aggregate moves and the runtime
catalog is republished seconds later, not when this call answers. Follow it through
`GET /api/platform/operations/:operationId` exactly as you already follow a create.

> ### WHAT SUSPENSION NOW DOES, AND THE THREE THINGS THE CONSOLE STILL MUST NOT SAY
>
> **UPDATED — the gap this call-out described is CLOSED.** It used to read "a completed suspension
> does not stop anybody signing in on this build", and that was measured and true: the published
> `ACTIVE`-only `allowlists.keycloakAllowedTenants` had no runtime consumer, and every sign-in
> decision read `process.env.KEYCLOAK_ALLOWED_TENANTS`, which Helm renders **once per deploy**. A
> ConfigMap value does not change because this saga published a document.
>
> **`api-gateway/src/auth/tenant-state.ts` is now that consumer.** It reads the published catalog
> over `tenancy.catalog.get` and refuses a stopped customer at both sign-in doors — the browser
> session through `OidcGuard`, and the in-app credential and refresh paths through
> `MobileAuthService`. Both answer **403 with the stable code `tenant_suspended`**. The check runs on
> **every request**, so a session that was already open when the operator pressed the button is
> refused too; there is no logout to wait for.
>
> **Four things are still true and the copy has to survive all of them:**
>
> 1. **IT IS NOT INSTANT, AND THERE IS NO GUARANTEED UPPER BOUND.** On a healthy cell each pod
>    re-reads the catalog every 30 s, so the customer's people stop within about a minute. That is
>    the TYPICAL case and not a promise: if a pod's read fails it keeps serving its last-known-good
>    copy and postpones the next attempt another 30 s, indefinitely, and the time from the button
>    press to the catalog actually being published is itself unbounded (the saga retries). **Write
>    "Sign-in usually stops within a minute", never "Access stopped" and never a countdown.** An
>    earlier draft of this call-out said "one cache window" as though it were a bound; it is not.
> 2. **IT STOPS PEOPLE, NOT MACHINES.** Cameras, devices and service clients authenticate with mTLS
>    certificates and are deliberately untouched — see §5. A suspended customer's cameras keep
>    connecting; their staff cannot sign in.
> 3. **A CONTROL-PLANE OUTAGE SERVES RATHER THAN REFUSES.** If the gateway cannot read the catalog it
>    keeps its last-known-good copy and, failing that, lets everyone through and raises
>    `veyviz_api_tenant_state_catalog_read_failures_total`. A tenancy outage must not lock every
>    paying customer out of a cell. So a suspension recorded during such an outage takes effect when
>    the read recovers — see point 1.
> 4. **SIGN-IN IS REFUSED, AND KEYCLOAK STILL AUTHENTICATES THEM.** Those are two different
>    sentences and an earlier draft of this point said only the second, contradicting the table
>    below on the headline property. What happens: Keycloak issues a perfectly good token — it has
>    no lifecycle awareness and `/keycloak` is its own public backend — and then the web app refuses
>    to mint a session from it. So the customer reaches a failed sign-in, not a working one.
>    (An earlier round left this door open on a reading of BILL-001. BILL-001 is about a customer
>    who has not PAID, which is subscription expiry and degraded entitlements — a different state
>    from an operator pressing suspend. It does not rule here.)
>
> ## THE FAIL-OPEN INVENTORY — what a suspended customer can and cannot reach
>
> **RE-DERIVED FROM THE CODE, not edited from the previous version. This table has been wrong three
> rounds running and always in the same direction — overstating what suspension achieves.** Every
> row therefore says what it depends on and how it is known. `demonstrated` names a test that fails
> if the row stops being true. `believed` means it was read in the source and nothing holds it.
> A wrong `demonstrated` is worse than an honest `believed`.
>
> **THE CONDITION EVERY REFUSAL SHARES.** Each one asks the api-gateway, directly or through it, and
> the gateway answers from a catalog it re-reads on a window. **If that chain cannot answer, the
> customer is SERVED.** Deliberate: refusing on an unanswered check turns a control-plane blip into a
> sign-in outage for the whole cell. Serving is no longer silent — web logs
> `tenant_suspension_check_indeterminate` on an unreachable gateway, on an unreadable 403, and on any
> non-2xx that is not the 403 (`apps/web/lib/auth/tenant-suspension.ts:34,45,60`); signalling logs
> `principal_permissions_unresolved`; the gateway counts
> `veyviz_api_tenant_state_catalog_read_failures_total`. **A readable ordinary 403 is silent, and
> that is correct** — `{ code: 'FORBIDDEN' }` is the gateway ANSWERING "not suspended, and not
> permitted for some other reason", which is a definite answer rather than a failure to answer
> (`tenant-suspension.ts:52`, pinned by `tenant-suspension.spec.ts` "is false for an ordinary 403"). **Read every "refused" below as "refused,
> while the control plane is answering".**
>
> ### A. Getting IN — new requests
>
> | door                                                 | after suspension                                                | how known                                                                                                                                                                                                           |
> | ---------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
> | Browser sign-in (`/api/auth`)                        | **refused** — no session is minted                              | demonstrated: `apps/web/tests/nextauth.spec.ts` "refuses a browser sign-in for an operator-suspended customer"                                                                                                      |
> | Mobile sign-in, PKCE exchange, refresh               | **refused** before any credential reaches Keycloak              | demonstrated: `tenant-state-enforcement.spec.ts` door 2                                                                                                                                                             |
> | `/web-api/*` and `/api/*` (both gateway deployments) | **refused** 403 `tenant_suspended`                              | demonstrated for `api-core`: `tenant-state-enforcement.spec.ts` door 1. `api-alerts` is the same image and is **believed**, not separately exercised                                                                |
> | TURN credentials (`/web-api/live/credentials`)       | **refused**                                                     | demonstrated: `app/web-api/live/credentials/route.spec.ts`                                                                                                                                                          |
> | `/signaling/{ice,ws-ticket,offer}`                   | **refused**                                                     | **believed** — `principal-permissions.spec.ts` tests the RESOLVER, against bytes the gateway's own filter rendered; the call in `verifySignalingBearerJwt` is bootstrap code and deleting it leaves that test green |
> | A NEW websocket ticket (gateway, signalling, MQTT)   | **refused** — every mint route is behind one of the doors above | believed for MQTT (`POST /api/ws/ticket` needs an internal token, so only a gateway-guarded caller can reach it)                                                                                                    |
> | Keycloak itself (`/keycloak`)                        | **reachable** — authenticates and refreshes forever             | **believed** — read from the edge URL map (its own public backend, priority 10) and from Keycloak having no lifecycle input; no test names it                                                                       |
>
> ### B. Getting in with something ALREADY ISSUED — and this is where the previous version was wrong
>
> An unused websocket ticket minted seconds before the operator pressed suspend is **still a valid
> ticket**. The honest claim is not "no new socket"; it is **"no new ticket, and an unused one works
> until it expires"**.
>
> | door                                                    | an unused ticket, after suspension                                                                            | how known                                                                                                                                                                                                               |
> | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
> | gateway `/ws/alerts`                                    | **refused at upgrade** — tenant state is re-checked there                                                     | demonstrated: `tenant-state-ws-gate.spec.ts`                                                                                                                                                                            |
> | signalling `/signaling/events`, signalling `/ws/alerts` | **still opens**, then closes at the ticket's expiry (≤5 min, 60 s default)                                    | believed — the upgrade is ticket-only, carries no bearer, and signalling has no way to ask about the tenant without one                                                                                                 |
> | MQTT `/ws/sd`, `/ws/state`                              | **still opens AND STARTS A NEW LIVE-FRAME STREAM**, then closes at the ticket's expiry (≤5 min, 60 s default) | believed — `index.ts:1373` consumes the ticket with no tenant re-check and `:1596` subscribes the socket to camera frames and publishes fallback demand. "Opens a socket" understated this: the ticket starts new video |
>
> ### C. What they KEEP, and for how long
>
> | what                                                            | bound                                                                                                                                                                  | how known                                                                                                                                                                                                                                                |
> | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
> | A web session already open                                      | **lives on.** The shell loads, every screen answers 403, and `requireRequestAuth` does not re-check per request — so they see an error page, not the product. No data. | believed — read in source, no test                                                                                                                                                                                                                       |
> | Any ticketed websocket already open (all five paths)            | closes at ticket expiry, ≤5 min                                                                                                                                        | the closing MECHANISM is demonstrated (`libs/shared/src/ws/socket-expiry.test.mjs`); that each of the five paths CALLS it is **believed** — see the note below                                                                                           |
> | **An established Live video stream**                            | **NO PROVEN BOUND** — the claim was withdrawn, not softened; see below                                                                                                 | believed                                                                                                                                                                                                                                                 |
> | An in-flight HTTP media response (recording playback, download) | **no cutoff** — `/web-api/*` authorises once and then returns `upstream.body` as a stream; nothing interrupts a response already flowing                               | believed — `apps/web/app/web-api/[...path]/route.ts:394`                                                                                                                                                                                                 |
> | A Keycloak access token                                         | until expiry, renewable indefinitely                                                                                                                                   | believed — Keycloak is upstream of everything here                                                                                                                                                                                                       |
> | Their cameras and service clients                               | **unaffected, permanently, by ruling**                                                                                                                                 | demonstrated: `tenant-state-enforcement.spec.ts` "a suspended customer keeps their machines" — a verified device and a verified service client are both admitted on a stopped tenant, and the lifecycle check is asserted never to run on those branches |
>
> ### THE HEADLINE RESIDUAL — ESTABLISHED MEDIA HAS NO PROVEN SUSPENSION BOUND
>
> **This is the third correction to this row and the last, because the previous two were both
> attempts to find a bound instead of admitting there is not one.** First it said "no data, no
> media", which was false for a stream already playing. Then it said "≤5 minutes of relay, then it
> dies". **That is also wrong, and it was relayed to the product owner before it was checked.**
>
> **Why the five minutes was wrong — two different clocks.** A TURN _credential_ expires in five
> minutes. A TURN _allocation_ is a separate object with its own lifetime (ten minutes by default),
> and its permissions last five minutes **from their most recent refresh**. Refusing to issue a new
> credential prevents a NEW allocation; it does not destroy one that already exists. **coturn
> documents its timestamp-based (REST) credential as a separate mechanism from allocation and
> permission lifetimes** — the credential governs who may ASK for an allocation, not how long one
> already granted survives, and that is the same distinction that made the five-minute claim wrong.
> The deployed config sets only `stale-nonce=600`
> (`deploy/k8s/base/live-video/turn/workload.yaml:21`), which governs nonce lifetime and neither of
> the other two. `apps/web/lib/live/turn-credentials.ts` mints the five-minute credential and
> `app/web-api/live/credentials/route.spec.ts` proves it expires — **that is a bound on obtaining a
> NEW relay, and it is the only thing either of them proves. Nothing proves the media stops.**
>
> **And relay is not the only path.** On mobile, `mobileWhepSessionRuntime.ts` tries a connector
> session FIRST, before WHEP, over host and server-reflexive candidates — and that path is
> **deliberately uncapped**: its own source says `scheduleViewerLeaseCutoff` is not called on a
> direct session because those bytes are not billed to us. Closing the signalling socket afterwards
> does not close the peer either; `fail()` is a no-op once the session has settled.
>
> **So: a suspension does not stop video that is already playing, and there is no measured upper
> bound on how long it keeps playing.** What it does stop is every attempt to START one, and every
> credential, ticket and token needed to start one — which is table A, and that part is real.
>
> **What it would take, and it is more than one thing.** `services/signaling/src/mediamtx-reader-control.ts`
> can already list and `kick` MediaMTX WebRTC and RTSP sessions, so a sweeper reacting to the
> lifecycle change would close the cloud path. **It would not close a connector-to-viewer peer**,
> which never touches MediaMTX — that needs the connector to be told, or the viewer lease to be
> applied to direct sessions as well. Both are a different shape from everything in this lane, all
> of which is a check on a request path.
>
> ### WHY THREE ROWS SAY `believed` WHERE A TEST ALMOST EXISTS
>
> The five websocket paths each call the shared expiry helper on one line. **Deleting that line from
> the gateway, signalling or MQTT leaves the shared helper's own tests green** — they exercise the
> helper, not the call. The three call sites live in module-scope bootstrap code in processes that
> start listeners on import, so a unit test cannot reach them without a harness none of those files
> has. MQTT is the partial exception: its expiry is a **required** field and a **required** argument,
> so dropping the value is a compile error — but deleting the call is not.
>
> ### TIMING HAS NO GUARANTEED UPPER BOUND
>
> Typically under a minute. A gateway pod whose catalog read keeps failing serves its last-known-good
> copy indefinitely, and the time from the operator pressing the button to the catalog being
> published is itself unbounded because the saga retries.
>
> ### THE SENTENCE TO GIVE THE OWNER
>
> **Fifth version. Every clause carries its own condition, because the previous four each hid one
> and each needed a correction after it had already been relayed.**
>
> > **While our control plane is answering, suspending a customer stops them getting in.** Nobody
> > from that company can sign in — on the web or on the phone — and they cannot open a new screen,
> > start a new live view, or fetch a recording. It usually takes effect within a minute of the
> > operator pressing the button.
> >
> > **If our control plane is not answering, they are let in.** We chose that: the alternative is
> > that one of our own outages locks out every paying customer on the cell. It is logged each time.
> >
> > **It does not reach backwards.** Whatever is on their screen stays there until the page asks for
> > something new. A video already playing keeps playing, and we cannot yet say for how long. And for
> > up to a minute, a viewer whose phone was already holding a live-video pass can still start a new
> > camera stream with it.
> >
> > **Their cameras never stop.** Recording continues throughout and nothing is deleted, so
> > reactivating needs no reprovisioning — they are back once the change reaches the running system.
>
> **Clause by clause, with the file that makes it true:**
>
> | clause                                                    | what makes it true                                                                                                                                                                                                                                                                                                                         |
> | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
> | "while our control plane is answering"                    | `apps/web/lib/auth/tenant-suspension.ts:46` returns false — served — on any answer that is not a definite `tenant_suspended`, and the gateway serves last-known-good on an unreadable catalog                                                                                                                                              |
> | "nobody can sign in… web or phone"                        | `apps/web/tests/nextauth.spec.ts`; `tenant-state-enforcement.spec.ts` door 2                                                                                                                                                                                                                                                               |
> | "cannot open a new screen… fetch a recording"             | `OidcGuard` on `/api/*`, demonstrated in `tenant-state-enforcement.spec.ts` door 1                                                                                                                                                                                                                                                         |
> | "start a new live view"                                   | the TURN credential route and `/signaling/*`, tables A and B                                                                                                                                                                                                                                                                               |
> | "usually within a minute"                                 | 30 s cache window per pod; **no guaranteed upper bound**, see the timing section                                                                                                                                                                                                                                                           |
> | "if not answering, they are let in… logged"               | `tenant-suspension.ts:34,45,60`, `principal_permissions_unresolved`, `veyviz_api_tenant_state_catalog_read_failures_total`                                                                                                                                                                                                                 |
> | "whatever is on their screen stays"                       | there is no push logout and no purge; enforcement is on the NEXT request                                                                                                                                                                                                                                                                   |
> | "a video already playing keeps playing"                   | the media residual above — no proven bound                                                                                                                                                                                                                                                                                                 |
> | "for up to a minute… can still start a new camera stream" | `services/mqtt-bridge/src/index.ts:1373` consumes a pre-suspension `/ws/sd` ticket with no tenant re-check, and `:1596` then subscribes that socket to camera frames and publishes fallback demand. **A ticket is not just a socket: it starts a NEW live-frame stream.** Bounded by the ticket's own expiry — 60 s default, 5 min maximum |
> | "their cameras never stop"                                | `tenant-state-enforcement.spec.ts` "a suspended customer keeps their machines"; `TENANT_SUSPEND_STEPS` touches no certificate                                                                                                                                                                                                              |
> | "back once the change reaches the running system"         | catalog republish plus gateway cache propagation; no reprovisioning                                                                                                                                                                                                                                                                        |
>
> **The five corrections this sentence has already needed, kept so a sixth is less likely:**
>
> - ~~"loses every screen immediately"~~ — no push logout, no purge; enforcement is on the next request.
> - ~~"anything else already streaming stops"~~ — true of the five ticketed websockets only. An HTTP
>   media response is authorised once and then streams.
> - ~~"goes dark within about five minutes"~~ — withdrawn; credential expiry is not media expiry.
> - ~~"brings them straight back"~~ — accurate but vague; it needs no reprovisioning and returns after
>   propagation.
> - ~~"nothing they already hold will let them start anything new"~~ — **false.** A pre-suspension SD
>   ticket starts a new live-frame stream until it expires.

---

## 2. Reactivate a customer

```
POST /api/platform/tenants/:id/reactivate
```

Identical in every respect to suspend — same permission, same body, same `202` shape, same refusal
table — except that it is legal only from `SUSPENDED`.

**The permission is `platform.tenants.suspend`, not a new key,** and that is deliberate rather than
an oversight. It is the one capability "stop and start a customer's service"; the canonical
permission catalogue (`libs/shared/src/domain/permission-catalog.ts`) declares
`platform.tenants: ['view', 'create', 'approve', 'suspend', 'delete']` and has no `reactivate`.
Inventing one would mean shipping a route gated on a key nothing seeds, so reactivate would be dead
on arrival for every operator — strictly worse than an operator who can stop a customer also being
able to start them again, which is the less dangerous of the two directions.

---

## 3. `currentOperationId` on the tenant row — this closes `l3-2.md`

`GET /api/platform/tenants` and `GET /api/platform/tenants/:id` now return one extra optional field
on every tenant record:

```json
{
  "id": "…",
  "slug": "…",
  "lifecycleState": "PROVISIONING",
  "currentOperationId": "…"
}
```

**What the console should do with it:** stop taking the operation id from its own create response and
take it from the row. That is the one-line change `l3-2.md` §"Web-side cost of landing it" predicted,
and it makes the waiting state visible on the four rows the register says it is invisible on today —
after a reload, tomorrow, for a different operator, and for a customer created before the console
existed.

> **ONE THING WILL SILENTLY UNDO THIS AND IT IS ON YOUR SIDE OF THE LINE.**
> `platformTenantSummarySchema` in `apps/web/lib/platform/operator-portal.ts:97-110` is a plain
> `z.object`, so zod's default **strip** applies — its own header says so on purpose: "anything a
> future upstream adds is dropped by zod's default strip rather than forwarded to the browser". The
> gateway will send `currentOperationId` and the BFF will delete it before the browser sees it, with
> no error anywhere. **Add `currentOperationId: z.string().trim().min(1).optional()` to that schema.**
> `.optional()`, not required: a tenant with no operation legitimately has none, and every other
> field in that object is required precisely because a missing one should fail the read.
>
> That file is `apps/web` and therefore yours, not ours — it is called out here because the failure
> mode is silent and would read as "L1 never shipped the field".

**Three things about it that matter, stated so they are not discovered:**

- It is **derived on read, not stored.** It is the tenant's **newest** operation by creation time,
  whatever state that operation is in. `l3-2.md` offered a stored field set on claim and cleared on
  settle; derived is strictly better here because it cannot go stale and it adds no write seam to the
  tenant aggregate.
- It therefore **does not clear when the operation settles.** That is intentional and `l3-2.md`
  explicitly permits it ("a stale id is not harmful — the console reads the operation and shows what
  it says"). It is also what makes a _failed_ suspend visible: an operation that failed is terminal,
  so a field that cleared on settle would show the console nothing at the exact moment it matters.
- It is **absent** on a tenant that has no operation at all — a row imported by pack 01 WI-2 rather
  than created through this console. Absent means "there is no operation to read", never "the read
  failed".

**Not built, and recorded here rather than left to be discovered:** `GET
/api/platform/tenants/:id/operations` (option B in `l3-2.md`). Option A closes the blocking item,
option B is a history/retry screen's route, and no screen wants it yet.

---

## 4. What the operation timeline says for these two

The step names the console will see on `GET /api/platform/operations/:operationId` — useful if you
render step labels rather than only the rolled-up state:

| operationType       | steps, in order                        |
| ------------------- | -------------------------------------- |
| `tenant.create`     | unchanged                              |
| `tenant.suspend`    | `suspend-access`, `confirm-suspension` |
| `tenant.reactivate` | `restore-access`, `confirm-activation` |

`detailSafe` values these two steps can produce, all of them already operator-safe tokens:
`suspension_catalog_republished`, `suspension_confirmed`, `reactivation_catalog_republished`,
`reactivation_confirmed`, `catalog_readback_disagreed`.

**Two of those were renamed after review and the old names must not be rendered.** They were
`suspension_access_cut` and `reactivation_access_restored`, which claimed a door had been shut and
opened, on a build where nothing read the runtime catalog. **The door does move now** (see the
updated call-out under §1) — but the tokens deliberately stay as they are, because they name what
_this step_ did: republished the catalog and proved the read-back. The cut is the gateway's act, one
hop away and one cache window later.

**Reactivation is verified, and it is worth knowing what by.** `confirm-activation` asserts that the
published document says `ACTIVE` **and** that the customer is back in its allowlist — which is the
exact field the gateway reads to open the door, so the step proves the customer can sign in rather
than merely relabelling them. What it does **not** prove is that the product behind the door works;
nothing in the create saga proves that for a new customer either. Do not render "Verified" for a
reactivation — "Service restored" is the honest label.

`provisioningStateFromOperation` in `apps/web/lib/platform/operator-portal.ts` needs no change: these
operations use the same `PENDING` / `RUNNING` / `SUCCEEDED` / `FAILED` vocabulary the create saga
already uses.

**Corrected after building it, so the doc is not more generous than the code:** these two operations
do **not** park. Neither step can raise a configuration-blocked failure, so `WAITING_CONFIGURATION`
is reachable on a `tenant.create` operation and on neither of these. A suspension that cannot
complete stays `RUNNING` and retries, or ends `FAILED` — and the tenant is left in `SUSPENDING`
rather than moved to a failure state, because a stalled suspension is genuinely mid-suspension.

**Corrected AGAIN after review, because the sentence that used to end that paragraph — "so a retry
resumes" — was measured false and is now measured true only through a specific route.** A suspension
that spends its attempt budget ends `FAILED` with the tenant in `SUSPENDING`; the machine's only edge
out of `SUSPENDING` is `SUSPENDED`, and nothing drives it any more because a terminal operation is
never claimed again. Before the fix, **both** commands then refused with
`tenancy_lifecycle_transition_not_legal` and the customer was stranded — neither running nor stopped
— recoverable only by editing the database. The door now accepts a **resume**: a suspend is legal
from `SUSPENDING` and a reactivate from `REACTIVATING` when nothing is in flight.

**What the console must do with that, because it is not automatic:**

- The resume needs a **NEW `idempotencyKey`**. The old key still names the failed operation and will
  be answered with it — correctly, that is what became of that request.
- A `FAILED` suspend row is therefore **actionable**: offer "Try again", not just "Failed".
- Nothing self-heals. A stranded `SUSPENDING` customer stays that way until an operator presses the
  button again.

**Note what `SUSPENDING` means for the customer: their people are ALREADY STOPPED.** The gateway
treats `SUSPENDING` exactly as it treats `SUSPENDED`, deliberately — a suspension that spends its
attempt budget stays at `SUSPENDING` forever and nothing self-heals it, so reading only `SUSPENDED`
would make a stalled suspension a suspension that never happened. The row is therefore "Suspension
incomplete — sign-in already stopped": actionable for the operator, and not a customer who is still
working.

**`REACTIVATING` is the opposite and the asymmetry is deliberate:** the gateway serves a customer in
`REACTIVATING`, so a stalled reactivation lets them back in rather than stranding a paying customer
outside their own product. In both directions the operator's decision takes effect at the first
step.

---

## 5. One consequence for the copy on the screen

**Suspension is not deletion, and the console must not say or imply that it is.** Suspending a
customer marks them suspended and drops them out of the published runtime allowlist. It deletes
nothing, and in particular it **does not revoke any device or camera certificate** — a prior ruling,
because revoking on a lapse means an engineer visit to every site to re-enrol the hardware. A
reactivate brings the same customer back with their cameras still enrolled.

**It DOES stop their people signing in** — see the updated call-out under §1 — **and it stops nothing
else.** Both sentences in that pair have to survive together, or the copy on the button will be wrong
in one direction or the other. In particular the cameras keep connecting: device and service-client
mTLS is not a sign-in and is not touched, which is the same ruling as the certificate one above,
reached from the same place.

The deletion chain (`DELETION_REQUESTED → FROZEN → …`) is a different pack and has no route here.

---

## 6. AN OWNER QUESTION THIS LANE CANNOT ANSWER: a suspended customer keeps their scheduled reports

**Raised here rather than settled in a code comment, because it has a revenue consequence nobody has
been shown.** `buildTenantCatalogProjection` filters only `DELETED` out of the serving surfaces, so
suspension removes a customer from exactly **one of four**: they leave
`allowlists.keycloakAllowedTenants` and stay in `discovery.tenants`, `workspaceCatalog` and
`reportCatalog`. `reportCatalog` is the one with a live consumer — `services/reports` — so **the
scheduled email/WhatsApp reports the `business` tier bills for keep going out to a customer an
operator has stopped.**

The lane's existing behaviour is deliberate and is pinned by a test ("a suspended customer is still
in the catalog"), so this is a decision to confirm or reverse, not a bug to fix quietly.

**The obvious fix is measured wrong, and that is why this is a question rather than a commit.**
Filtering `SUSPENDED` out of `reportCatalog` would trip the reports reader's own coverage refusal:
`tenant-report-catalog.reader.ts` compares the catalog against the **deployed** tenant list from
`REPORT_TENANT_CATALOG_ENV` and refuses any revision that does not account for every deployed id
(`not-covering`, "serving the last good catalog rather than dropping their scheduled reports"). The
deployed ConfigMap still names the suspended customer, so dropping them would make the whole revision
unservable and freeze reports for **every** customer on the cell until a separate Helm edit landed.

**So the choices are, in the order they cost:**

1. **Leave it.** A suspended customer keeps receiving reports. Cheapest, and wrong for the money.
2. Give the projection a **suspension tombstone** the reports reader can distinguish from an
   omission — the same shape `DELETED` already has, which the reader already handles. Needs a change
   in `services/reports` (not this lane's path) and in the shared projection schema.
3. Have `services/reports` skip a tenant whose `lifecycle[slug]` is `SUSPENDED` while still counting
   it as covered. Smallest real fix; still `services/reports`.

Option 1 is what ships today. **Nothing in `services/tenancy` can close this alone.**
