# Veyviz Operator Console — Design

## The principle

This console is the screen Veyviz staff use to run other people's accounts: create a customer, approve them, watch their setup finish or fail, and stop or restart their service. Its users are a handful of Veyviz employees signed into a separate staff realm — not customers, and never more than a dozen people. It is not the customer product because the customer product answers "what did my cameras see", and this console answers "is this customer's account working, and if not, what stopped it" — the two share a button library and nothing else.

---

## Navigation

The operator signs into the staff realm and gets the operator sidebar — **not** the twelve customer tabs. This is a hard prerequisite, not a nice-to-have: today an operator signing in sees Live, Alerts, Recordings, Watchlist and Analytics, clicks one, and lands on a refusal. The sidebar must branch on the operator session and render only the list below.

| #   | Tab           | Its one job                                                                                                                                    | When                                                                     |
| --- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 1   | **Customers** | The worklist: who is stuck, who is waiting for approval, and the one button that unsticks them. Includes the per-customer detail and timeline. | **v1**                                                                   |
| 2   | **Health**    | Is our own platform answering, and what version is live.                                                                                       | **v1**                                                                   |
| 3   | **Audit**     | Who at Veyviz did what to which customer, when, and why.                                                                                       | **v2** — needs one new endpoint                                          |
| 4   | **Access**    | Who on our staff can sign in to this console and what they can do.                                                                             | **v3** — needs two permission keys and a staff endpoint                  |
| 5   | **Platform**  | Plans, capability packs and legal documents — the rules customers run under.                                                                   | **v3** — read-only; the editor needs a plan store that does not exist    |
| 6   | **Fleet**     | Broken machinery across every customer: cameras, connectors, certificates.                                                                     | **Later** — needs cross-service read commands in three services          |
| 7   | **Money**     | Who is paying, who has lapsed.                                                                                                                 | **Later** — the billing service is not deployed and has never held a row |

**Onboarding / Provisioning is not a tab.** It was proposed as one and it is a second copy of the Customers list with a different sort order. Its two genuinely new ideas — grouping identical failures, and bands ordered by who is blocked — are folded into Customers as a sort and a banner. One table, not two.

**Logo and home.** The logo goes to `/platform` — the Customers worklist. It must never route an operator to the customer dashboard, because that dashboard then refuses them and the refusal reads as a broken console rather than a wrong turn. Any operator-session request for a customer route redirects to `/platform` before rendering, never renders-then-denies.

---

## Build order

| Tab           | Buildable today?                                                                                                                                  | Backend work needed first                                                                                                                                                             | Priority                                          |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| **Customers** | **Yes, nearly all of it.** The list, the detail, the timeline, approve, suspend, reactivate all have live routes today.                           | Nothing for v1. For the "how long has this been stuck" sort: fetch each attention row's operations (up to a handful of requests). Retry and delete need new routes and are not in v1. | **1** — this is the whole product for an operator |
| **Health**    | **Half.** Service health has a live endpoint. Version, error rates and queue depth do not.                                                        | One new small route that reports which release is running. Confirm what the deep health check actually returns per service before building rows.                                      | **2** — cheapest useful screen after Customers    |
| **Audit**     | **Half.** Every operator action is already recorded with who, why, and the outcome.                                                               | One new list route across all customers; two fields added to the operation record (which customer, when it started).                                                                  | **3**                                             |
| **Access**    | **A third.** Roles and permissions are real; staff names, sign-in times and grant history are not.                                                | Two new permission keys, one staff-list route, and a decision about how a second operator ever gets invited.                                                                          | **4**                                             |
| **Platform**  | **A third.** Legal documents are real. Plans are not — the plan list is deliberately empty and nothing can write to it.                           | A plan store with versioning, a read route, and a write route. Until then this is a read-only legal screen.                                                                           | **5**                                             |
| **Fleet**     | **No.** Every fact is per-customer only; nothing reads across customers. Connector heartbeat and camera last-seen are not proven to exist at all. | New cross-customer read commands in three separate services, plus a new permission key. Three services changed, four new commands.                                                    | **6**                                             |
| **Money**     | **No.** The billing service has never run and holds zero rows.                                                                                    | Deploy the billing service (it currently cannot start), seed plan prices, and merge a payment adapter that still carries seven open money defects.                                    | **7**                                             |

**Why Customers wins and the provisioning queue does not get its own slot:** the failure that cost an operator an hour was a customer stuck mid-setup while the screen looked calm. That is a Customers-tab problem — a sort order, a failure-cause banner, and a sentence per row. Building a second queue screen to say the same thing is a second set of seventeen states to keep correct.

---

## The state rules (apply to every screen)

Every screen obeys these. A tab section below lists only where it _differs_.

**0 — Wrong audience (hidden).** A customer-realm session that reaches any console URL gets a plain "page not found", never a permission refusal. A refusal confirms the console exists; a not-found does not. This is already how both live console pages behave.

**1 — Loading, first time.** _"Loading your customers…"_ Placeholder bars at the real row height so nothing jumps when data lands. Section headers and counts stay blank — never render a zero before the number is known, because a zero reads as "nothing wrong". If nothing has arrived after ten seconds, the copy becomes _"Still loading. This is taking longer than usual."_

**2 — Loading, refresh.** The screen stays fully rendered and fully clickable. Nothing dims, nothing blanks, nothing reorders under the cursor. A small _"Checking…"_ appears beside the age line and nowhere else.

**3 — Truly empty.** _"No customers yet."_ plus a sentence explaining when something would appear, plus the one action that would create the first item. Reachable only from a read that succeeded.

**4 — Filtered to empty.** Visually distinct from truly-empty: the filter controls stay on screen and stay highlighted, the message sits inside the table rather than replacing it, and it states the unfiltered total — _"No customers are waiting for you. 12 customers are running normally."_ The action is **Clear filters**, never the create button.

**5 — Partly loaded.** One section failed, the rest did not. Every section that loaded stays fully usable, including its buttons. The failed section carries its own one-line message and its own retry. Never blank a working panel because a neighbour failed.

**6 — Error we can retry.** _"Could not reach the customer list."_ / _"This is usually temporary. Try again."_ One retry button. The error code and time sit underneath in small grey text. If data was already on screen, keep it and put the error above it, labelled with its age.

**7 — Error that will not fix itself.** _"The customer service is not answering."_ / _"This is a fault in the console itself. Copy the reference below and raise it with engineering."_ **No retry button** — a retry that can never work teaches operators to click through errors. One **Copy details for engineering** button.

**8 — Signed out.** _"Your session has ended. Sign in again to continue."_ Full page, one button, returns to the same URL with filters intact.

**9 — Not permitted.** _"You are signed in, but this account cannot see the customer list."_ / _"It needs permission to view customers."_ The **permission is named in plain words** in the sentence; the machine key travels only inside the copy-for-engineering payload, never on screen. Never the words "Access Denied".

> **The 401/403 trap, and the rule that closes it.** The gateway deliberately reports "signed out" and "not permitted" identically. So before showing state 9, the console re-checks the session. Session dead → state 8. Session alive → state 9. Never tell an operator they lack a permission they hold.
>
> **And never name a permission nobody can grant.** Where no grant path exists, the sentence is _"Nobody can grant this yet — permissions are set when the console is installed. Tell engineering."_

**10 — Stale.** _"Last checked 4 minutes ago."_ Grey under two minutes, amber past it, with a **Refresh now** button appearing at that point. The age comes from the console's own last successful read; nothing server-side reports it.

**11 — Something is being done.** Every button that causes server work:

- Replaces itself in place with a disabled label — _"Approving…"_, _"Stopping…"_ — at the same width, so nothing reflows. Never a disabled button that still looks pressable.
- **Survives a page refresh.** No pending state is held in memory. On return the row re-reads from the server and shows whatever actually happened. If work is still in flight, the record itself says so and the console resumes watching it. There is no client-side memory to go stale.
- On failure: the button returns, enabled, with a red line under the row — _"Could not stop Acme Ltd. Nothing changed."_ Never a toast alone; the operator may have scrolled away.
- On a clash (someone else already did it): _"Acme Ltd has already moved on."_, the row re-reads immediately, and **no retry button appears**. A retry against a state that already moved loops forever.
- On an unclear outcome (the connection died mid-write): the control freezes rather than resetting — _"We could not tell whether this worked. Check before trying again."_ Resetting is how an operator does it twice.

