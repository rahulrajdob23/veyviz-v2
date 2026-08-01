# What was missed — a plain-language gap review

Date: 2026-08-01. Read-only review of the whole repository against what is recorded in
`context/CURRENT_TASK.md`, `context/DECISIONS.md`, `docs/design/mobile-v2/HELD-SERVER-WORK.md`
and `AGENTS.md`. Nothing was deployed, applied, pushed or mutated to produce this. One file
was written: this one.

The question was "check if I missed anything." The honest answer is: **yes, eleven things, and
three of them would stop the first deployment on the day it is attempted.** A lot of what looks
missing is deliberately held and is listed at the end so it does not read as a gap.

Everything below was checked against the actual files today. Where a claim in the existing
notes turned out to be wrong, that is said plainly.

---

## Status update, later on 2026-08-01 — three of the eleven are closed

Re-checked against source at `b5de23a6`. This block is the current truth; the numbered
sections below are as written earlier the same day and are annotated where they went stale.

| #   | Then                                     | Now                                                                                                                                                                                                                                                                                                      |
| --- | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2   | Phone app on the retired web address     | **CLOSED.** `apps/mobile/eas.json:13,31,49` and `app.json:33,49` all read `hub.veyviz.com`. No `app.veyviz.com` remains under `apps/mobile`.                                                                                                                                                             |
| 3   | Pre-deployment safety check fails        | **CLOSED.** The greenfield validator now expects two machine-ingress replicas, matching the chart and production values (`tools/deploy/validate-veyviz-product-greenfield-config.mjs:304-314`).                                                                                                          |
| 6   | Tenant-separation gate red for two weeks | **CLOSED, both halves.** `pnpm run check:tenant-isolation` exits 0 today — "Tenant isolation source gate passed." The LPR rule is no longer a count: `tools/security/lpr-read-tenant-scope.mjs` enumerates every non-private read method and demands the tenant helper in each, with an empty allowlist. |

Items 1, 4, 5, 7, 8, 9, 10 and 11 are unchanged and still open.

Correction to §2's own text: it says the hostname checker "fails today, listing 240 lines
across 16 files". Run now it lists **163 lines across 6 files** — `AGENTS.md`,
`AGENTS.human.md`, `context/CURRENT_TASK.archive.md`, and three docs. It still exits 1.

---

## The short version

| #   | What                                                                           | Cost of finding out late                                                              |
| --- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| 1   | No alert reaches anybody — email, WhatsApp and push all off                    | The product is a security product that tells nobody. Found on day one, by a customer. |
| 2   | ~~The phone app still calls the old web address~~ **CLOSED**                   | Every app you build talks to an address that will not exist. Nothing works, at all.   |
| 3   | ~~The pre-deployment safety check fails right now~~ **CLOSED**                 | The first deployment stops before it starts. Half a day lost, at the worst moment.    |
| 4   | The backup has never been restored — and the proof is switched off             | If the database is lost, it may not be recoverable. Found out only when it matters.   |
| 5   | Nobody can be given an account, and nobody can reset a password                | You cannot onboard a customer or help one who is locked out.                          |
| 6   | ~~The tenant-separation safety net has been failing for two weeks~~ **CLOSED** | A real separation fault would look like the noise already there.                      |
| 7   | None of the last six weeks' work has been through automatic checking           | Breakages accumulate silently. Three were found today by hand.                        |
| 8   | Nobody has written down how the first person signs in                          | The deployment succeeds and then nobody can get into it.                              |
| 9   | The single machine is exactly 100% full before it starts                       | Adding anything at all breaks the day-one shape.                                      |
| 10  | Tapping a notification does nothing                                            | Push arrives, the owner taps it, the app ignores them.                                |
| 11  | There is no way to build the phone app from this repository                    | The release is blocked on one person's laptop and their memory of the steps.          |

---

## 1. Nothing tells anybody anything. All three channels are off.

**This is the biggest one and it is not written down anywhere as a single fact.**

The product's job is: something happens on a camera, and a person finds out. Today, in the
configuration that would actually be deployed, **no channel is switched on**:

| Channel      | Where it is set                                                      | Value           | What happens                                                        |
| ------------ | -------------------------------------------------------------------- | --------------- | ------------------------------------------------------------------- |
| Report email | `deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml:726` | `'false'`       | Scheduled reports are produced and never sent.                      |
| Alert email  | same file, line 730                                                  | `'false'`       | No alert email leaves the system.                                   |
| WhatsApp     | same file, line 739 (`alerts-aisensy-dry-run`)                       | `'true'`        | The system _pretends_ to send. It logs a success and sends nothing. |
| Phone push   | `apps/mobile/eas.json` — all three build profiles                    | absent entirely | Push registration stops at the first line and returns.              |

