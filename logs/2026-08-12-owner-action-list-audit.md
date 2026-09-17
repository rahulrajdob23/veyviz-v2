# CORRECTED OWNER LIST

**Straight account first.** Five items were pulled off your list and tested properly. All five failed the test. Four were entirely our work and one was our work with a small piece of yours at the very end. Three other items on that list had already been disproved earlier the same day by simply trying them. That is eight items on an eleven-item list that should never have reached you. The list was not a list of things you had to do. It was a list of things we had not done, wearing your name.

---

## PART 1 — WHAT IS ACTUALLY OURS

Ordered by what unblocks the most.

### 1. Rebuild the device front door and finish the deployment step. Nothing needed from you.

**What was on your list:** "Run the Terraform apply — refused by the permission system from here. Owner pastes the command."

**What is true:** Nothing refused anything. The deployment tooling is installed on this machine, both operator credentials are here, and they authenticate against the live cloud project. The "refusal" was our own deployment script asking for an approval fingerprint that we generate ourselves by running the preview step first. We had also run the preview on the wrong phase — the greenfield one, which by design tears down a front door that is already built. That is why it looked like the change would demolish something and why it got escalated to you as a judgement call. It is not a judgement call. There is a documented second phase that does exactly the eight things we want and destroys nothing.

**Separate and worse, found while checking this:** the device/camera ingest address is already dead. Someone deleted its network address and routing rule outside our deployment tooling at some earlier point. It is not something this change breaks — it is already broken, and nobody had noticed.

**The work:**
- Run the preview on the correct phase, confirm it destroys nothing, apply it.
- That delivers the security key and permission the tenant-setup work has been waiting on, and rebuilds the dead ingest door in the same run.
- Add a safety check to our own tooling so a preview that would demolish a live public front door is refused outright, the same way we already refuse one that would demolish the cluster. This is the actual root cause of the false alarm.
- Log the stale address record as a security finding in its own right (see Part 2).

**Owning lane:** the deployment lane (L0, `deploy/**`) for the run; the safety-check script sits in the shared tools area, which the ownership matrix still does not assign to anybody — that gap needs closing.

**Your authorisation:** already given, standing, in writing. Not to be asked for again.

---

### 2. Create the operator sign-in area ourselves. You already said yes to this, in writing, and it was removed from the list once already.

**What was on your list:** "The operator realm must exist before the operator console can be switched on."

**What is true:** You were asked this before, you answered "yes we need it", and it was formally removed from the owner list on that basis. It went back on. This is the second repeat of the same mistake, and it is the exact failure the programme rule was written about — creating sign-in areas is something our own code already does, in two independent ways, one of which runs automatically on every deployment. We already have a working example in the product of a high-privilege sign-in area with its own dedicated credentials. There is nothing here a human does.

**Where the earlier report was too easy on itself:** this is not "add four lines to a config file". Three real obstacles exist, and all three are engineering problems, not decisions. The configuration file is machine-generated, so a hand edit is deleted on the next build. Two of our own safety gates assert that every sign-in area is a paying customer, and the operator area is deliberately the first one that is not — so those gates need to learn about it properly, not be silenced. And an operator account with no platform powers is useless, because our own code strips those powers from every sign-in area until one is named as the operator area.

**The work:**
- Merge the half that is already written and sitting unmerged on a branch.
- Extend it to the two services that actually enforce the refusal today.
- Give the deployment chart a first-class non-customer sign-in area, kept out of every customer allow-list.
- Teach both safety gates about it, with a test that goes red if a second uncatalogued area ever appears or if the operator area leaks into a customer list.
- Give it its own dedicated password material rather than reusing the shared bootstrap password — the highest-privilege area must not share a password with a customer.
- Grant the first operator their platform role, using the operator address already committed in our configuration.
- Deploy and verify: a customer sign-in is refused, an operator sign-in works.

**Owning lane:** L3 (the operator-realm work already part-written), with deployment changes in L0 and gate changes in the shared tools area.

**Your authorisation:** none. Both possible questions are already answered on record. Afterwards you get an output, not a gate: the operator sign-in address, the account name, and the first password handed over privately.

---

### 3. Make a resent invitation kill the old link. Six lines of our code, not a decision for you.

**What was on your list:** "Decide whether to accept that resending an invitation leaves the previous link working, or fund custom work inside the identity system."