**12 — Confirming something serious.** A dialog with: what will happen to real people, in one sentence; a required free-text reason, which becomes the only record of why; a destructive-coloured button labelled with the action and the customer's name, never "Confirm"; every field locked while submitting.
**Typing the customer's name to confirm is reserved for actions that cannot be undone.** Suspend is reversible in one click and does not get it. Approve does — see the Customers section.

**13 — Offline.** Deferred. The web app has no offline detection today; inventing one per screen is four implementations of something nobody built. A failed request is state 6. If offline handling is ever wanted it is one banner at the app level.

**Announcements.** The headline sentence and each row's status cell announce their changes to screen readers politely; an inline write failure announces as an alert. Nothing announces the poll tick — narrating "Checking…" every ten seconds is worse than silence.

**Colour is never the only signal.** Every status dot has a word beside it. Every "this one is late" has the word _late_ beside it, not just an amber tint. Nothing load-bearing is hover-only — hover reaches neither keyboard nor touch.

**Never a machine token as the main message.** Failure codes, step codes, internal ids and realm names appear only as small grey secondary text, or inside the copy-for-engineering payload. This defect shipped once already: an operator was shown a raw internal code as the reason a customer was stuck.

---

## Tab 1 — Customers

### Purpose

Which customers need me right now, why, and what do I press. Everything else — the full list, the plan, the history — hangs off that.

### Buildable today? **Yes, for v1.**

| Piece                                                                | Status                                                                                                                                                        |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The list, all seventeen statuses, the detail page, the step timeline | Live today                                                                                                                                                    |
| Approve, Suspend, Reactivate, Add customer                           | Live routes, all permissions already granted to the operator                                                                                                  |
| How long has this been stuck                                         | Buildable — fetch the operation record for rows in the attention buckets only, typically under five extra requests                                            |
| Grouping identical failures ("8 customers stuck on the same thing")  | Buildable client-side from what the list already returns                                                                                                      |
| **Retry a failed setup**                                             | **NEEDS NEW ENDPOINT** and a fifth permission granted to the operator. Not in v1.                                                                             |
| **Delete a customer**                                                | **NEEDS NEW ENDPOINT AND A NEW BACKGROUND PROCESS.** The whole deletion sequence is declared and nothing drives any part of it. Months of work, not a button. |
| **Resend an invitation**                                             | **NOT BUILDABLE.** The invitation is one step inside setup and the system explicitly refuses to send it twice.                                                |
| **Lapsed / overdue**                                                 | **NOT BUILDABLE.** No billing data exists. Do not add a bucket that is always empty — it reads as "nobody is behind on payment", which we cannot claim.       |
| **Plan name and price**                                              | The plan list is empty by design. We can show the plan **code**, never a name or price.                                                                       |
| **Who we invited (admin email)**                                     | **NOT BUILDABLE, deliberately** — the email never leaves the service that holds it.                                                                           |
| **First camera / first alert milestones**                            | **NOT BUILDABLE.** Camera and alert data are inside a customer's own walls; an operator session has no way in.                                                |

### Screens

| #   | View                                             | Route                    |
| --- | ------------------------------------------------ | ------------------------ |
| 1   | Customers worklist (default: only what needs me) | `/platform`              |
| 2   | Same page, all customers                         | `/platform?show=all`     |
| 3   | One customer                                     | `/platform/tenants/[id]` |
| 4   | Add customer (dialog)                            | —                        |
| 5   | Suspend / Reactivate confirm (dialog)            | —                        |

No new routes. A separate page per operation was considered and rejected: an operation is only ever read in the context of one customer.

### Screen 1 — the worklist

**Layout, in the order the eye hits it.**

1. **One sentence, largest thing on the page.** _"3 customers need you."_ Or _"Nothing needs you right now."_
2. **If two or more customers are stuck for the same reason, a banner under it.** _"The mail service is not set up, so no invitation can be sent — 8 customers stuck here. Nothing will move these on their own."_ This is the sentence that would have shortened the hour of clicking Refresh. It always describes the whole board, even when a filter is on, and says so.
3. **Bucket chips**, urgency order: `Waiting for you` · `Broken` · `Stuck` · `Setting up` · `Stopped` · `Running`. Clicking one filters.
4. **The table.** Default shows only the first three buckets, longest-waiting first.
5. **Search box and Add customer**, right-aligned on the table heading. Search is last — it is for the operator who already knows the name, which is the rarer job.

Not on this screen: no charts, no revenue, no map. It is a to-do list and an empty one is the success state.

**Data.** Customer rows come from the live customers list. Which bucket a row belongs to is worked out in the browser from its status. How long it has been waiting comes from fetching that row's operation record — only for rows in the three attention buckets, never for "Running". Filtering, sorting and paging all happen in the browser; the list route takes no parameters and returns everything. That is fine at tens or low hundreds of customers and the screen must be rebuilt before it is thousands. Say so in the code.

**The list refreshes itself every ten seconds while any customer is mid-move**, and stops when every row has settled. Without this the operator watches a static screen and refreshes by hand — which is exactly the failure this console exists to end.

**Every one of the seventeen statuses gets a bucket and a sentence.** No exceptions, no fallback. The six deletion statuses are included even though nothing drives them yet — they get _"Being deleted"_ / _"Deleted"_, and the "we do not recognise this" sentence is reserved for a status the system genuinely does not define.

| Status                                                                  | Bucket              | Sentence                                                                    |
| ----------------------------------------------------------------------- | ------------------- | --------------------------------------------------------------------------- |
| Draft                                                                   | Setting up          | Created, setup has not started                                              |
| Validating                                                              | Setting up          | Checking their details                                                      |
| Pending approval                                                        | **Waiting for you** | Waiting for you to approve                                                  |
| Provisioning                                                            | Setting up          | Setting up                                                                  |
| Verifying (moving)                                                      | Setting up          | Checking everything works                                                   |
| Verifying (parked)                                                      | **Stuck**           | Stuck while checking their setup — it has not failed, it has stopped moving |
| Active                                                                  | Running             | Running normally                                                            |
| Provisioning failed                                                     | **Broken**          | Setup failed                                                                |
| Suspending (moving)                                                     | Setting up          | Stopping them                                                               |
| Suspending (parked)                                                     | **Stuck**           | Stopping has not finished — it has not failed, it has stopped moving        |
| Suspended                                                               | Stopped             | Stopped — nobody there can sign in                                          |
| Reactivating (moving)                                                   | Setting up          | Turning them back on                                                        |
| Reactivating (parked)                                                   | **Stuck**           | Turning back on has not finished — it has stopped moving                    |
| Migrating                                                               | Setting up          | Being moved                                                                 |
| Deletion requested / Frozen / Retention hold / Purge approved / Purging | Stopped             | Being deleted (nothing drives this yet)                                     |
| Deleted                                                                 | Stopped             | Deleted                                                                     |

**"Parked" versus "moving" is a rule, not a guess.** Three of the setup steps deliberately have no failure state — a customer that cannot finish them does not fail, it simply stops. A row is **parked** when its current step is one of those three _and_ nothing is scheduled to retry it _and_ it has sat there past the slow threshold. Anything with a retry scheduled is moving. Because parked rows must be detected, all three of those statuses sit in attention buckets, so their operation records are always fetched.

**Columns.**

| Column               | Shows                                                                                                                                                 |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Customer**         | Business name, short code in small grey beneath. Never the short code alone.                                                                          |
| **What's happening** | The sentence from the table above, plus the current step and cause where known. Never a code.                                                         |
| **Since**            | _"2 days"_, _"14 minutes"_. Amber past the slow threshold with the word **late** beside it. Shows a dash when not yet read — never a fabricated zero. |
| **Where**            | Region and hosting cell, when set.                                                                                                                    |
| **Action**           | Exactly one button, or a sentence.                                                                                                                    |

Cut deliberately: the status dot (it says the same thing as the sentence, then needs a tooltip to disclaim itself), the plan code (an unresolvable token that carries no operator signal — it lives on the detail page), revenue, camera count, last login, contact email. None of them exist for an operator to read.

**Actions.**