Each piece is recorded separately somewhere — "push is held", "AiSensy dry-run defaults true
and must be set false", "provider credentials pending". Nobody has ever written the sentence
they add up to: **on day one an alert appears on a screen and reaches no human being through
any route.** The WhatsApp one is the nastiest, because dry-run mode is not an error — the logs
say the message was sent.

**Who acts:** you decide the go-live moment; an engineer flips three values and adds two
settings to the phone build; you supply the AiSensy and Brevo credentials and the Expo/Firebase
identity for push.

---

## 2. The phone app still calls `app.veyviz.com`. That address is being retired.

> **CLOSED later on 2026-08-01.** All three build profiles and both deep-link hosts now read
> `hub.veyviz.com`. The section is kept for the reasoning. The edge cutover itself is a
> separate, still-open question — see the note at the end of this section.

On 2026-07-31 the product's web addresses were renamed: `app.veyviz.com` became
`hub.veyviz.com`, `ingest.veyviz.com` became `hubingest.veyviz.com`. 168 files were changed.

**The phone app was not one of them** — it was on a separate branch at the time and was merged
in afterwards. At the moment this was written (all three since corrected):

- `apps/mobile/eas.json` lines 13, 31, 49 — all three build profiles (development, preview and
  the **production, store-distribution** one) point the app at `https://app.veyviz.com`.
- `apps/mobile/app.json` lines 33 and 49 — the iOS deep-link domain and the Android link host
  are still the old address.
- `apps/mobile/src/redesign-v2/navigation/linking.ts:37` — same.

~~There is not one single mention of `hub.veyviz.com` anywhere in `apps/mobile`.~~ All five
places now read the new hostname.

**In practice, at the time:** build the app and hand it to a customer, and it tries to sign in
against a hostname that will not exist on the new project. Not a degraded experience — a blank
app.

The repository has a checker for exactly this (`tools/repo/check-hostname-rename.mjs`). The
notes say it "now exits 0". **It does not** — that remains true. ~~Run today it fails, listing
240 lines across 16 files.~~ **Re-run 2026-08-01: 163 lines across 6 files** — `AGENTS.md`,
`AGENTS.human.md`, `context/CURRENT_TASK.archive.md`, and three docs. All six are records and
rule text, not build configuration; the phone's build configuration has left the list.

**Who acts:** the app half is done. **What is not done, and is the real blocker:** the edge
cutover itself. `context/CURRENT_TASK.md` records a live check on 2026-08-01 finding that
`hub.veyviz.com` resolves and then resets the TLS handshake before any certificate, while the
pre-rename host still returns 200. That was not re-run here — no network check was made from
this lane — so treat it as reported, not re-proven. Either way, no installable phone build
until that cutover is proven live.

---

## 3. The check that runs before every deployment fails right now.

> **CLOSED later on 2026-08-01.** The validator was corrected to expect two machine-ingress
> replicas, which is what the chart and the production values already ship.

`pnpm run deploy:readiness:static` — the gate the deployment script runs at Preflight, before
touching anything — exits with an error today:

```
FAIL Veyviz Product greenfield config validation
- helm.machineIngress.tailscale.gateway.replicas must equal 1
```

What happened: the efficiency work raised the machine-ingress component from one copy to two
for resilience. The greenfield validator still insists on one. Neither side is wrong; nobody
reconciled them, and nobody re-ran the gate after the change landed.

**In practice:** the first attempt at deploying to the new project stops at the very first
step with an error that looks alarming and is trivial. Ten minutes to fix, but only if you
find out now rather than in the middle of a deployment window.

Worth noting alongside it: the two copies are set to _prefer_ different machines, not require
them. On the planned one-machine day-one shape both copies land on the same machine, so this
change buys resilience against a pod restarting, not against the machine failing.

**Who acts:** an engineer decides which number is right and makes both files agree.

---

## 4. The backup has never been restored, and the tool that would prove it is switched off.

Already known: the nightly MongoDB backup is about 5 KB and almost certainly contains no
customer data. What was **not** known is that the repository already contains the tool that
would have caught this — and it is deliberately disabled.