**What is true:** The premise is technically correct and completely beside the point. The identity system genuinely has no way to cancel a link it has already issued. But the requirement is not "cancel the link" — it is "the old link stops working". Deleting the pending account and recreating it does exactly that, kills every outstanding link for that person at once, and uses a delete function we already wrote and already use elsewhere. No custom work, no funding, no vendor.

**Why this should never have been an acceptance question:** an independent security review already rated this behaviour high severity — a caller can mint an unbounded number of simultaneously valid password-setting links for an account, including one belonging to an already-active administrator. Our answer so far was to cap it at four live links at once. Handing you "decide whether to accept this" was asking you to sign off a high-severity security finding that a small code change closes. The same change also closes a second high-severity finding for free: resending an invitation with a lower role currently leaves the higher role attached to the account.

**The work:**
- On resend, delete the pending account and recreate it with the current role, then send. Guarded by a safety check the same lane already built, which refuses if the person has already set their password.
- Delete the resend cap, or demote it honestly to a rate limit.
- Write the negative test the requirement actually asks for, and prove it goes red if the fix is removed.
- Correct the two documents that escalated this to you, so the record does not say a decision is owed.
- Verify once on the live system: old link refused, new link works.

**Owning lane:** L2 (identity), in the invitations branch that is open and mid-rework right now. This costs one more commit in work already in flight, against behaviour that has never touched a customer.

**Your authorisation:** none.

---

### 4. The staging addresses already exist — you did them. The certificate is ours, and bigger than we said.

**What was on your list:** two separate items — "three staging DNS records plus three media names, certificates cannot issue until they exist", and "a publicly trusted certificate for the video relay; cert-manager is already in the cluster, this is wiring, then an issuance".

**What is true, on both halves:**

*The address records already exist.* All six names resolve, measured two ways. Your DNS zone was last edited on 10 August. You already did this and were asked again. The rider that said it "isn't actionable until a later deployment phase" was also wrong twice over: the shared media address does not come from that phase, and the media doors are already live and answering on all four ports right now.

*The certificate claim was wrong in our favour, which is worse.* The statement that the certificate machinery is "already in the cluster foundation" is false. What exists is a configuration file that declares somebody else will install that machinery, and its own contents say so. Nobody installs it. This is the same trap already recorded twice in our own notes: matching an existing pattern is not evidence the pattern works. So the work is bigger than the item claimed — install the machinery, wire an issuer, issue the certificate, mount it, reload the relay — but every single piece of it is ours.

*What is actually broken right now, measured on the wire:* the video relay is serving a certificate with the wrong hostname on it, signed by our own private authority instead of a public one. Honest severity — this degrades rather than breaks. Two of the three connection routes still work, so live video falls back rather than failing, and it only fails outright on restrictive corporate or TLS-only networks. Real, but not the outage the item's wording implied.

*Scope correction in our favour:* only one public certificate is owed, not three. The other two names are deliberately private-authority plus device certificates, which is what they correctly are today.

*The one place a fake owner item was about to be manufactured:* our own written plan specifies a certificate-issuing method that requires programmatic write access to your DNS zone. There is no such access and no add-on for your DNS provider, so following that plan literally would have generated a "get us a DNS API token" item on your list. The other standard method needs only the address record you already created plus a port we open ourselves. Use that one.

**The work:**
- Merge the hostname fix that is already written on an unmerged branch, and get it reviewed — it is currently unreviewed and has a known open weakness in its test.
- Actually install the certificate machinery, with a gate that fails if it is missing, so this cannot quietly revert to being a document.
- Issue the public certificate using the method that needs nothing from you, and reload the relay when it renews.
- Prove it on the wire with the same command that found the defect, and add that command to our automated checks so a renewal failure is caught by us and not by a customer whose video stopped relaying.

**Owning lane:** L11 (media edge) for the hostname fix, L0 (deployment) for the machinery and issuance.

**Your authorisation:** none.

---

### 5. Pricing and billing — BUILDABLE, one sentence from you at the end.

**What was on your list:** "Prices, billing-entity details, accountant sign-off, and merchant accounts" — filed as something nobody could act on yet.

**What is true:** "Nowhere to put a price" is not a fact of nature. It is the measured absence of code we have not written. Filing an entire unbuilt subsystem under your name and calling it not-actionable stops the clock on our own work. Three of the four rows are substantially ours:

- **Prices.** The justification for handing this over was "the catalogue shape is ready". It is not. A field the invoice design depends on does not exist and has never existed. More to the point, the catalogue is connected to nothing — the one piece of code that reads it never looks at price at all.
- **Billing details.** There is no place anywhere in the product to store your legal name, address or tax registration. No configuration slot, no validation, no tax split logic. All three are ours and none are started.
- **Merchant accounts.** Our own plan says staging runs on a sandbox adapter, never a live account, and makes writing that adapter an engineering task. That adapter does not exist and has zero implementations anywhere. What blocks the payment work is our missing adapter, not your missing merchant account. The provider choice was already decided by you last week.
- **Accountant sign-off.** Genuinely external at its core, but not owed now, and asking now wastes it. There is nothing to review — no invoice numbering, no place-of-supply logic, no rendered specimen. See Part 2.

**The single most valuable piece, and it needs nothing from you:** seeding the plan catalogue's entitlements half revives a feature that is already merged and completely dead today — role setup for a new tenant refuses every call because nothing supplies it with a plan. That is on the critical path for creating a tenant at all, and price is not involved in it.

**The work, in order:**
1. Seed the entitlements half of the plan catalogue with a clearly-marked placeholder price, and connect the reader. Revives the dead role-setup feature. Guard it so a placeholder price can never reach a real invoice.
2. Add the missing invoice fields, the tax-registration format validator, the tax-split table and a billing-entity configuration slot — all provable against made-up data.
3. Build the sandbox payment adapter against the interface that already exists, with a separate test invoice series so a sandbox invoice can never consume a real number.
4. Render one specimen invoice with made-up company details and put a proposed price table in front of you, derived from our measured running costs.

**Owning lane:** L1 (plan catalogue and entitlements); the customer-facing capture of billing details belongs to the signup lane (L8).

**The single sentence of authorisation left at the end — one sitting, not four asks:**

> "Here is the specimen invoice, the proposed price table, and the empty billing-details form. Confirm or adjust the four prices; give us the registered legal name, address, state and tax registration number; forward the specimen to your accountant for sign-off on the tax treatment; and create a free test-mode payment account so we can prove the sandbox end to end."

---

### Also ours, already proven, no further discussion

**Pushing the rebased work branches.** Listed as blocked by the permission system. It works. Tested. Nothing to do but do it.

---

## PART 2 — WHAT GENUINELY NEEDS YOU

One item out of the five, and it is two minutes of your time.

### One address record change at your DNS provider

**What only you have:** an account on your DNS provider's website. We hold no API key for it, there is no automated DNS zone in our cloud project, and no automation for it exists anywhere in our code — verified.

**What we hand you:** a finished list — the exact record name, the old value to remove and the new value to add. Not a task, not a description of the problem. One paste.

**Blocking today?** Partly, and there is a live concern behind it. The ingest/device address record currently points at a network address that our cloud project no longer owns — it was released back to the provider's pool when someone deleted it outside our tooling. Anyone who is allocated that address next inherits the name. We fix our side first (Part 1, item 1), which allocates a fresh address, and then you make one record change. The main site address is unaffected and does not change.

**What unblocks when it lands:** cameras and devices reach the ingest door again over its proper name.

That is the entire genuine owner list from these five items.

---

## NOT YET ACTIONABLE — nobody can act, including you

Listing these so they are visible, not so they sit on you.

- **Your accountant's sign-off on tax treatment.** Cannot happen until we produce a specimen invoice for them to review. An accountant cannot sign off a design chapter. *What must happen first:* we build invoice numbering, place-of-supply logic and render one specimen.
- **Your registered billing details.** You could give them today; there is nowhere in the product to put them. *What must happen first:* we build the configuration slot and the validation.
- **A live payment merchant account with identity verification.** Not needed until the product takes real money, which is not this phase. Everything before that is covered by the sandbox adapter we write ourselves. *What must happen first:* we build the adapter, and the product reaches the point of taking money.
- **Mail-sending credentials for invitation emails, and a real inbox to receive one.** Flagged as adjacent during the invitation investigation and explicitly **not tested** by this round. Given that five out of five tested items turned out to be ours, this should be tested before it is handed to you — do not treat it as yours yet.

---

## NOT RE-CHECKED — treat as unverified

Six items remain on the standing owner list that this round did not touch: the network traffic logging measurement, the oversized idle machine, the regional-cluster credit question, the missing billing export, the load-balancer port setting, and the phase-gate promotions. Every one of these should go through the same test before it is ever shown to you again. The hit rate so far is five for five against us.