| Action                           | When                                              | Permission                                                                 | What happens                                |
| -------------------------------- | ------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------- |
| **Approve**                      | Waiting for approval, and nobody has approved yet | View + approve customers                                                   | Confirms first, then sends                  |
| **Suspend**                      | Running                                           | Suspend/restore customers                                                  | Confirms first, then runs in the background |
| **Turn back on**                 | Stopped                                           | Suspend/restore customers (the same permission — there is no separate one) | Confirms first, then runs in the background |
| **Add customer**                 | Always, in the header                             | Create customers                                                           | Opens a dialog                              |
| **Copy details for engineering** | Any broken or stuck row                           | View customers                                                             | Copies customer, step, cause, references    |
| **Open**                         | Always                                            | View customers                                                             | Navigation                                  |

**Approve is the one action that gets a confirmation, and this is the single most important correction in this document.**

Approving sends the customer's sign-in invitation, and **that invitation can only ever be sent once** — the system refuses to resend it. Suspending afterwards does not un-send an email. The operator cannot even see the address it went to. So: one confirmation, no typing.

> _"Approve Acme Ltd? This sends their sign-in invitation. It can only be sent once — there is no resend."_

**Suspending does not get a typed-name confirmation.** It is reversible in one click by our own copy, and it happens routinely; making someone type an exact business name forty times a day — in an app that also ships in Arabic — trains them to paste without reading. It gets the required reason field, the destructive-coloured button, and the consequence sentence. That is proportional.

**Approve has a second trap that must be closed.** The approve response very likely still says "waiting for approval" — approving does not itself move the customer, it unblocks the machinery that moves it. So writing the response straight into the row re-renders the Approve button on a customer just approved, which is the exact defect that shipped once. **The button appears only when the customer is waiting for approval AND nobody has approved yet.** The "who approved" field on the record is the durable flag. Until the status actually moves, the row reads _"Approved — setting them up."_

**A broken customer gets no button and an honest sentence:** _"Setup failed. There is nothing you can press here yet."_ — plus the copy-for-engineering button, which is the entire buildable value of this tab for a broken row and must be on the row itself, not one page away.

**A stuck (parked) customer never shows a spinner.** _"Stopping has not finished. It has not failed, it has stopped moving."_ plus **Open**. A forever spinner is the lie this console exists to end. There is deliberately no "could not stop" branch for suspend and reactivate — those steps cannot fail, only stall, so the failure copy would never render.

### Screen 3 — one customer

1. **The verdict**, one large sentence: _"Setup failed while sending the invitation email."_ Never a code, never a status in capitals.
2. **The one action**, beside it. If there is none: _"There is nothing you can do from here."_ — a blank space is worse.
3. **What has happened** — the steps in order, each with a plain name, its state, and its time.
4. **Details** — name, short code, region, cell, plan code, isolation, who created it, who approved it.
5. **Technical detail**, collapsed — internal id, operation id, step codes, failure code, trace reference. This is what gets pasted to engineering.

**Which run the timeline shows:** the newest one that has not finished, falling back to the newest finished one. This must be deliberate — a bug already shipped where a suspended customer's months-old _successful setup_ was displayed and the screen announced "this customer is set up" over a genuinely stuck one.

**The steps, with the words to show.** Setup has nine: checked the details · waiting for an operator to approve · chose where to host them · created their sign-in · set up who can do what · emailed the invitation · published their settings · checked everything works · switched them on. Stopping has two: turned off access · confirmed they are stopped. Turning back on has two: turned access back on · confirmed they are running.

"First camera" and "first alert" **do not exist and must not appear as greyed future steps** — a greyed step implies something is coming, and nothing is.

**Every value the system writes onto a step needs a sentence, not just the failure ones.** The already-shipped defect was a _success_ code printed under every step. Twelve success values and fourteen failure values need words; a test must fail when the system can write a value the console has no words for. Where no sentence exists, the step shows its name and _"(no further detail)"_ — never the raw code as the main line.

### Deviations from the house rules

- The list self-refreshes; most screens do not.
- State 5 (partly loaded) is common here rather than rare: the list reads fine and a single row's progress fails. That row's cell says _"Could not read this customer's progress"_ with its own retry; every other column and every button still works.
- The **Add customer** button hides when the session lacks permission to create — **only if the session actually carries the operator's permissions.** If it does not, the button stays visible and the refusal is handled on submit, naming the permission in words. Do not specify a behaviour whose input has not been shown to exist.

---

## Tab 2 — Health

### Purpose

Is our own platform answering right now, and what version is running. It exists so an operator's first question — "did something change?" — has an answer that is not "go and ask the deploy log".

### Buildable today? **Half.**

| Piece                               | Status                                                                                                                                                                |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Which of our services are answering | **Live** — one endpoint already aggregates every service's own check                                                                                                  |
| What version is live, deployed when | **NEEDS NEW ENDPOINT.** No service reports its build today.                                                                                                           |
| Error rates                         | **NOT BUILDABLE. Do not fake it.** The monitoring system is a cluster add-on wired into nothing the app can read.                                                     |
| Queue depth / failed setups         | **Cut.** The Customers tab already answers this, from the same records. Two independent readings of "is this customer stuck" is how the wrong-operation bug happened. |

**Verify before building:** whether the health endpoint reports _which dependency failed and why_, per service, or only up/down. If it is only up/down, this tab is a row of red dots and the operator is guessing again — and that is a small change in existing code, not a new subsystem.

**A permanent sentence under the verdict, because it is the honest limit of this screen:** _"This checks whether our services can reach each other. It does not check whether they can reach outside services like email or payments."_ Every failure that has actually stranded a customer here was outside that mesh — a mail login, a stale secret, a blocked port — and in all of them these rows read green.

### Screen — `/platform/health`

One page, three stacked panels. No per-service detail page: the health check already returns everything a service has to say.

1. **The verdict**, one sentence, full width. _"Everything is answering."_ / _"2 services are in trouble."_ / _"We could not reach the platform to ask."_ Under it: how long ago we checked, and **Check now**.
2. **What is running** — a quiet strip: which build is live and when it landed. Every field independently reads _"Not recorded"_ when unset; nothing is ever guessed.
3. **Services** — one row each, worst first. A healthy platform is a screen of calm rows the operator scrolls past in half a second.

**Data.** The verdict and the service rows come from the existing platform-wide health check, reached through a **NEEDS NEW BFF ROUTE** — the console has no health route today, and it must go through the same staff-only fence as every other console route, because this response names our internal services. The version strip is a **NEEDS NEW ENDPOINT** returning build, deploy time and release number, every field allowed to be empty.

**Read the version at request time, not at start-up.** Baking a release number into the running service means either restarting the front door on every deploy, or showing yesterday's number with total confidence — which is the exact hazard this strip exists to prevent.

**Service rows.** Status word (Healthy / Degraded / Not answering / Unknown) with the word always present. Service name in human words; **a service the console has no name for shows _"A service we do not have a name for yet"_ with its identifier in small grey**, never the identifier as the label. One sentence for what is wrong — _"Cannot reach the customer records service."_ — which is the field this whole tab exists for. Expanding a row shows the per-dependency detail.

**Two hard limits on the expanded detail.** It is the most likely place in this product for a connection address or a credential to leak into view — a mail server once echoed a submitted credential back inside a refusal. So: the service returns only its own vetted safe strings, the console drops anything not on a known list, and **Copy details** copies the rendered sentences, never the raw reply.

**"Unhealthy for 12 minutes" is cut.** Nothing records when a service actually broke; the console can only time from when it first noticed, which resets on every page reload. A service down three days would read _"0 minutes"_ to an operator who just refreshed. A blank cell is better than a number that claims recency it does not have.

**A service the check could not reach reads Unknown, never healthy, and is never omitted.**

### Deviations

- Polls every 60 seconds, not 10 — this check reaches every service's own datastore, and four open tabs must not mean a full sweep every fifteen seconds. Backs off to five minutes after repeated failures, stops entirely when the tab is hidden, and **Check now** always runs immediately.
- The verdict turns **amber, not red**, when we could not reach the platform. We do not know it is broken; we know we could not ask. Those are different sentences.
- Past ten minutes without a successful check the verdict greys out entirely: _"We have not been able to check for 11 minutes. Nothing below is current."_ A stale green verdict is the worst thing this screen can show.
- If the reply arrives in a shape the console does not understand: individual unreadable services render as Unknown; only an entirely unreadable reply reaches state 7. **The app also needs a page-level error boundary** — it has none anywhere today, so an unexpected reply currently white-screens the route.
- The permission check happens in the console's own layer. The health endpoint is also what the infrastructure's own probes call and cannot be permission-gated, so this screen must never be built expecting a refusal to arrive from upstream.
- Permanent muted line at the foot: _"We do not measure how often things fail as a percentage. Every failure listed is a real one."_

