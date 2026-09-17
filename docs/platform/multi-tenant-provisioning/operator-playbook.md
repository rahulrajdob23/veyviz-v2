# The Veyviz Operator Playbook — how the owner runs the product, click by click

**Written 2026-08-11 for the product owner. Plain language on purpose.**
This document is BOTH the owner's manual AND the acceptance script for every operator
screen: when a lane (L2/L3/L7/L8) ships a screen, the matching scenario below must be
walkable exactly as written, every state included, or the screen is not done. Update the
scenario in the same PR that changes the flow.

Every step is tagged:

- **TODAY** — works right now (or the moment the operator console is switched on).
- **SOON** — built or in review, lands with the current work.
- **LATER** — planned in a pack, not yet started.

Where you start, always: **the Operator Console** — sign in with your operator account
(the separate operator sign-in, never a customer login) → **Platform → Tenants**. That
page is your world: every customer, their state, their health.

---

## 1. A new customer calls — "set me up" (the phone-order path)

1. Console → Tenants → **Create customer**. **SOON** (route merged; screen with L3)
2. Type: business name, workspace address (where their staff sign in — filled in for you
   from the business name, change it if you want), plan (**Starter** or **Business**),
   region, first admin's email, and an optional one-line note. Click **Create**. The
   customer appears as _Draft_.
   **Monthly only today, and that is the product, not the screen.** The create request
   carries a plan id and nothing else, and both seeded plans are monthly. A yearly choice
   appears here only once yearly entries exist in the plan catalogue AND the request
   carries the term — neither exists yet (see § 11 and pack 13 § 3).
3. Open them → click **Approve**. **SOON** (approval command merged; needs the signing
   key deployed)
4. Watch the progress timeline fill: identity → roles → placement → publish → verify →
   _Active_. Ten minutes or less. If a step parks, it says WHY in words (see § 13).
5. The first admin gets their invitation email automatically. **LATER** (invitations —
   pack 04, next big block)
6. Money, until self-serve billing lands: send them a **Razorpay payment link** on
   WhatsApp yourself → when it's paid, Billing → **Record payment**. **LATER** (pack 13
   WI-24; until then your accountant's ledger is the record)

## 2. Give someone a free trial or a sponsored year

1. Tenants → the customer → **Billing → Grants → New grant**.
2. Pick kind (_trial_ / _sponsored_ / _partner_ / _contributor_), the plan they get, and
   the **end date — mandatory, the form will not accept forever**. Write the reason in
   one sentence; the customer will see it.
3. Save. The customer's app shows "Sponsored until 1 Mar 2027". You and they both get
   warned 30/7/1 days before it ends. **LATER** (pack 13 § 7)

## 3. Customer calls: "my app stopped working" (usually: payment failed)

1. Tenants → the customer → **Billing**. The banner tells you instantly:
   _Day 2 of 3 — grace_ or _Stopped — payment failed on <date>_.
2. Say: "pay the link and you're back in under a minute." Payment lands → everything
   reactivates itself, ≤60s for logins, ≤2min for cameras. **LATER** (pack 13 ladder)
3. Big customer paying by bank transfer instead: Billing → **Record offline payment** →
   enter the UTR/reference → _Active_. **LATER** (WI-24)
4. If Billing says _Active_ and the app is still broken → it's not money; go to § 4.

## 4. Customer calls: "no video" / cameras dark

1. You usually know first: the **cameras-offline alarm** fires per site when too many go
   dark for an hour. **TODAY — already built and live**
2. Tenants → customer → **Sites** → the site → camera list shows who's dark and since
   when. **TODAY** (existing product screens)
3. Box offline (all cameras at one site dark) → their internet or power. The first-run
   checklist page shows which of the 8 steps is failing. **LATER** (pack 11)
4. One camera dark → its feed or its cable. Their electrician, not your problem.

## 5. Suspend a customer for abuse (not money)

1. Tenants → customer → **Actions → Suspend** → type the reason → confirm.
2. Within a minute: every login dies, every phone session dies; within two: their
   cameras' boxes are refused at the door (certificates are NOT revoked — reactivation
   needs no engineer visit). **SOON** (pack 06 machinery, states merged)
3. Undo: same place, **Reactivate**. Different button, different record from a payment
   stop — auditors and customers see the difference.

## 6. Customer asks for help INSIDE their account

Never log in as them. Instead:

1. Tenants → customer → **Support access → Request**. Says who, why, how long (default
   short). **LATER** (pack 05 — designed, with approval rules you set in D6)