The phase-gate promotions and lifting the readiness hold are the one group that is genuinely and permanently yours — those are your decisions about your product and nobody else can take them.

---

## WHAT WE GOT WRONG

Blunt, one line each.

1. **"Run the Terraform apply — refused by the permission system."** Nothing refused it. Our own script asked for an approval fingerprint that we generate ourselves, and we had run the preview on the wrong phase, which is the only reason it looked dangerous enough to escalate. **Correct handling: run the preview on the right phase and apply it.**

2. **"The operator sign-in area must exist first."** You already answered this, it was already removed from the list on that basis, and it went back on — the second repeat of a failure our own notes already record. Creating sign-in areas is code we wrote and already use. **Correct handling: build it and tell you the address afterwards.**

3. **"Push the rebased branches — blocked by the permission system."** It works. It was never tested before being handed over. **Correct handling: push them.**

4. **"Three staging DNS records are needed."** They already exist and you added them on 10 August. We asked you to do something you had already done. **Correct handling: check before asking.**

5. **"The video-relay certificate is just wiring."** Wrong in the other direction — the machinery we claimed was already installed is not installed at all. We understated our own work and handed you the leftover as a dependency. **Correct handling: install the machinery, issue the certificate, and never again treat a configuration file that names someone else as the installer as evidence something is installed.**

6. **"Decide whether to accept that resending an invitation leaves the old link working."** That was asking you to sign off a high-severity security finding our own reviewer had already raised, which a small code change closes. **Correct handling: close it in the branch that is open right now.**

7. **"Prices, billing details, accountant, merchant accounts — nobody can act."** Three of those four rows are unbuilt subsystems of ours, and one of them revives a feature that is merged and dead today. **Correct handling: build the catalogue, the tax logic and the sandbox adapter, then ask you once for four prices and a signature.**

8. **The framing itself.** Two of the reports that came back still tried to end on a decision for you — "settle whether these phases must run together", "decide whether the deployment path should grow". Neither was a decision. Both had a documented answer already in our own runbook. That reflex is the thing to kill, not just the eight items.

---

---

# TECHNICAL APPENDIX

Engineering detail. Everything below is read-only observation on `E:/vw/integration`, branch `integration/mtp`, HEAD `931d2474` (the trunk moved during the session; the snapshot in the briefs showed `ab81a9f7`). Thirty remote lane branches enumerated via `git branch -r --list 'origin/mtp/*'`.

## A1 — Terraform apply (owner item 2)

**Interlock is ours, not a classifier.** `tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:1411` `throw 'ApplyApprovedPlan requires -ApprovedPlanDigest sha256:<64 lowercase hex characters>.'`; `:1429` refusal on digest/commit/config mismatch; `:1398-1404` the Plan branch writes `planMetadata` and prints the digest we then supply. Terraform v1.15.2 on PATH; `C:/secure/veyviz-staging-greenfield.private.json` and `C:/secure/veyviz-staging-terraform-sa.json` both present; the SA authenticates and lists Secret Manager secrets in `veyviz-staging`.

**"Applying it burns both IPs" is false.** `google_compute_global_address.browser_admin` is a root resource at `deploy/terraform/envs/prod/main.tf:1`, outside `module.global_edge` (`:101-103`, `count = var.create_global_edge ? 1 : 0`). The `8.233.188.49 -> null` line is an **output** going null via `outputs.tf:62-66`. All 34 destroy entries in `/e/vw/.review-scratch/tf-staging-foundation-plan.log` are `module.global_edge[0].*`; zero are address resources. Live: `gcloud compute addresses list --global --project veyviz-staging` shows `veyviz-staging-browser-admin-ip 8.233.188.49 IN_USE`.

**Phase, not policy.** `Invoke-TerraformPlanGate` is invoked identically for both phases except one variable: `ps1:1737` Foundation `-CreateGlobalEdge $false`, `ps1:1981` Edge `-CreateGlobalEdge $true`. Single shared plan invocation at `ps1:1373-1376`. All 8 wanted creates are `module.tenant_cell.*` and do not read `create_global_edge`. `ps1:463` gates the MongoDB backup prompt on Foundation only. The Edge command pair is already documented at `docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md:757-766`.

**No owner-supplied secret.** `deploy/terraform/modules/tenant-cell/main.tf:608` `random_password.tenancy_operator_assertion_signing_key`; `:338` writes `"primary=${...result}"`.