---

## Tab 3 — Audit (v2)

### Purpose

Who at Veyviz did what to which customer, when, and why — the record you hand to a lawyer or an insurer when a customer says "nobody told me you were switching us off".

### Buildable today? **Half, and one honesty problem needs the owner.**

Every operator write is already recorded, durably, with who did it, why, each step's timing, the outcome and a trace reference. Three things are missing:

- **A list across all customers.** Today you can read one record by its reference, or one customer's records. **NEEDS NEW ENDPOINT.**
- **Two fields on the record**: which customer it is about, and when it started. Without the first, a permalinked entry cannot name the customer. Without the second, the most-scanned column is blank for exactly the rows an operator is chasing. Both are **contract changes**, not UI work.
- **Operator names.** The record holds an account reference, not a name, and there is no route that turns one into the other. **v1 ships the account reference as the primary text** and drops the "filter by staff member" control, because a picker needs a list of operators no route can produce. A headline reading "Rahul suspended Sparemate" is not buildable yet; say so rather than shipping the column half-empty.

**Two corrections that change the screen:**

- **"Approve" is not a record of its own.** It is one step inside the setup run — approving writes who approved and unblocks the machinery. So there is no approval row to list, and no "approve" filter option. Approval shows as a step inside the customer's setup record, sourced from the who-approved field.
- **This log is faithful but not tamper-evident.** It lives in an ordinary database with no cryptographic chain. A separate, chained, tamper-evident store exists — but nothing proves an operator action writes into it. So the console may honestly say _"This is what our system recorded at the time. Nothing here can be changed from this screen."_ It may **not** say "never edited or deleted", which is the sentence a lawyer would quote. See the open questions.

### Screens

| Route                  | Screen                                               |
| ---------------------- | ---------------------------------------------------- |
| `/platform/audit`      | The log — filter, table, export                      |
| `/platform/audit/[id]` | One record in full, the link you paste into an email |

**The detail screen is the existing customer timeline panel with a headline and the reason block on top.** Not a second implementation — that panel already handles all five read outcomes and already turns codes into sentences.

**Gate the whole tab on the permission to view customers**, which every operator already holds and which already protects the single-record route. The dedicated audit permission exists but is deliberately not granted, so gating on it ships a tab nobody can open — and gating the list on one permission while the permalink uses another means the link works when the list refuses.

**Layout.** One sentence of truth at the top: _"214 recorded actions, 1 May – 17 Aug."_ Under it, small: when it loaded, and the honest claim above. Then filters: date range, customer, **outcome (done / running / failed)**, and **failure cause**. Then the table. Then **Load older** — no page numbers, because page 3 means something different once a new record lands.

**The outcome and cause filters are the point of this tab.** The one query that finds a systemic problem is _"every failed action this week, grouped by cause"_ — three customers all stopped for the same reason is the sentence that names the blocked port. Above the table, when filtered: _"12 of these failed. 9 for the same reason: the mail service is not set up."_

**Columns.** When · Who (account reference) · Customer · What they did · Result · Why. An absent reason renders as _"No reason given"_ in grey — **an absent reason is itself evidence and must never be blank space.** The result maps to Done / Still running / Failed with a plain sentence; anything the console has no words for reads _"Recorded — see the full record"_ with the raw value in the technical block only.

**Export.** A file of the filtered rows, capped at 90 days so it always completes in one request — so the "too large" message is unreachable and is cut. The file opens with who exported it, when, and the exact filter used; an export with no provenance is worthless as evidence. **And one record is written for every export**, because an audit tab whose own most sensitive action is unaudited is a contradiction — this is also the cheapest first writer into the tamper-evident store.

### Deviations

- **No auto-refresh, ever.** This is a historical record; moving rows under someone who is reading them is worse than being four minutes old.
- The row is the link. The customer name is plain text with a separate small **Open customer** control — a link nested inside a clickable row gives ambiguous keyboard order and sends misclicks to the wrong screen.
- A record that has finished is never stale and never polls. Only a still-running one polls, showing its age.
- The 403 sentence names the permission in words and adds the fact that **nobody can currently grant it** — there is no role-management screen anywhere, so "ask whoever set up your account" sends the operator on a hunt.

---

## Tab 4 — Access (v3)

### Purpose

Who on our staff can sign in to this console, and what can each of them do.

### Buildable today? **A third — and it should not be built before the tabs above it.**

This tab shortens the failure that actually cost an hour by zero seconds. It needs two new permission keys, a new staff endpoint and a contract change, to render one row about one person. Sequence it after the screens that make a stuck customer readable.

**What is real:** roles, permissions and the bindings between them, all populated — the one existing operator genuinely holds four permissions.

**What is not, and is cut from v1 as a result:**

- **Staff names, email addresses, last sign-in, who granted what and when.** None of these exist in the stores this reads. Each needs a lookup into the sign-in system that nothing performs for staff today. **v1 is two columns: Person and What they can do.** Two columns over a one-row table is honest; six columns of which three are permanently dashes is a mock.
- **"What this person did recently."** The action record holds who did it but not which customer and not when — the two things the sentence needs. Cut until those fields land with Audit.
- **Where they are signed in.** The existing sign-in history is the customer-side one and is not proven to work for staff. A panel whose author expects it to render "unavailable" does not ship.
- **Removing a permission.** There is no route to grant one back, so "you can grant it back at any time" is false. And because exactly one operator exists holding every key, _every_ removal is the last-holder case — removing view access locks the console with no way back. The control is **absent**, not disabled with an explanation. When it is built, the server refuses to remove the last holder of any permission; that is a refusal, not a typed confirmation.
- **Inviting an operator.** The only invitation mechanism that exists refuses to send twice, and any invitation expires in 24 hours. So the button cannot ship until the resend question is answered — and the states must include _"Invited three weeks ago, the link has expired"_, which is the state this console will hit first.

### Screens

| Route                   | Screen                                        |
| ----------------------- | --------------------------------------------- |
| `/platform/access`      | Staff — who can sign in, and what each can do |
| `/platform/access/[id]` | One person's permissions                      |

**Support access — entering a customer's account — is not a screen and not a route in this design.** It has three reserved permission words and one text field behind it: no grant record, no expiry, no consent capture, no way for a customer to see it happened, and nothing yet to protect since the console shows no customer data at all. Building a route, thirteen states and fifty-five phrases in two languages for a feature with no backing code is a roadmap painted as a product. The specification is worth keeping as a document. Two rules from it are worth writing down now so the eventual build inherits them: **you can never approve your own request**, and **the console may never claim the customer consented** — because nothing asks them.

**Every permission needs plain words, and the set must be exact.** There are fourteen; a phrase table covering ten breaks the rule that a machine key never reaches the screen. A test must fail when the two sets differ.

### Deviations

- No filter, and therefore no filtered-empty state, until there are more than eight staff. A filter bar over a one-row table is furniture.
- The permissions panel's truly-empty state is dangerous and gets a full explanation, not a dash: _"This person can sign in but cannot do anything yet. They will see an empty console until someone grants them a permission."_
- The one footer line replaces a whole column: _"Permissions were set when this console was installed. Nobody has changed them since."_
- **When the staff endpoint is built, its test must name the customer-view permission as an insufficient key.** The cheap shortcut — gating staff data on the permission every operator already holds — would let anyone with customer read access enumerate every colleague's permissions.

---

## Tab 5 — Platform (v3, read-only)

### Purpose

The rules every customer runs under: which plans exist, what each unlocks, and which legal documents are in force.

### Buildable today? **A third, and the editor is not it.**

**What is real:** the legal documents and the record of who has accepted them. And "who does this affect" arithmetic — counting customers per plan, per region, per cell — is a sum over a list the console already fetches.

**What does not exist:** any plan at all (the plan list is deliberately empty), any way to write a plan, plan versioning, a permission to publish legal documents, a registry of hosting cells, and any readable feature switch — switches live in deployment settings and take effect at deploy time.

