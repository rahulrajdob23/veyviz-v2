# Operator console — design pass for the action surfaces

Written before the code, per the lane brief. It covers three screens and **every state each one
can be in**, because the states are the product here: this console's whole job is to be believed
when it says a customer is fine and to be specific when it says one is not.

Nothing new is invented visually. Everything below is `components/ui/*` — `Card`, `Badge`,
`Button`, `Dialog`, `Input`, `Textarea`, `Label` — plus `lucide-react` icons, which is exactly
what the existing inventory table and create dialog already use.

---

## Rule zero, inherited and not renegotiated

A screen may show **working / refused-with-reason / unknown** — never a false "fine"
(operator playbook, "The rules under all of it"). Concretely, in this console:

- an empty list is reachable only from a **successful** read;
- a failed read never renders as a finished or empty anything;
- a customer parked on a missing deployment setting shows **Waiting (needs operator attention)**
  as its own state, never an indefinite "provisioning" spinner (playbook § 13.1);
- a write whose answer could not be classified is **UNKNOWN**, never "nothing happened".

---

## 1. Health dot — the at-a-glance column in the list

One dot plus a **word**. Colour never carries the meaning on its own: the dot is decorative
(`aria-hidden`) and the word beside it is the accessible name. A colour-blind operator and a
screen-reader operator read the same six answers.

| Health      | Dot            | When                                                                 | What the operator should do       |
| ----------- | -------------- | -------------------------------------------------------------------- | --------------------------------- |
| `healthy`   | green          | `ACTIVE`, configuration confirmed and level                          | nothing                           |
| `working`   | blue, animated | `DRAFT` / a setup-underway state, and this console **can** follow it | wait, it is moving                |
| `attention` | amber          | `PENDING_APPROVAL`, parked on configuration, or configuration behind | act — approve, or fix the setting |
| `failed`    | red            | `PROVISIONING_FAILED`, or a followed operation that failed           | open the customer and read why    |
| `stopped`   | grey, hollow   | `SUSPENDED`, `FROZEN`, the deletion chain, `DELETED`                 | nothing — this is deliberate      |
| `unknown`   | grey, ringed   | a setup is underway and this console cannot read it                  | **ask** — it is unread, not fine  |

`unknown` is the one that matters and it is deliberately NOT folded into `working`. Playbook
§ 13.3: "Treat that sentence as _ask_ — it is not a healthy customer, it is an unread one." A
green or blue dot over an unread customer is precisely the false "fine" rule zero forbids.

**States of the dot itself:** it is derived, synchronous and total — every lifecycle state maps
to exactly one health, and a state this build has never heard of maps to `unknown`, never to
`healthy`. There is no loading dot: while the list is loading there is no row to put one on.

---

## 2. Actions — Approve, Suspend, Reactivate

Approve stays where it is: an inline button on the row, because it is one click with no input
(playbook § 1.3). Suspend and Reactivate are **dialogs**, because playbook § 5 requires a typed
reason and because both are visible to the customer within a minute.

### Which action is offered

Offered from the tenant's own state, and the owner is the authority — a wrong offer costs a 409
that reads as "this customer has already moved on", a missing offer costs the operator the
walkthrough. So the console is deliberately generous:

- **Approve** — `PENDING_APPROVAL`, or a followed operation that says it is waiting for approval.
- **Suspend** — `ACTIVE` (and `PROVISIONING_FAILED`, so a half-built customer can be stopped).
- **Reactivate** — `SUSPENDED`.

Never offered on the deletion chain: `DELETION_REQUESTED`, `FROZEN`, `RETENTION_HOLD`,
`PURGE_APPROVED`, `PURGING`, `DELETED`. `FROZEN` carries suspend semantics but is on the way to
deletion, and an ordinary resume must not reach it (`libs/contracts` `TENANT_LIFECYCLE_STATES`).

### Every state of the action dialog

| State                 | What it looks like                                                                        |
| --------------------- | ----------------------------------------------------------------------------------------- |
| **idle**              | reason box (required), the consequence sentence, Cancel + the action button               |
| **invalid**           | the reason is blank — the button submits, and the reason box shows the requirement in red |
| **in-flight**         | spinner in the button, its label becomes "Suspending…", every field disabled              |
| **refused (403)**     | shield icon, "This operator account is not allowed to…", no retry offered                 |
| **rejected (400)**    | "The request was refused. Nothing changed." + the owner's own sentence when it sent one   |
| **conflict (409)**    | "This customer has already moved on. Refresh the list." + the owner's sentence            |
| **hidden (404)**      | rendered as **refused** — a 404 on this area is the realm refusal, not a missing customer |
| **unknown (5xx/net)** | **the important one — see below**                                                         |
| **accepted (202)**    | dialog closes, the row starts being followed, the list is re-read                         |