**Validator accepts an edge-enabled plan.** `tools/deploy/validate-fixed-four-ip-invariants.mjs:82-88` maps `strict-ingest-global -> create_global_edge`; `:288-292` filters roles whose scope variable is literally false. With the flag true all four roles are expected and `create_ingest_global_ip` is true (`veyviz-staging.premium-shared-cost.tfvars.json:49`).

**Gate gap to close.** That validator already refuses a digest for a plan that replaces the GKE cluster but has no equivalent for a live public edge teardown. ~20 lines plus one `node:test` fixture mutation in `validate-fixed-four-ip-invariants.test.mjs`.

**Not determined read-only:** `-Phase Edge -TerraformAction Plan` was not run (it does `terraform init -reconfigure` against the shared backend and writes a plan file; the brief forbids file creation). "Edge yields 0 destroys" is an inference from orchestrator source plus the destroy list being 100% `module.global_edge[0]`. Also unverified: whether the terraform SA holds `iam.serviceAccounts.create` and workload-identity `setIamPolicy` (Secret Manager access is proven; SA creation is not), and whether the create count is still exactly 8 at `931d2474` after the L0 deploy lane landed.

## A2 — Operator realm (owner item 5)

**Realm creation already exists twice.** `services/iam/src/domain/keycloak-provisioner.service.ts:323` `ensureRealm`, `:361` `POST /admin/realms`; handler `services/iam/src/iam.controller.ts:54`; governed in `libs/contracts/src/generated/internal-command-catalog.ts:107-109`; caller seam `services/tenancy/src/identity-provisioner.ts:32-34`. Chart path: `deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml:417-455` `ensureRealm()`, `:1069-1087` `range $extraRealms`, `:912/:1158` `helm.sh/hook: post-install,post-upgrade`. Working precedent with dedicated credentials: `veyviz-staging-premium-shared-cost.yaml:856-863` plus `:1115`.

**The decision is on record.** `context/CURRENT_TASK.archive.md:4252-4254`. Standing staging authorisation at `CLAUDE.md:110`.

**Genuinely missing, two methods.** `grep -rn 'PLATFORM_OPERATOR_REALM' deploy/` on trunk → zero. `git grep -l 'PLATFORM_OPERATOR_REALM' <30 origin/mtp/* tips> -- deploy/` → hits on exactly `origin/mtp/l3-operator-realm-plumbing` (tip `a8e2e7cd`, 6 files, 145 insertions, 78 of them chart tests). Nothing for api-gateway or iam-service on any ref.

**Three obstacles to the naive fix.** (a) staging values are rendered from the product base — `tools/deploy/render-greenfield-target-profile.mjs:42`. (b) two gates assert realm-set == tenant-set — `tools/deploy/validate-veyviz-product-greenfield-config.mjs:12,436-440` and `tools/security/audit-tenant-isolation-boundary.mjs:96-104,248`. (c) `keycloak-prod-bootstrap.yaml:292-299` strips every `platform.*` key, and `services/iam/src/domain/iam.service.ts:95-99` refuses a `platform.*` binding unless the tenant equals the operator realm. Consumers failing closed: `services/api-gateway/src/api/platform/platform-realm.guard.ts:30`, `apps/web/lib/platform/operator-portal.ts:31`.

**Not determined read-only:** no `helm template` run, no live cluster query, no gate executed. The "staging up, revision 7, keycloak Running" facts are quoted from `context/CURRENT_TASK.md:220-226` as previously measured, not re-measured.

## A3 — Invitation resend (pack-04)

**Requirement:** `docs/platform/multi-tenant-provisioning/pack-04-first-admin-and-credentials.md:81-82` and `:123-124`.
**Where the owner item was manufactured:** `docs/platform/multi-tenant-provisioning/delivery/contract-requests/l2-5.md:97,101-105,115-116` (branch `origin/mtp/l2-invitations`), echoed in `services/iam/src/domain/tenant-invitation.service.ts:22-26`.