**So: no plan editor. Not a disabled one, not a preview one.** A form that posts nowhere, over a catalogue with no storage and no versioning, is the exact defect class this repository keeps shipping. When plans exist, the editor's blast-radius preview must come from the system that actually resolves what a customer has — not from a browser-side name match, because a customer can carry an override the match cannot see, and a wrong number under a red confirmation is worse than no preview.

**One thing the read-only version must show that nobody thought of:** every customer today carries a plan code that matches no plan. The screen needs an **"On a plan that does not exist"** row with its count and its customers — otherwise a plan page reads "0 customers" beside customers who are on it.

### Screens

| Route             | Screen                          | v1 content                                                |
| ----------------- | ------------------------------- | --------------------------------------------------------- |
| `/platform/legal` | Legal documents and acceptances | Real                                                      |
| `/platform/cells` | Where customers live            | Real, entirely derived from the customer list             |
| `/platform/plans` | Plans                           | Ships as "no plans exist yet" until a plan store is built |

The feature-switches route is deleted from this design. Keeping it listed guarantees somebody scaffolds a page for it. The backend question — one route that reports which switches are set and whether any can change — is worth answering first; a read-only list of switches is worth having, a screen of toggles that write nowhere is not.

**Legal screen.** Three document cards with version and effective date. Below, who has accepted. **The "412 of 480 customers have accepted" fraction is cut** — there is no source anywhere for a total number of customer users, and the denominator would be invented. Show the acceptance count and how many distinct customers they cover.

**The acceptance table lists customer end-user identities, which is customer personal data on a staff screen.** So: the person's identifier is masked by default with a per-row reveal, and every reveal is recorded into the tamper-evident store. Without both, the column is cut.

**A standing, non-dismissible note:** _"Staff signing in to this console are not asked to accept these. They are customer terms."_ An operator who does not know this will file a bug — one already did.

**Do not build any control that puts the customer documents onto the staff realm.** The acceptance record's whole value is that every row is true, and a row saying a staff member accepted customer terms is a statement about a party that never agreed.

**Cells screen.** Regions become a column, not a row of cards — a count no button acts on is decoration, and this tab's own rule forbids it. **No health dot, no capacity bar, no deploy revision** — nothing produces any of the three, and a green dot with nothing behind it is a false "fine". The row that matters is **"Not placed anywhere yet"**: those are the customers being set up or stuck, and each one **links to that customer and carries the sentence for the step it is parked on**. That link is this tab's only contribution to the failure that actually happened; without it the tab contributes nothing.

Moving a customer between cells has no route. Say so in one line rather than leaving a gap: _"Moving a customer between cells is not something this console can do yet."_

### Deviations

- The plan and legal read permissions must be settled against the actual code before any refusal copy is written — the permission this screen would name was a guess, and printing a wrong permission sends the operator to ask for a grant that fixes nothing.
- A successful read that returns **zero legal documents** is its own state, not an "error we don't render": _"The legal service answered but has no documents in force. Customers cannot be asked to accept anything right now."_

---

## Tab 6 — Fleet (later)

### Purpose

Across every customer we host, what machinery is broken right now — silent cameras, dead connectors, certificates about to expire.

### Buildable today? **No, and the cost is three services, not two endpoints.**

Every fact here is real **one customer at a time**. Nothing reads across customers, and the ownership rules forbid one service reaching into another's data. So the honest cost is: new cross-customer read commands owned by the camera service, the device-certificate service and the service-identity registry, each returning an already-summarised answer; one service composing them; two new console routes; one new permission; and the governed list of cross-service commands regenerated. That is a different conversation about whether this tab is worth it, and it should be had with those numbers.

**Two of the four counters may have no data at all and must be proven before anything is drawn:**

- **Connectors offline** needs a last-contact time on a connector. Nothing evidences one exists. The detail panel additionally wants "how many cameras it carries" — that relationship is also unevidenced.
- **Cameras silent** needs a last-frame time. The camera status field, measured live on a real customer, reads _"unknown"_ for every camera. A status column existing is not the same as it distinguishing reporting from silent. If it cannot, the honest counter is _"Cameras whose state we cannot read"_.
- **Failed enrolments** has no evidenced durable record at all. Design the tab with **three** counters and one appendix paragraph, not four with a caveat — a caveat in a table does not survive contact with an implementer reading the layout.

**Build the cheapest half first, and it is not on the original list.** A "Our platform" panel reading the existing platform-wide health check is the only genuine cross-customer machinery signal that needs no new endpoint, no new permission and no cross-customer read. That is the Health tab, above. If it lands, most of Fleet can wait.

**Whenever Fleet is built, three rules hold.** One request returns both the counts and the rows, so a tile cannot say 7 while six rows appear. One bounded response, filtered in the browser, with a "capped — narrow the filter" state — not cursor paging, because cursor paging makes the row count, the export and offline filtering all impossible simultaneously. And the export of a cross-customer device inventory — a map of every customer's physical premises — either drops the customer-supplied equipment names from the cross-customer view, or writes one record per export naming the operator, the filter and the row count. Not unaudited.

**No video, no thumbnail, no preview button, ever.** A silent-camera row tells you it is silent; it does not let you look.

---

## Tab 7 — Money (later)

### Purpose

Who is paying us, who has stopped, and who is about to be cut off.

### Buildable today? **No. Do not ship a tab.**

The billing service exists as code and has never run — it is switched off, holds zero rows, and three independent faults currently stop it starting. Invoices, GST records, refunds, credit notes, dunning stages, comped accounts and next-charge dates have **no model, no route and no permission key anywhere**. The payment adapter is unmerged and carries seven open money defects, including a double charge recorded as one.

Everything that would remain — plan code, service state, and the suspend button — is already on the Customers tab. A second table of the same three fields plus two permanently empty columns and roughly a hundred and twenty phrases in two languages is not a tab, it is a banner.

**So the whole of Money v1 is one line on the Customers tab**, always visible and not dismissible:

> _"Payment collection is not switched on. Nobody is being charged, and no payment or invoice records exist."_

It is a fixed sentence, not a live reading — nothing in the console can read whether billing is on, and the "unknown" branch that would be built on top of that missing read is the only branch that could ever run.

Create the Money tab the day the billing service returns its first row. Not before. An empty invoices table reads as _"this customer owes nothing"_, and we are not entitled to make that claim.

---

## Copy

Every string below is a translation key. **Each one needs an Arabic translation in the same commit** — the language gate fails on any English phrase without its Arabic twin, and that is real work, not a footnote.

**Extend the console's existing phrase set rather than opening a parallel one.** The mapping from machine codes to sentences already exists and already covers the known codes; a second copy of it means one goes stale, in two languages.

### Shared — every screen

| Key                          | English                                                                                          |
| ---------------------------- | ------------------------------------------------------------------------------------------------ |
| `loading.first`              | Loading…                                                                                         |
| `loading.slow`               | Still loading. This is taking longer than usual.                                                 |
| `loading.refresh`            | Checking…                                                                                        |
| `stale.age`                  | Last checked {age} ago                                                                           |
| `stale.refresh`              | Refresh now                                                                                      |
| `error.retryable.title`      | Could not reach {thing}                                                                          |
| `error.retryable.body`       | This is usually temporary. Try again.                                                            |
| `error.retry`                | Try again                                                                                        |
| `error.permanent.title`      | {thing} is not answering                                                                         |
| `error.permanent.body`       | This is a fault in the console itself. Copy the reference below and raise it with engineering.   |
| `error.copyDetails`          | Copy details for engineering                                                                     |
| `error.reference`            | Reference: {code}                                                                                |
| `signedOut.title`            | Your session has ended                                                                           |
| `signedOut.body`             | Sign in again to continue.                                                                       |
| `signedOut.action`           | Sign in                                                                                          |
| `forbidden.title`            | You cannot see {thing}                                                                           |
| `forbidden.body`             | You are signed in, but this account is not permitted to {capability}.                            |
| `forbidden.noGrantPath`      | Nobody can grant this yet — permissions are set when the console is installed. Tell engineering. |
| `write.conflict`             | {name} has already moved on.                                                                     |
| `write.unknownOutcome.title` | We could not tell whether this worked                                                            |
| `write.unknownOutcome.body`  | Check the customer's status before trying again.                                                 |
| `filter.clear`               | Clear filters                                                                                    |
| `cancel`                     | Cancel                                                                                           |
| `copied`                     | Copied                                                                                           |

### Customers