`deploy/helm/veyviz-hub/templates/mongodb-logical-backup.yaml` defines a second job that takes
the backup, restores it into a disposable database, counts the collections, compares them
against the source, and fails loudly if they do not match. It covers all fourteen databases.
It would have failed on the very first run against a 5 KB archive.

`deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml:451` sets
`proofJob.enabled: false`.

Separately: **there is no restore procedure for the live product.** The only backup and restore
runbook in the repository (`docs/operations/backup-restore-runbook.md`) is for the retired local
Docker setup, says "Last validated: March 5, 2026", and prescribes a monthly restore drill that
has no owner and has clearly never run against the real system. There is no written recovery
target, no procedure for pulling the archive back into the cluster, and no procedure for
restoring Keycloak's database.

The one piece of good news: Keycloak's and Forensics' databases do have point-in-time recovery
switched on in the infrastructure definition, so those are genuinely protected.

**In practice:** the entire product's data — every alert, every camera, every recording
reference — sits on one copy of MongoDB on one machine, with a backup nobody has ever proven
can be read back. If that machine's disk is lost, the honest answer today is "we do not know".

**Who acts:** an engineer switches the proof job on and writes a production restore procedure.
You decide how much downtime and data loss is acceptable, because nobody has ever stated it.

---

## 5. Nobody can be given an account, and nobody can reset a password.

Searched the whole codebase: there is **no code anywhere that creates a user**, and **no code
anywhere that resets a password**. The identity service exposes roles, permissions, bindings,
"log this person out" and "disable this person" — and nothing else
(`services/api-gateway/src/api/iam/iam.controller.ts`).

People only come into existence through the deployment itself: a startup job creates the
accounts named in the deployment configuration, with random passwords generated by the
infrastructure.

The recorded decision F11 (2026-07-30) says password reset is "admin-only" and is marked
**Closed**. The decision was taken; the thing the decision describes was never built. The
register in `HELD-SERVER-WORK.md` reads as though it were done.

**In practice:**

- Adding one person to a customer's account means editing deployment configuration, getting it
  reviewed, and redeploying the product. It is a code change per user.
- A customer who forgets their password has no route at all. Not a slow route — none.
- Adding a whole new customer is a documented 983-line engineering procedure
  (`docs/operations/hosted-tenant-provisioning-handbook.md`), which is honest about it: "The
  hosted Veyviz application currently has no safe **Create tenant** button."

That tenant limitation is written down. The user and password one is not, and it is the one a
customer hits in week one.

**Who acts:** you decide whether "an engineer adds each user" is acceptable for the first
customers. If not, it is a real piece of work and it is not on any plan.

---

## 6. The tenant-separation safety net has been failing for two weeks, and one of its rules cannot detect the thing it exists for.

> **CLOSED later on 2026-08-01, both halves.** The gate exits 0 today, and the LPR rule is no
> longer a count — see the correction at the end of this section. The section is kept for the
> reasoning about the five reported failures, which was and remains correct.

`pnpm run check:tenant-isolation` reports five failures. They pre-date all recent work. I
checked each one against the actual code, because the distinction between "a real separation
hole" and "a rule that went stale" is the whole answer.

**All five are stale rules. None is a real hole.** The code is correct in every case:

| Reported failure                            | What is actually true                                                                                                                                                                                                                                                  |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Terraform ingest proof not passed through   | It is passed through (`deploy/terraform/envs/prod/main.tf:107`). The rule matches an exact run of spaces; auto-formatting realigned the line.                                                                                                                          |
| Alerts outbox transitions not tenant-scoped | They are (`services/alerts/src/workflow/alerts-outbox.store.ts:356-359, 565-568`). The code got _stronger_ — a claim-token check was added — and the rule's pattern no longer matches.                                                                                 |
| Identity delete not tenant-scoped           | It is (`services/iam/src/domain/iam.service.ts:1511-1514`). A trailing comma from auto-formatting breaks the rule's pattern.                                                                                                                                           |
| LPR reads: expected 7, found 8              | All eight reads are correctly scoped. The eighth is the new plate-photograph route. The rule counted, and the count went up. _(The counting rule has since been replaced — see the correction below.)_                                                                 |
| Reports recipient test missing              | The behaviour is correct (`services/reports/src/domains/reports/reports.service.ts:541`) and _is_ tested — at `services/reports/src/services/reports.service.spec.ts:652`. The rule looks for the test at a path where it no longer lives; it was moved on 2026-07-18. |

**The real problem is not any of the five. It is two things:**