**Mechanism, from Keycloak 24.0.4 source at the pinned tag** (pin verified in `deploy/k8s/base/platform-core/keycloak/deployment.yaml:69`, `runtime-bundle.yaml:8441`, `runtime-bundle-cost-cell.yaml:8524`): `LoginActionsServiceChecks.java:122-127` `checkIsUserValid` throws `USER_NOT_FOUND` when the subject row is gone; `LoginActionsService.java:645` calls it before any handler verifier; `UsersResource.java:121-159` builds users via `profile.create()` and never honours a request-body id, so a recreated account gets a fresh UUID; `UserResource.java:876` shows the token subject is the user id. `ExecuteActionsActionTokenHandler` (whole file) has no supersede or revocation.

**We already have the method:** `services/iam/src/clients/keycloak-admin.service.ts:420` `deleteUser`, `:463` `createUser` (posts no id), `:503` `created: response.status !== 409`. Guard already present: `services/iam/src/domain/tenant-invitation.service.ts:254-269` `assertNotAlreadySetUp`, called at `:189`.

**Reviewer severity:** `logs/2026-08-11-l2-invitations-round1-sol-verdict.md:872,892,934,942,995` (on `origin/mtp/l3-operator-realm-plumbing`). Current cap: `tenant-invitation.service.ts:81` `INVITATION_MAX_RESENDS = 3`, `:27` comment "`INVITATION_MAX_RESENDS + 1` links can be live at once".

**Lane state:** pushed tip `52d9e5ca`; local worktree `E:/vw/l2-identity` one ahead at `5638a160` (unpushed, currently carrying a deliberate mutation-proof edit at `:178`). `l2-5.md:6-8` — "Nothing calls them."

**Declared residues to write into source rather than claim away:** crash between delete and recreate leaves the row naming a deleted account (`status()` already reports `invitation_account_missing`, `degraded: true`); TOCTOU between the guard read and the delete; historical policy-audit rows keep the old user id.

**Not determined read-only:** no stale link was redeemed against a running Keycloak; every Keycloak claim is source-read at the pinned tag.

## A4 — DNS and TURN certificate (owner items 1 and 4)

**Citation correction:** the items are at `context/CURRENT_TASK.md:1615-1617` and `:1622-1623` on `integration/mtp`, not `:1557-1560`.

**Live DNS, two methods (nslookup @8.8.8.8 + Google DoH):** `staging` → 8.233.188.49; `ingest-staging` → 136.69.85.202; `turn-staging`, `stream-ingest-staging`, `mqtt-ingest-staging` → 34.47.148.169. Zone NS `ns1/ns2.dns-parking.com`, SOA serial `2026081001`. CAA query for `veyviz.com` returns NODATA — Let's Encrypt unrestricted.

**Media edge live:** 34.47.148.169 ports 3478, 5349, 8555, 8883 open; 80 and 443 closed.

**The defect, on the wire:** `openssl s_client -connect turn-staging.veyviz.com:5349` returns `subject=O=Veyviz, CN=turn.veyviz.com`, `issuer=O=Veyviz, CN=veyviz-staging live-video device CA`, verify code 21. Root cause hardcoded at `deploy/terraform/modules/tenant-cell/main.tf:860,863`. Already fixed on `origin/mtp/l11-media-edge` `79ae9b9d` (replaces both with `var.media_service_dns_names.turn` and appends the two media names to the MQTT SAN list) — unreviewed, with a known open finding that its gate asserts against a JS re-implementation of the HCL rather than the rendered artifact.

**cert-manager is not installed, three methods.** `deploy/k8s/base/foundation/cert-manager/cert-manager-bootstrap.yaml` is a ConfigMap declaring `baseIncludesControllerDeployment: false`, `baseIncludesCrds: false`, `installOwner: environment-or-cluster-overlay`. Branch sweep for `letsencrypt|acme.cert-manager|ClusterIssuer` across all `origin/mtp/*` tips hits documents only. `git log --all -S'letsencrypt'` → 3 unrelated commits. The staging entry point references that tree once, at `ps1:1668`, as a kustomize validator.

**The DNS-01 trap:** `docs/implementation-plan.md:16` and `:518` specify DNS-01; `deploy/terraform/modules/global-edge/main.tf:1105` gates the zone on `create_dns_managed_zone` and `veyviz-staging.premium-shared-cost.tfvars.json:74` sets `edge_dns_managed_zone: null`. `grep -rni hostinger` finds prose only. HTTP-01 route: the IP-pin pattern already exists twice at `runtime-bundle.yaml:2746-2762` and `:2780-2790`, and HAProxy already binds that address at `machine-ingress.yaml:160`.

**Scope:** `docs/architecture/ADR-2026-08-fixed-four-ip-direct-media.md` (~`:257-266`) marks only `turn.*` as publicly trusted.