### The unknown branch, which is the recorded defect this lane must not repeat

A timeout is not a failure. `services/tenancy` **persists before it replies**, so an answer this
console could not classify means the outcome is genuinely unknown. On that branch, and only that
branch:

1. the copy says the outcome is **not known** — it never says "nothing changed";
2. every typed field is **locked**;
3. the operator is told that pressing the button again sends the **same request**, and that the
   same request cannot produce a second effect;
4. the idempotency key is **kept**, not reminted.

On a 400/409 the opposite is true: the owner looked, answered, and claimed the key doing so — so
the key is reminted, because the operator is about to be told to correct something and the
corrected request would otherwise be refused as an idempotency-fingerprint conflict.

One key per **user intent**: minted when the dialog opens, not when it submits.

---

## 3. Tenant detail — "why is this customer stuck"

The single most useful operator screen. Reached from the customer's name in the list.

Layout, top to bottom:

1. **Identity** — business name, workspace address, health dot + lifecycle badge, plan, region,
   cell, configuration revisions.
2. **Why** — the answer, in one panel: the operation's own verdict, the step it is on or died on,
   **when**, what it is waiting on, and **what to do next**. This panel is the screen.
3. **Timeline** — every step with its state and its times. Below the answer, not above it: an
   operator opening a stuck customer wants the sentence, not the log.
4. **Actions** — Approve / Suspend / Reactivate, same components as the list.

### The "why" panel, state by state

| Diagnosis         | Sentence                                                          | Next action shown                                  |
| ----------------- | ----------------------------------------------------------------- | -------------------------------------------------- |
| `waitingApproval` | Waiting for your approval, since &lt;time&gt;                     | the Approve button, right there                    |
| `waitingOperator` | Waiting (needs operator attention) — waiting on &lt;detail&gt;    | fix the named thing; it resumes itself, no surgery |
| `failed`          | Setup failed at &lt;step&gt;, &lt;time&gt;, reason &lt;detail&gt; | read the reason; if it retries by itself, say so   |
| `inFlight`        | Now doing &lt;step&gt;, since &lt;time&gt;                        | wait                                               |
| `done`            | Setup finished at &lt;time&gt;                                    | none                                               |
| `unknownState`    | This screen has no name for the state the setup is in             | ask the platform team — never "it is fine"         |

Times are formatted from the operation record. A timestamp that is absent or unparseable prints
**"time not recorded"** rather than an epoch, an "Invalid Date", or nothing at all.

### Every state of the detail screen

| State           | What renders                                                                                 |
| --------------- | -------------------------------------------------------------------------------------------- |
| **loading**     | spinner + "Reading this customer…"                                                           |
| **ready**       | the four sections above                                                                      |
| **empty**       | the tenant read succeeded and it has **no setup record**: said in words, never a blank panel |
| **forbidden**   | shield icon + which permission is missing                                                    |
| **hidden**      | Next `notFound()` — a customer-realm session must not learn this console exists              |
| **unreachable** | "could not be read" + Try again. Explicitly labelled a failed read, not an empty customer    |
| **stale**       | after any accepted write, the panel says the customer has just been changed and re-reads     |
| **in-flight**   | while an action is out, the action buttons are disabled — not merely ignored on click        |

### The setup record may be unreadable on its own

The tenant reads fine and its operations do not — a real state today, because the route that
lists a customer's operations is being built by a parallel lane. The screen then shows the
identity block and says, in words, that the setup record could not be read and that the status
badge alone does not say whether the setup is moving. It does **not** fall back to a spinner and
does **not** infer progress from the lifecycle state.

---

## What is deliberately not here

- No tooltips: there is no tooltip primitive in `components/ui`, and adding one for a dot whose
  meaning is already written beside it in words would be a new dependency for nothing.
- No toast on success: the list and the panel re-read and show the new state. A toast that says
  "suspended" while the row still says `ACTIVE` is two sources of truth.
- No auto-refresh of the detail page beyond the existing progress poll. An operator reading a
  failure does not want the page moving under them.