2. Access is time-boxed, badge-visible to the customer, every click audited. When the
   timer ends, access ends itself.

## 7. Refund a payment

1. Billing → the payment row → **Refund** → amount → confirm.
2. A **credit note** is created automatically against the original invoice (GST law —
   never edit an invoice). Money returns through the same provider. **LATER** (pack 13)

## 8. "I forgot my password" (their staff, or their admin)

1. They click **Forgot password** on the sign-in screen themselves — email link, done.
   **LATER** (added to pack 04 after the gap was caught)
2. You can also push one: Tenants → customer → Users → the user → **Send reset link**.
3. Until built: this is a you-problem — there is NO reset path today. Known gap, queued.

## 9. Customer is leaving

1. Tenants → customer → **Actions → Export data** → job runs → signed download link
   (their alerts, settings, users, recordings index). Works even if suspended. **LATER**
   (added to pack 06)
2. Then **Actions → Delete** → the retention flow: frozen first, held for the legal
   window, purged with approval. A legal hold always beats deletion. **LATER** (pack 06)

## 10. "Is Veyviz down?"

1. The **status page** answers it publicly — app / video / alerts rows, fed by real
   probes, physically unable to show a false green. **LATER** (added to pack 10)
2. Until then: your monitoring console, and § 13's health rows per customer.

## 11. Change a customer's plan

1. Billing → **Change plan**. Upgrade: applies now, charge prorated. Downgrade: applies
   at period end. **LATER** (pack 13 § 3)
2. If they're using more than the new plan allows (14 cameras, downgrading to 10), the
   form refuses AND SAYS WHY — it never accepts silently and cuts cameras later.

## 12. Invoices & the taxman

1. Billing → **Invoices**: every invoice, sequential numbers per financial year,
   immutable, credit notes beside them. Offline payments show against their invoice.
   **LATER** (pack 13 § 9; CA signs the format before the first real one)

## 13. A creation is stuck / a customer shows "provisioning" too long

1. The timeline names the exact step and the reason in words — e.g. _"Waiting:
   deployment is missing its cell identifier — resumes itself when configured."_
   **A tenant parked on missing configuration must NEVER show as a plain spinning
   "provisioning"** — the list shows _Waiting (needs operator attention)_ as its own
   state. **SOON** (engine merged; the honest list state is an explicit L3 requirement
   from a review finding — the job record already knows the truth, the screen must show it)
2. Fix the named thing → it resumes alone. No database surgery, ever.
3. **Today this works for a customer you created in the tab you are still looking at, and
   the screen tells you when it does not.** There is no way yet to get from a customer to
   their setup record, so if you reload, come back tomorrow, or look at a customer someone
   else created, the row says _"Setup progress is not shown for this customer"_ and warns
   you that the status alone does not mean the setup is moving. Treat that sentence as
   "ask" — it is not a healthy customer, it is an unread one. Closing it needs one field
   from L1 (`delivery/contract-requests/l3-2.md`).
4. If a step is running that this screen has no name for, it says so rather than showing
   you an internal step id.
5. **Straight after you create a customer the row says the setup is being read and
   nothing has come back yet.** That is not the "not shown" sentence above — that one
   means this screen cannot follow them at all. This one means it is following them and
   the first answer is still on its way; it turns into a real step within seconds.
6. A single reading of the setup is allowed to take ten seconds and no longer. If it
   takes longer it counts as a failed read, and three failed reads in a row stop the
   screen asking and hand you **Check again**. While a read is out that button is greyed
   out — pressing it repeatedly cannot help and only adds load to whatever is already
   struggling.

## 14. Suspected breach / security incident

1. Follow the **incident runbook** (pack 10 — LATER): freeze the affected tenant
   (§ 5's suspend, reason "security"), preserve everything (legal hold — nothing deletes),
   revoke the specific device certificate only if a DEVICE is compromised (deletion/
   compromise are the only revocation reasons — never billing), notify per the runbook's
   who/what/when.
2. Every action you take is already in the audit trail — that's your evidence timeline.

---

## The rules under all of it (so the screens never lie to you)

- A screen may show **working / refused-with-reason / unknown** — never a false "fine".
- Suspend for money and suspend for abuse are different states, messages, and undo paths.
- Nothing a billing state does ever deletes footage or requires re-installing a box.
- Every grant has an end date. Every override has a name and a reason attached, visible.
- If you can't do something in this playbook by clicking, and it says TODAY or SOON —
  that's a bug in the product, not in you. Report the section number.