| Key                             | English                                                                                                                                                            |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `headline.needsYou`             | {count, plural, one {# customer needs you} other {# customers need you}}                                                                                           |
| `headline.clear`                | Nothing needs you right now                                                                                                                                        |
| `cause.banner`                  | {cause} — {count, plural, one {# customer is} other {# customers are}} stuck here                                                                                  |
| `cause.willNotMove`             | Nothing will move these on their own.                                                                                                                              |
| `cause.includesHidden`          | This covers every customer, including ones your filters hide.                                                                                                      |
| `bucket.waiting`                | Waiting for you                                                                                                                                                    |
| `bucket.broken`                 | Broken                                                                                                                                                             |
| `bucket.stuck`                  | Stuck                                                                                                                                                              |
| `bucket.settingUp`              | Setting up                                                                                                                                                         |
| `bucket.stopped`                | Stopped                                                                                                                                                            |
| `bucket.running`                | Running                                                                                                                                                            |
| `showAll`                       | Show all customers                                                                                                                                                 |
| `showNeedsMe`                   | Show only what needs me                                                                                                                                            |
| `search.label`                  | Find a customer                                                                                                                                                    |
| `search.placeholder`            | Name or short code                                                                                                                                                 |
| `column.customer`               | Customer                                                                                                                                                           |
| `column.happening`              | What's happening                                                                                                                                                   |
| `column.since`                  | Since                                                                                                                                                              |
| `column.where`                  | Hosted in                                                                                                                                                          |
| `column.action`                 | Action                                                                                                                                                             |
| `since.unknown`                 | —                                                                                                                                                                  |
| `since.late`                    | late                                                                                                                                                               |
| `state.draft`                   | Created, setup has not started                                                                                                                                     |
| `state.validating`              | Checking their details                                                                                                                                             |
| `state.pendingApproval`         | Waiting for you to approve                                                                                                                                         |
| `state.provisioning`            | Setting up                                                                                                                                                         |
| `state.verifying`               | Checking everything works                                                                                                                                          |
| `state.verifyingParked`         | Stuck while checking their setup — it has not failed, it has stopped moving                                                                                        |
| `state.active`                  | Running normally                                                                                                                                                   |
| `state.provisioningFailed`      | Setup failed                                                                                                                                                       |
| `state.suspending`              | Stopping them                                                                                                                                                      |
| `state.suspendingParked`        | Stopping has not finished — it has not failed, it has stopped moving                                                                                               |
| `state.suspended`               | Stopped — nobody there can sign in                                                                                                                                 |
| `state.reactivating`            | Turning them back on                                                                                                                                               |
| `state.reactivatingParked`      | Turning back on has not finished — it has stopped moving                                                                                                           |
| `state.migrating`               | Being moved                                                                                                                                                        |
| `state.deleting`                | Being deleted                                                                                                                                                      |
| `state.deleted`                 | Deleted                                                                                                                                                            |
| `state.deletingNote`            | Nothing drives this yet                                                                                                                                            |
| `state.unrecognised`            | We do not recognise this status                                                                                                                                    |
| `step.validateIntent`           | Checked the details                                                                                                                                                |
| `step.awaitApproval`            | Waiting for an operator to approve                                                                                                                                 |
| `step.reservePlacement`         | Chose where to host them                                                                                                                                           |
| `step.provisionIdentity`        | Created their sign-in                                                                                                                                              |
| `step.bootstrapRoles`           | Set up who can do what                                                                                                                                             |
| `step.dispatchInvitation`       | Emailed the invitation                                                                                                                                             |
| `step.projectCatalog`           | Published their settings                                                                                                                                           |
| `step.verify`                   | Checked everything works                                                                                                                                           |
| `step.activate`                 | Switched them on                                                                                                                                                   |
| `step.suspendAccess`            | Turned off access                                                                                                                                                  |
| `step.confirmSuspension`        | Confirmed they are stopped                                                                                                                                         |
| `step.restoreAccess`            | Turned access back on                                                                                                                                              |
| `step.confirmActivation`        | Confirmed they are running                                                                                                                                         |
| `step.noDetail`                 | (no further detail)                                                                                                                                                |
| `cause.slugNotUsable`           | Their short code has characters we cannot use in a web address                                                                                                     |
| `cause.nameMissing`             | No customer name was given                                                                                                                                         |
| `cause.planNotRecognised`       | The plan code is not in a form we accept                                                                                                                           |
| `cause.awaitingApproval`        | Waiting for an operator to approve                                                                                                                                 |
| `cause.entitlementUnreadable`   | We could not read what this customer is allowed to use                                                                                                             |
| `cause.mailNotSetUp`            | The mail service has not been set up, so no invitation can be sent                                                                                                 |
| `cause.settingsIncoherent`      | Their settings did not add up, so we did not publish them                                                                                                          |
| `cause.settingsContended`       | Something else was changing their settings at the same time                                                                                                        |
| `cause.componentRefused`        | One part of the system refused their settings                                                                                                                      |
| `cause.notAllConfirmed`         | Not every part of the system confirmed their settings                                                                                                              |
| `cause.couldNotCheck`           | We could not check whether their setup worked                                                                                                                      |
| `cause.invitationUnconfirmed`   | We could not confirm the invitation was sent                                                                                                                       |
| `cause.invitationNotAccepted`   | The invitation was never accepted                                                                                                                                  |
| `cause.unmapped`                | We cannot explain this one yet                                                                                                                                     |
| `cause.unmappedBody`            | Copy the details and send them to engineering.                                                                                                                     |
| `action.approve`                | Approve                                                                                                                                                            |
| `action.approving`              | Approving…                                                                                                                                                         |
| `action.approvedWaiting`        | Approved — setting them up                                                                                                                                         |
| `action.approveConfirmTitle`    | Approve {name}?                                                                                                                                                    |
| `action.approveConfirmBody`     | This sends their sign-in invitation. It can only be sent once — there is no resend.                                                                                |
| `action.approveFailed`          | Could not approve {name}. Nothing changed — try again.                                                                                                             |
| `action.suspend`                | Stop                                                                                                                                                               |
| `action.suspending`             | Stopping…                                                                                                                                                          |
| `action.suspendConfirmTitle`    | Stop {name}?                                                                                                                                                       |
| `action.suspendConfirmBody`     | Everyone at {name} will be signed out and will not be able to sign in. Their cameras keep recording; nobody there can watch them. You can turn them back on later. |
| `action.suspendConfirmButton`   | Stop {name}                                                                                                                                                        |
| `action.suspendSuccess`         | {name} is stopped. They can no longer sign in.                                                                                                                     |
| `action.reactivate`             | Turn back on                                                                                                                                                       |
| `action.reactivating`           | Turning back on…                                                                                                                                                   |
| `action.reactivateConfirmTitle` | Turn {name} back on?                                                                                                                                               |
| `action.reactivateConfirmBody`  | Everyone at {name} will be able to sign in again.                                                                                                                  |
| `action.reactivateSuccess`      | {name} is running again                                                                                                                                            |
| `action.reason.label`           | Why?                                                                                                                                                               |
| `action.reason.placeholder`     | This is recorded and is the only note anyone will see later                                                                                                        |
| `action.reason.required`        | Please say why                                                                                                                                                     |
| `action.brokenNoRetry`          | Setup failed. There is nothing you can press here yet.                                                                                                             |
| `action.none`                   | There is nothing you can do from here                                                                                                                              |
| `action.open`                   | Open                                                                                                                                                               |
| `action.add`                    | Add customer                                                                                                                                                       |
| `empty.title`                   | No customers yet                                                                                                                                                   |
| `empty.body`                    | When you add your first customer, they will appear here while they are being set up.                                                                               |
| `emptyFiltered.title`           | No customers are waiting for you                                                                                                                                   |
| `emptyFiltered.body`            | {count, plural, one {# customer is running normally} other {# customers are running normally}}                                                                     |
| `emptySearch.title`             | No customers match "{query}"                                                                                                                                       |
| `partial.row`                   | Could not read this customer's progress                                                                                                                            |
| `detail.back`                   | Back to customers                                                                                                                                                  |
| `detail.timeline.title`         | What has happened                                                                                                                                                  |
| `detail.timeline.empty`         | Nothing has happened to this customer yet                                                                                                                          |
| `detail.timeline.emptyBody`     | This customer was created but setup has not started.                                                                                                               |
| `detail.timeline.unreadable`    | We could not read this customer's history                                                                                                                          |
| `detail.identity.title`         | Details                                                                                                                                                            |
| `detail.identity.name`          | Name                                                                                                                                                               |
| `detail.identity.slug`          | Short code                                                                                                                                                         |
| `detail.identity.region`        | Data region                                                                                                                                                        |
| `detail.identity.cell`          | Hosted in                                                                                                                                                          |
| `detail.identity.cellUnset`     | Not chosen yet                                                                                                                                                     |
| `detail.identity.plan`          | Plan code                                                                                                                                                          |
| `detail.identity.planNote`      | We cannot show the plan name — no plan list has been published yet                                                                                                 |
| `detail.identity.tier`          | Isolation                                                                                                                                                          |
| `detail.identity.createdBy`     | Created by                                                                                                                                                         |
| `detail.identity.approvedBy`    | Approved by                                                                                                                                                        |
| `detail.identity.notApproved`   | Not approved yet                                                                                                                                                   |
| `detail.technical.toggle`       | Technical details                                                                                                                                                  |
| `detail.gone.title`             | This customer no longer exists                                                                                                                                     |
| `detail.gone.body`              | They may have been removed. There is nothing to see here.                                                                                                          |
| `billing.notCollecting`         | Payment collection is not switched on. Nobody is being charged, and no payment or invoice records exist.                                                           |

### Health

| Key                            | English                                                                                                                                  |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `health.title`                 | Platform health                                                                                                                          |
| `health.subtitle`              | Whether our own platform is answering right now.                                                                                         |
| `health.scopeNote`             | This checks whether our services can reach each other. It does not check whether they can reach outside services like email or payments. |
| `health.verdict.allHealthy`    | Everything is answering.                                                                                                                 |
| `health.verdict.someUnhealthy` | {count, plural, one {# service is} other {# services are}} in trouble.                                                                   |
| `health.verdict.unknown`       | We could not reach the platform to ask how it is doing.                                                                                  |
| `health.verdict.stale`         | We have not been able to check for {age}. Nothing below is current.                                                                      |
| `health.checkNow`              | Check now                                                                                                                                |
| `health.checking`              | Checking…                                                                                                                                |
| `health.checkFailed`           | That check did not get through. What you see is from {age} ago.                                                                          |
| `health.release.heading`       | What is running                                                                                                                          |
| `health.release.build`         | Build {sha}                                                                                                                              |
| `health.release.deployed`      | Deployed {age} ago                                                                                                                       |
| `health.release.notRecorded`   | Not recorded                                                                                                                             |
| `health.release.none`          | This build does not record which release it is.                                                                                          |
| `health.release.unreadable`    | We could not find out what version is running.                                                                                           |
| `health.services.heading`      | Services                                                                                                                                 |
| `health.status.healthy`        | Healthy                                                                                                                                  |
| `health.status.degraded`       | Degraded                                                                                                                                 |
| `health.status.down`           | Not answering                                                                                                                            |
| `health.status.unknown`        | Unknown                                                                                                                                  |
| `health.unknownReason`         | This service did not reply in time, so we do not know.                                                                                   |
| `health.unnamedService`        | A service we do not have a name for yet                                                                                                  |
| `health.expand`                | Show details                                                                                                                             |
| `health.collapse`              | Hide details                                                                                                                             |
| `health.brokenReply.title`     | The platform answered, but the reply did not make sense                                                                                  |
| `health.brokenReply.body`      | This will not fix itself. Send the details to engineering.                                                                               |
| `health.noErrorRates`          | We do not measure how often things fail as a percentage. Every failure listed is a real one.                                             |

### Audit

| Key                               | English                                                                                     |
| --------------------------------- | ------------------------------------------------------------------------------------------- |
| `audit.title`                     | Audit                                                                                       |
| `audit.subtitle`                  | Every action Veyviz staff have taken on a customer account.                                 |
| `audit.countAll`                  | {count} recorded actions                                                                    |
| `audit.countFiltered`             | {count} of {total} recorded actions                                                         |
| `audit.loadedAt`                  | Loaded at {time}                                                                            |
| `audit.recordClaim`               | This is what our system recorded at the time. Nothing here can be changed from this screen. |
| `audit.filter.date`               | Date range                                                                                  |
| `audit.filter.customer`           | Customer                                                                                    |
| `audit.filter.outcome`            | Outcome                                                                                     |
| `audit.filter.cause`              | Cause                                                                                       |
| `audit.summaryFailed`             | {failed} of these failed. {same} for the same reason: {cause}                               |
| `audit.col.when`                  | When                                                                                        |
| `audit.col.who`                   | Who                                                                                         |
| `audit.col.customer`              | Customer                                                                                    |
| `audit.col.what`                  | What they did                                                                               |
| `audit.col.result`                | Result                                                                                      |
| `audit.col.why`                   | Why                                                                                         |
| `audit.action.create`             | Created this customer                                                                       |
| `audit.action.suspend`            | Suspended this customer                                                                     |
| `audit.action.reactivate`         | Switched this customer back on                                                              |
| `audit.result.done`               | Done                                                                                        |
| `audit.result.running`            | Still running                                                                               |
| `audit.result.failed`             | Failed — {sentence}                                                                         |
| `audit.result.unrecognised`       | Recorded — see the full record                                                              |
| `audit.noReason`                  | No reason given                                                                             |
| `audit.unknownOperator`           | Unknown staff account                                                                       |
| `audit.unknownCustomer`           | Unknown customer                                                                            |
| `audit.loadOlder`                 | Load older                                                                                  |
| `audit.empty.title`               | No actions have been recorded yet                                                           |
| `audit.empty.body`                | This fills in the moment someone at Veyviz creates, approves, stops or restarts a customer. |
| `audit.empty.action`              | Go to Customers                                                                             |
| `audit.filteredEmpty.title`       | No actions match what you're looking for                                                    |
| `audit.filteredEmpty.body`        | There are {total} recorded actions in total.                                                |
| `audit.export`                    | Export                                                                                      |
| `audit.export.warning`            | This file names customers and Veyviz staff. Keep it somewhere safe.                         |
| `audit.export.stayHere`           | Stay on this page while the file is prepared.                                               |
| `audit.export.preparing`          | Preparing your file…                                                                        |
| `audit.export.ready`              | Your file is ready — {count} actions exported                                               |
| `audit.export.empty`              | There is nothing to export — no actions match your filters.                                 |
| `audit.export.failed`             | We could not build the file. This is usually temporary.                                     |
| `audit.detail.headline`           | {who} {action} {customer} on {date} at {time}.                                              |
| `audit.detail.headlineFailed`     | {who} tried to {action} {customer} on {date} at {time}. It did not complete.                |
| `audit.detail.headlineNoCustomer` | {who} {action} a customer on {date} at {time}. We could not look up which one right now.    |
| `audit.detail.reason`             | Reason given                                                                                |
| `audit.detail.timeline`           | What happened                                                                               |
| `audit.detail.facts`              | Facts for the record                                                                        |
| `audit.detail.copy`               | Copy this record                                                                            |
| `audit.detail.back`               | Back to the log                                                                             |
| `audit.detail.notFound.title`     | There is no record with that reference                                                      |
| `audit.detail.notFound.body`      | The link may be mistyped, or it may point at a different system.                            |
| `audit.detail.stillRunning`       | This action is still in progress. Last checked {age} ago.                                   |

### Access

| Key                                  | English                                                                                 |
| ------------------------------------ | --------------------------------------------------------------------------------------- |
| `access.title`                       | Staff                                                                                   |
| `access.summary`                     | {count, plural, one {# person can} other {# people can}} sign in to this console.       |
| `access.summaryPrivileged`           | {count} can stop a customer's service.                                                  |
| `access.solePrivilege`               | Only {name} can {action}.                                                               |
| `access.col.person`                  | Person                                                                                  |
| `access.col.canDo`                   | What they can do                                                                        |
| `access.status.active`               | Signed in and active                                                                    |
| `access.status.invited`              | Invited, hasn't accepted                                                                |
| `access.status.invitedExpired`       | Invited {date} — the link expired {expiry}                                              |
| `access.status.disabled`             | Turned off                                                                              |
| `access.footer.bootstrap`            | Permissions were set when this console was installed. Nobody has changed them since.    |
| `access.empty.title`                 | Nobody can sign in to this console yet                                                  |
| `access.detail.permissions`          | What this person can do                                                                 |
| `access.detail.permissionsEmpty`     | This person can sign in but cannot do anything yet                                      |
| `access.detail.permissionsEmptyBody` | They will see an empty console until someone grants them a permission.                  |
| `access.detail.gone`                 | This person's account cannot be read. It may have been removed from the sign-in system. |
| `access.detail.back`                 | Back to staff                                                                           |
| `access.perm.tenantsView`            | See customers                                                                           |
| `access.perm.tenantsCreate`          | Create customers                                                                        |
| `access.perm.tenantsApprove`         | Approve a new customer                                                                  |
| `access.perm.tenantsSuspend`         | Stop or restart a customer's service                                                    |
| `access.perm.tenantsDelete`          | Delete a customer                                                                       |
| `access.perm.entitlements`           | Change what a plan includes                                                             |
| `access.perm.placement`              | Choose where a customer is hosted                                                       |
| `access.perm.supportRequest`         | Ask to enter a customer's account                                                       |
| `access.perm.supportApprove`         | Approve someone entering a customer's account                                           |
| `access.perm.breakGlass`             | Enter a customer's account without approval                                             |
| `access.perm.aiManage`               | Change AI settings                                                                      |
| `access.perm.publishers`             | Change data publishing settings                                                         |
| `access.perm.auditView`              | See the audit record                                                                    |
| `access.perm.retry`                  | Retry a failed setup                                                                    |
| `access.perm.more`                   | +{count} more                                                                           |

### Platform

| Key                                   | English                                                                                               |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `platform.legal.title`                | Legal documents                                                                                       |
| `platform.legal.subtitle`             | What customers agree to, and who has agreed.                                                          |
| `platform.legal.staffNote`            | Staff signing in to this console are not asked to accept these. They are customer terms.              |
| `platform.legal.version`              | Version {version}                                                                                     |
| `platform.legal.effectiveFrom`        | In force since {date}                                                                                 |
| `platform.legal.acceptances`          | Who has accepted                                                                                      |
| `platform.legal.acceptanceCount`      | {count} acceptances across {customers} customers                                                      |
| `platform.legal.acceptancesEmpty`     | No one has accepted anything yet                                                                      |
| `platform.legal.acceptancesEmptyBody` | That is expected until the first customer's users sign in.                                            |
| `platform.legal.personMasked`         | Hidden — reveal                                                                                       |
| `platform.legal.revealNote`           | Revealing this is recorded.                                                                           |
| `platform.legal.noDocuments.title`    | The legal service answered but has no documents in force                                              |
| `platform.legal.noDocuments.body`     | Customers cannot be asked to accept anything right now. Tell engineering.                             |
| `platform.legal.doc.privacy`          | Privacy policy                                                                                        |
| `platform.legal.doc.aiUse`            | AI acceptable use                                                                                     |
| `platform.legal.doc.terms`            | Terms and conditions                                                                                  |
| `platform.cells.title`                | Where customers are                                                                                   |
| `platform.cells.empty`                | No customers exist yet, so there is nothing placed anywhere                                           |
| `platform.cells.emptyBody`            | This fills in as soon as the first customer is set up.                                                |
| `platform.cells.col.cell`             | Hosting cell                                                                                          |
| `platform.cells.col.region`           | Region                                                                                                |
| `platform.cells.col.isolation`        | Isolation                                                                                             |
| `platform.cells.col.customers`        | Customers                                                                                             |
| `platform.cells.isolation.shared`     | Shared                                                                                                |
| `platform.cells.isolation.dedicated`  | Dedicated                                                                                             |
| `platform.cells.unplaced`             | Not placed anywhere yet                                                                               |
| `platform.cells.unplacedBody`         | These customers are being set up, or their setup stopped partway.                                     |
| `platform.cells.moveUnavailable`      | Moving a customer between cells is not something this console can do yet.                             |
| `platform.plans.title`                | Plans                                                                                                 |
| `platform.plans.empty`                | No plans exist yet                                                                                    |
| `platform.plans.emptyBody`            | Customers cannot be put on a plan until one is created, and creating one is not built yet.            |
| `platform.plans.orphaned`             | On a plan that does not exist                                                                         |
| `platform.plans.orphanedBody`         | {count, plural, one {# customer carries} other {# customers carry}} a plan code that matches no plan. |

---

## What this console deliberately does not do

**It never shows a customer's cameras, live video, alerts, recordings or analytics.** Not one frame, not one thumbnail, not one alert card. Those are the customer's product. An operator who genuinely needs to see them should have to ask for recorded, time-limited support access — a feature that does not exist. Putting a camera on any of these screens would build the back door before anyone designed the lock.

**It is not a dashboard.** No charts, no trend lines, no "customers this month", no sparklines. The default view is a to-do list that is empty on a good day, and an empty screen is the success state. A count that no button acts on is decoration.

**It does not reuse a single customer-domain component.** Alert cards, camera pickers, site selectors, watchlist controls — none of them appear in the console and none should start. Only the generic buttons, cards, dialogs and inputs are shared, and those are a component library, not the customer app.

**It does not live inside the customer navigation.** The console is a different audience on a different sign-in realm. It gets its own sidebar with its own short list, and the customer tabs are **removed** for an operator session — not merely supplemented. Being absent from the customer menu stops the console appearing there; it does not stop the customer product appearing here, and today it does.

**It does not pretend an action exists.** No greyed-out Delete, no disabled Retry with "coming soon", no Resend invitation, no plan editor over an empty catalogue. A control that can never be pressed teaches the operator to ignore controls, and the first one who clicks it learns the console lies about what it can do.

**It does not claim health it has not measured.** No status dot with nothing behind it, no capacity bar, no error-rate chart over a monitoring system nothing reads, no zero rendered where the truth is "we do not know". An unreachable thing reads _Unknown_; a stale screen greys its own verdict; a failed read is never rendered as empty. The one thing this console may never do is reassure an operator that something it could not reach is fine.

**It does not show money it cannot see.** No revenue, no invoice status, no "lapsed" bucket, no zero balance. Zero is a claim, and we are not entitled to make it.

**It does not delete.** The whole deletion sequence is declared and entirely unbuilt. A button that hides a stuck customer without removing it would be the worst thing to ship here: the worklist's value is that it cannot be quietly cleared.

---

## Open questions for the product owner

**1. Can the console say the audit record has never been altered?**
Today it can honestly say _"this is what our system recorded"_. Saying _"and nobody changed it"_ needs every operator action written into the separate tamper-evident store that already exists — a small change, and the difference between a log and evidence. Without it, this tab does not answer a regulator.
**Recommendation:** do it, and make the export the first writer, since exports need recording anyway. One change closes two gaps.

**2. How does a second operator ever get invited?**
Exactly one staff account exists. The only invitation mechanism refuses to send twice, and its link expires in 24 hours. So there is currently no way to add a colleague, and no way to recover if the one link expires unaccepted.
**Recommendation:** answer this before the Access tab is designed further — it decides whether Access is a screen or a deployment procedure.

**3. Should the console be able to retry a failed setup?**
A failed setup is legally allowed to be retried; nothing drives it and no button exists, so failed customers accumulate forever with only "copy the details and tell engineering" as an ending. This needs a route and a fifth permission granted to the operator.
**Recommendation:** yes, right after v1. It is the only thing that turns the Customers tab from a diagnosis tool into a fixing tool.

**4. What should staff see about customer users on the legal screen?**
The acceptance list names individual customer end users — their personal data on our staff screen. The options are: mask with a recorded reveal, drop the person column entirely, or show it openly.
**Recommendation:** mask with a recorded reveal. It keeps the screen useful for a dispute and keeps the record honest.

**5. Is Fleet worth three services changed?**
Seeing broken cameras and expiring certificates across every customer is genuinely useful, and it costs new read commands in three separate services plus a new permission — and two of its four counters may have no underlying data at all.
**Recommendation:** no, not yet. Build the platform health panel instead; it is the one cross-customer machinery signal that costs nothing, and it is the one that would have shortened the failure that actually happened.

**6. Does the console show the plan code at all before plans exist?**
Every customer carries a plan code that matches no plan, and no name or price exists behind any of them.
**Recommendation:** show it on the customer detail page only, headed "Plan code" with a one-line note, and never on the worklist. A token nobody can resolve carries no signal in a list whose job is "who is stuck".