First, **this gate is red every time anyone runs it, and has been for two weeks.** A person
running it now sees five failures, recognises them as the known five, and moves on. A sixth,
genuine one would be invisible in that noise. This gate is part of the release gate
(`tools/security/run-tenant-isolation-release-gate.mjs:52`) and part of the automatic checking
in `.github/workflows/mobile.yml`, so it also blocks any merge to the main integration branch.

Second, and more subtly: **the LPR rule counted occurrences, which means it failed in the wrong
direction.** It expected exactly seven correctly-scoped reads. Someone adding an eighth
_correct_ read broke the gate — which is what happened. Someone adding an eighth read that
_forgot_ the scoping would have left the count at seven and the gate would have passed
silently. A count is not a scope check.

**Correction, later on 2026-08-01 — both problems are fixed and this section is history.** The
gate exits 0, and the counting rule is gone. `tools/security/lpr-read-tenant-scope.mjs` now
enumerates every non-private async entrypoint on the LPR read service and requires
`this.requireTenant(payload)` in each body, with an **empty allowlist** — a name is exempted
only with a written reason. One rule, imported by both tenant-isolation gate scripts, so the
two can no longer drift. Its own self-test
(`tools/security/audit-tenant-isolation-boundary.mjs:206-237`) proves the case the count could
not catch: a newly added unscoped method is reported by name, a private helper's tenant check
is not lent to the method above it, and a file the rule can no longer find anything in fails
rather than passes.

**Who acts:** nobody. Done.

---

## 7. Nothing in the last six weeks has been automatically checked.

There are exactly two automatic check pipelines (`.github/workflows/`). Both run only on the
`codex/product-readiness-integration` branch and on pull requests. **All of the work described
in the task log is on `codex/web-simplification-v1`, which neither pipeline watches.** So none
of it — the merge of the phone app, the seven-track cleanup, the domain rename, 66,851 deleted
lines — has been through any automatic check at all.

Two further gaps in what those pipelines do check:

- Neither runs the deployment-configuration checks. The failure in item 3 would not have been
  caught even after merging.
- The phone pipeline says so itself, in a comment: _"No Android compile step... apps/mobile has
  no equivalent candidate builder, so the app is not compile-proven here."_ Nothing anywhere
  proves the phone app still compiles.

This is the underlying reason three separate breakages sat unnoticed and were found by hand
today.

**Who acts:** an engineer adds the branch to the pipelines and adds the deployment checks. It
is cheap and it is the difference between finding things now and finding them in a deployment
window.

---

## 8. Nobody has written down how the first person signs in.

The greenfield deployment runbook (`docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md`)
is 700 lines and covers project creation, DNS, certificates, images, signing, evidence, and
rollback. It says nothing about how a human being gets into the product afterwards.

The mechanism exists: a startup job creates an administrator account, with a password generated
randomly by the infrastructure and stored in Google's secret store. But the runbook never names
that secret, never says to fetch it, and never mentions signing in. Its closing paragraph asks
you to "run the approved runtime, authenticated API/UI... proof gates" without saying where the
credentials for those come from.

**In practice:** a successful first deployment ends with a working product and an operator
standing at a sign-in screen with no credentials, hunting through the infrastructure code.

**Who acts:** an engineer adds a short section. Fifteen minutes of writing that saves an hour
at exactly the wrong time.

---

## 9. The single machine is exactly full before anything is added.

The day-one fit check (`node tools/deploy/check-greenfield-node-capacity.mjs`) reports:

```
budget:  2130 millicores
product: 2130 millicores
fits: true
```

That is a tie, to the last unit. The plan is one `e2-standard-2` machine. The product fits with
**zero** processing headroom — not "comfortably", not "with room", exactly none. Adding any
component at all, or raising any single reservation by one unit, turns the fit check from pass
to fail.

That is not necessarily wrong — it is a deliberately tight shape and the runbook says so. But
"fits" reads as reassurance and here it means "exactly, with nothing spare". Worth knowing
before the first thing needs to be added.

**Who acts:** nobody, today. But treat any future "let's just add a small service" as a change
to the machine size.

---

## 10. Push notifications arrive and tapping them does nothing.

Registering the phone for push was built (`apps/mobile/src/redesign-v2/push/registerDeviceForPush.ts`).
**Handling a tap was not.** There is no notification-response handler anywhere in the current
phone app — searched for every standard form of it.

The register in `HELD-SERVER-WORK.md` lists push as "still held — deploy-time enablement plus
FCM/APNs credentials from the operator", which reads as though credentials are the only thing
missing. They are not. Even with credentials and the switch on, an owner who taps an alert
notification lands wherever they last were, not on the alert.