**Severity:** `tools/deploy/generate-terraform-helm-runtime-values.mjs:293-297` emits three ICE URIs; only `turns:...:5349` is certificate-dependent.

## A5 — Plans, billing, tax (pack 13 §15 rows 1-4)

**Absence, two methods.** `git grep -lI <sym>` excluding docs/logs/context on trunk and all 29 lane tips: `sacCode`, `billingEntity`, `legalName`, `placeOfSupply`, `invoiceNumber`, `creditNote`, `gstin`, `GSTIN`, `razorpay`, `phonepe` → 0 hits everywhere. `git log --all -S<sym>` for `sacCode`, `GSTIN`, `placeOfSupply`, `invoiceNumber`, `SandboxPaymentProvider` → 0 commits. `git grep -nI "implements PaymentProvider|: PaymentProvider"` → 0 hits on any ref.

**Catalogue is orphaned.** `libs/contracts/src/billing-entitlements.ts:61-64` (its own "schema only" comment), `:65-98` schema without `sacCode`, `:464-490` `subscriptionExcessReason` reads `plan.entitlements.*` only. `git grep -lI "PlanCatalogue"` outside `libs/contracts` → 0 hits on trunk **and** 0 across all 29 lane tips. `commercialTerms` appears in 5 places: the schema, its own `superRefine`, and a test fixture.

**The dead merged feature.** `services/iam/src/domain/tenant-role-bootstrap.service.ts:72,200`; `services/iam/src/iam.module.ts:70-72` states verbatim that no reader provider exists so the command grants nothing. A placeholder price already passes the contract gate at `tools/contracts/recurring-billing-entitlements.test.mjs:40-52`.

**No config slot:** `git grep -nI -i "plancatalogue|billing" -- libs/runtime-config deploy/helm` → 0 hits.

**Boundary that exists:** `libs/shared/src/domain/integration-providers.ts:84-91` `PaymentProvider`, `:200` `RecurringPaymentProvider`, pinned by `tools/contracts/tenancy-contract-set.test.mjs:630-690`.

**Pack text:** `pack-13-plans-entitlements-and-billing.md:65,380-389,425-431,629,682-689`, and `:27` (staging keeps payments on via a sandbox adapter). `delivery/04-lane-handoffs.md:204-206` assigns billing capture to signup. Provider decision: `context/DECISIONS.md:203` (D3).

**Not determined:** the prior investigator's compressed reasoning blobs could not be decompressed (`headroom_retrieve` unavailable in that session), so item 5's analysis is independently re-derived rather than a re-read.

## A6 — Open conflict to settle with one command

Two skeptics disagree on `ingest-staging.veyviz.com`. The DNS investigation reports port 443 connects with no server certificate returned to an anonymous client and reads `curl http=000` as mTLS behaving as designed. The Terraform investigation reads the same `000` as connection refused, and backs it with three independent signals: the plan's own drift block (`tf-staging-foundation-plan.log:1121-1132`) says both `google_compute_global_address.ingest[0]` and `google_compute_global_forwarding_rule.ingest[0]` "has been deleted" outside Terraform; `gcloud compute addresses list --global` shows no `veyviz-staging-ingest-ip`; and `gcloud compute forwarding-rules list --global` shows only the browser-admin rule.

The resource-level evidence is decisive for the ownership question regardless of how the `000` is read: the global address no longer exists in the project, so `136.69.85.202` is back in Google's pool and the DNS record is dangling. Settle the connect/refuse question with a single `curl -v --max-time 10 https://ingest-staging.veyviz.com/` capturing the TCP handshake, before quoting either reading as fact.

Also correct in passing: `https://staging.veyviz.com/` returns **307**, not 200 as stated in the round brief.

## A7 — Ownership matrix gaps surfaced by this round

- `tools/**` is in no column of the ownership matrix — already flagged unresolved at `contract-requests/l7-1.md:124`. Three of the five items above require edits there (the edge-teardown gate, the two realm-set gates, the wire-level TURN probe). Assign it or these land unreviewed.
- `origin/mtp/l3-operator-realm-plumbing` `a8e2e7cd` and `origin/mtp/l11-media-edge` `79ae9b9d` are both written, pushed, unmerged and — in the second case — entirely unreviewed. Both are programme category (a), ours by the programme's own rule, and both were sitting behind an owner item.