**Who acts:** an engineer, and it is small — but it must be counted as part of "turn push on",
not assumed done.

---

## 11. There is no way to build the phone app from this repository.

`apps/mobile/package.json` has scripts to run the app in development and to test it. It has no
script to build a release. The build tooling that existed for the previous phone shell went with
that shell when it was retired.

What is left is: the working knowledge that builds have to happen from a short folder path
(`E:/vz`) because of a Windows path-length limit, held by one person, in a task log. The
production build profile in `eas.json` says `"distribution": "store"` and the submit section is
empty.

**In practice:** shipping the app depends on one machine and one person's memory of the steps.
There is no reproducible path, and no proof the app compiles at all (see item 7).

**Who acts:** an engineer writes the build path down and puts it in the repository. You supply
the store accounts and signing identity — see below.

---

## Smaller things, worth knowing

- **The shared rules file contradicts itself on the product's address.** `AGENTS.md` line 114
  tells every agent that people sign in at `app.veyviz.com` and machines connect at
  `ingest.veyviz.com`. The same file's Environments section correctly says `hub.veyviz.com`.
  The source it is generated from (`AGENTS.human.md:130`) has the same error.
- **Billing is not configured and its release check fails.** `node tools/quality/billing-integration-check.mjs --mode=release`
  fails: `BILLING_INTEGRATION_ENABLED must be true in release mode`. There is a written contract
  for an external billing engine and no engine configured. If invoicing is meant to run through
  the product, this is unbuilt; if it is meant to be manual, the check should be retired so it
  stops looking like a failure.

---

## What only you can decide or supply

Consolidated and current as of today. Nothing on this list can be done by an engineer.

**Credentials and accounts — nothing can be proven without these:**

1. The new GCP project identifier and a billing account.
2. AiSensy credentials (WhatsApp) and Brevo credentials (email).
3. Firebase and Apple push credentials, plus an Expo account and project identifier.
4. Google Play Console and Apple Developer Program accounts, and an Android signing key.
5. Live test logins for the first customers.
6. A Tailscale login authorised for the four machine tags the deployment requires.

**Decisions:**

7. **When notifications go live, and through which channels first.** Items 1 and 10 above.
8. **Whether "an engineer adds each user" is acceptable** for the first customers, or whether
   user management and password reset need building. Item 5.
9. **How much data loss and downtime is acceptable.** Nobody has ever stated it, so nobody can
   say whether the current backup is adequate. Item 4.
10. **Retiring the old direct-feed configuration screen** (the peer-address surface) — recorded
    and still open.
11. **Whether the product should invoice**, or whether billing stays outside it.
12. **B10** — still recorded as open.

**Physical:**

13. Time with the phone in your hand. The current phone app has never been seen running against
    a real system by anybody. Every claim about it comes from source and from tests.

---

## What is deliberately held — so it does not read as a gap

These are known, decided, and correctly parked. They are listed so nobody mistakes them for
oversights:

- Push enablement — held pending the deploy freeze and the operator's Firebase/Apple credentials.
- ~~Server-side memory of the chosen site~~ — **this was wrong and is not held.** The server side
  is built end to end (site preference stored, written, returned, routed); the phone app simply
  never calls it. That is app-adoption work, not a parked server decision. See
  `docs/design/mobile-v2/HELD-SERVER-WORK.md` item 12.
- Mobile reports staying read-only (F7), the notification switches filtering on critical only
  (F9), admin-only password reset as a _decision_ (F11 — though see item 5: the decision was
  taken and nothing was built).
- The zonal-cluster setting deliberately left out of every existing configuration file, because
  it belongs in the new project's file when that project exists.
- The 93 unused architecture scripts, whose deletion needs your command.
- The retirement of the earlier candidate phone shell.
- Everything on the cost list that needs the new project: the direct AI feed, public machines
  without network translation, the committed-use discount.
- The single-machine, single-copy-of-everything shape. It is written down in the runbook as a
  deliberate trade, with its risks named.

---

## Claims I checked that turned out to be true

Worth recording, because a review that only reports problems is not a review:

- The business name fix is genuinely in place — the display names are in the deployment values
  and the check that they match between web and phone is correctly written.
- Point-in-time recovery is genuinely switched on for the Keycloak and Forensics databases.
- The Arabic translation check and the large-file check both pass cleanly today.
- The permission catalogue delete that looks cross-tenant is correctly restricted to a single
  governance tenant before it runs.
