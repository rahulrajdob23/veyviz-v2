# Out-of-band infrastructure record — `veyviz-staging`

Things that were fixed **by hand** in `veyviz-staging` and that a future
Terraform run could silently undo. Each entry says what the live object is, what
now declares it, and what is still owed.

Everything below was measured against the live project with the operator
credential `staging-admin-55@veyviz-staging.iam.gserviceaccount.com`. **Each
section carries its own measurement date and there is no single one for the
page** — sections 1, 5 and 6 were measured on **2026-08-14**, the rest on
**2026-08-13**. A blanket date at the top is how a page keeps looking current
while half of it has gone stale; section 1 went false in under three hours.
Enumerations were taken through `rtk proxy` so the output is untrimmed — a
trimmed enumeration reads exactly like an absence and has already produced one
false report in this program.

`veyviz-staging` is the only environment.

---

## 1. Firebase and the push identity — **in this project, and now declared**

### What is actually there — measured 2026-08-14

Four objects, all created by hand, all previously declared nowhere:

| object            | live value                                                    | how it was read                                                              |
| ----------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Firebase project  | `projects/veyviz-staging`, `state: ACTIVE`                    | `GET firebase.googleapis.com/v1beta1/projects/veyviz-staging`                |
| Android app       | `ai.veyviz.mobile.v1`, display name `Veyviz Mobile (staging)` | `GET …/projects/veyviz-staging/androidApps`                                  |
| push sender       | `eas-fcm-push@veyviz-staging.iam.gserviceaccount.com`         | `gcloud iam service-accounts describe` → display name `EAS FCM push sender`  |
| its FCM authority | `roles/firebasecloudmessaging.admin` bound to that account    | `gcloud projects get-iam-policy veyviz-staging --flatten=bindings[].members` |

`gcloud iam service-accounts list --project veyviz-staging` returns **53**
accounts and `eas-fcm-push` is one of them. The project IAM policy flattens to
**40** bindings and `roles/firebasecloudmessaging.admin` is one of them.

### ~~The object is not in this project~~ — struck 2026-08-14, and this is the third correction on this page

This section previously said, over three measurements, that no `eas-fcm-push`
account existed in `veyviz-staging`, that the FCM identity lived in a separate
Firebase project, and that adopting it was blocked on the owner granting this
credential read access to that other project. **All three are now false**, and the
owner action they generated is withdrawn.

**They were true when they were written.** The audit log says exactly when they
stopped being true — all four objects were created inside three minutes:

```
2026-08-13T19:05:38Z  FirebaseProjectService.AddFirebase        projects/veyviz-staging
2026-08-13T19:06:19Z  AndroidAppService.CreateAndroidApp        projects/veyviz-staging
2026-08-13T19:07:31Z  google.iam.admin.v1.CreateServiceAccount  projects/veyviz-staging
2026-08-13T19:08:16Z  google.iam.admin.v1.CreateServiceAccountKey
```

all as `staging-admin-55@veyviz-staging.iam.gserviceaccount.com`. The commit that
first wrote "the account is not in this project" is timestamped
**2026-08-13T16:38:03Z** — two hours and twenty-seven minutes earlier — and the
last commit hardening that claim landed at **2026-08-13T18:52:44Z**, **twelve
minutes and fifty-four seconds** before the first of those four API calls.

**That is the transferable lesson, and it is worth more than the correction.**
A record of _live state_ is stale from the moment anyone acts, and the person most
likely to act on it is the person who just read it. Everything on this page that
says "measured" is a measurement with a timestamp on it, not a standing fact.
Where it matters, the check belongs in a gate that re-reads the live thing — which
is why section 6 exists — and where a claim is load-bearing, name the date and
the command, so the next reader can re-run it in one paste instead of trusting it.
This page has now been wrong three times: the two corrections in the closing
statement, and this one.

### There may be two senders — and the owner has ruled which one counts

**Ruled 2026-08-14: `veyviz-staging` is the canonical Firebase project and the
canonical FCM sender.** That is recorded here beside the ambiguity so the next
person does not re-derive it. The ambiguity itself is real and is written out
below, because a ruling settles which one we build on; it does not by itself make
the other one stop existing on somebody's phone.

The task log records a push key the owner supplied whose `project_id` is a
**different** Firebase project, `veyviz-staging-2b36b`. That project still cannot
be read from here — `gcloud projects describe` was re-run on 2026-08-14 and still
returns `The caller does not have permission`, and this credential's
`gcloud projects list` still returns exactly one project.

So both may exist, and **nothing in this repository decides which one a phone
registers against**. The `google-services.json` embedded at build time does, and
that file is supplied out of band through `GOOGLE_SERVICES_JSON`
(`apps/mobile/app.config.js`). What Terraform adopts below is the
`veyviz-staging` sender, because that is the one that exists here, can be read
here, and can be rebuilt here. **If the shipped Android config names the other
project, the adopted sender is not the one delivering pushes** — check the
`project_id` inside the config the build actually uses before believing push is
under management.

### What declares it now

`deploy/terraform/envs/prod/firebase-push-identity.tf`, with an `import` block per
resource so the apply **adopts** rather than creates.

**Corrected 2026-08-14, at the strength it is actually known.** An earlier version
of this paragraph said recreating the Android app would issue a new app id, "which
is the sender identity every installed phone is registered against", and that
pushes would silently stop. **The FCM sender ID is the project _number_
(`687844045024`), not the app id**, and it does not change when an app record is
recreated. What is known is narrower: the `google-services.json` compiled into
every installed APK carries the app id as well as the project number, and an
installed app cannot be given a new one without a new build. **Whether pushes then
stop is unproven and is not claimed.** What would settle it: read the fields in the
config the release build embeds, then send a controlled push to an install carrying
the old app id. Until then, importing rather than recreating is prudence — which is
reason enough to do it, and not reason enough to tell anyone push would break.

The three Firebase APIs it needs — `firebase`, `fcm`, `firebaseinstallations` —
are in `local.required_services` in `deploy/terraform/modules/gke-foundation`.
They were enabled by hand and by Google, never declared, so a from-scratch rebuild
of this project produced no push at all.

The file is keyed on `var.firebase_push_identity_project` (default
`veyviz-staging`) and switches itself off when this root targets any other
project, because `envs/prod` is rendered for four.

**The key is deliberately absent, and must stay absent.**
`google_service_account_key` puts the private key in Terraform state, and state is
a GCS object with a wider read audience than the key itself. The key stays a
hand-issued artifact, created under the temporary lift in section 2 and stored
wherever the consumer reads it from. The reason is written into the head of
`firebase-push-identity.tf` as well, because the person who adds the key later
will be reading that file and not this one.

**Verify by plan, never by apply.** A correct import plans **zero changes** to the
adopted resources. Any `will be updated in-place` means the declared arguments
disagree with the live object — fix the declaration, never the object.

### The gate on this entry

`tools/deploy/terraform-out-of-band-record.test.mjs` turns the prose rules above
into refusals, because prose in a runbook has never stopped anything. It is
registered in the `deploy:config:test` bundle.

**Three of its assertions were retired on 2026-08-14 with their subject, and this
paragraph exists so nobody reads the deletion as a weakening.** They were: that
this record names the push sender in the other project; that the owner's grant
command couples its project, principal and role; and that this record never says
the grant can be taken back. There is no cross-project grant any more — the
identity is in `veyviz-staging` and readable — so all three asserted the presence
of text that would now be false. **The machinery underneath them is untouched:**
`auditRevocationProse` still ships, still carries the two sanctioned sentences and
the vocabulary, and is still proven by the nine-fixture test that defeated four
earlier versions of it. It has no live subject in this file, and re-pointing it at
a future grant is a five-line change rather than a rewrite.

What replaced them is stronger than a literal: `tools/deploy/gcp-declaration-drift.test.mjs`
derives the push identity's project **from `firebase-push-identity.tf`** and fails
if this record names any other one, or carries a pasteable
`add-iam-policy-binding` against a project the adoption does not need. The record
and the import block cannot drift apart without something going red — which is the
failure this whole page has now had three times.

It refuses:

- **any `google_service_account_key` resource under `deploy/terraform/`** — the
  rule "the key is deliberately absent" was a sentence and is now a gate;
- **any unresolved `<placeholder>` in a `.tf` file, shouted or not.** The template
  above is paste-ready and still carries two. Pasted with them left in, an `import`
  block naming an object that does not exist fails **every** `terraform plan`,
  including the deploy's own plan step — a missing push identity becomes a blocked
  deploy. Two earlier versions of this rule only refused a placeholder that was
  ALL-CAPS or contained a space, which let the likeliest thing an operator actually
  types — `role = "<rolename>"` — through. It now refuses **every** bracket token,
  and the legitimate ones are handled by exempting the one place they live rather
  than by describing them: every `<…>` under `deploy/terraform` sits inside a
  `description` string (`pvc-<uuid>`, `veyviz-<environment>-<tier>`,
  `projects/<p>/notificationChannels/<id>` and six more), so `description` values
  are blanked before the scan. The exemption stops at that string's closing quote;
- **key material in this record** — a PEM private-key block, a `"private_key"`
  JSON field, an `AIza…` browser key, or a Google downloaded-key filename. This
  file describes a credential file, so it is exactly the file most likely to
  acquire one by accident. **It already did:** the first version of that gate
  carried the real downloaded-key filename as a test fixture, 12 hex characters of
  the live `private_key_id` included, under a commit message stating the filename
  had deliberately not been committed. A refusal gate's own fixtures are the one
  place a forbidden value survives review by looking like it belongs;
- ~~**a grant command whose project, principal and role have drifted apart**~~ and
  ~~**this entry telling anyone the grant can be taken back**~~ — retired
  2026-08-14 with the grant itself, per the paragraph above. What they were
  defending is still worth reading, because the same trap will recur the next time
  this file carries an owner command. The grant rule asserted project, principal
  and role as **one** match rather than three substrings, after widening only the
  role in the command left the correct role standing in the prose beside it and the
  gate stayed green on a widened grant. The taking-it-back rule stopped trying to
  parse English after two versions were beaten — by a negated sentence that
  reverses its own meaning, and by one that avoids the verb entirely — and instead
  required every word from a small vocabulary to fall inside one of two exact
  sanctioned sentences. **Its stated ceiling stands as written:** a paraphrase using
  none of those words passes; what is covered is the pasteable shape.

**Stated ceilings, corrected twice — both times by a review, both times because a
sentence here was wrong rather than merely incomplete.** The first version claimed
the gate deliberately did not strip HCL comments, reasoning that stripping "could
only" weaken a refusal. That hid a real bypass:
`resource /* x */ "google_service_account_key" "k" {}` is valid HCL, and a matcher
requiring `resource` to be followed by whitespace walks straight past it on raw
text. Stripping **joins** those tokens, so it strengthens this rule and weakens
none — a comment cannot satisfy an assertion that something is absent. The gate now
strips, sharing one stripper with the T4-7 gate rather than growing a second copy.

The second correction is in that shared stripper. It collapsed a block comment to
nothing, which only joins tokens when the author left a space beside the comment.
Terraform reads a block comment as whitespace itself, so
`resource/*x*/"google_service_account_key" "k" {}` parses — `terraform fmt`
rewrites it to the plain declaration — and stripping it to nothing produced
`resource"google_service_account_key"`, which the adjacency matcher walks past
again. A block comment now collapses to **one space** plus its own newlines.

### Closing statement — this gate is finished, and here is exactly what it does not do

**This gate refuses pasteable shapes. It does not attempt to parse English, and it
does not attempt to parse HCL.** Five review rounds went into it and every round
found something; the lane is closed deliberately rather than because the findings
stopped. What follows is the complete list of what is still open, each labelled by
**how it is known** — because two ceilings previously written here were reasoned
rather than measured, and one of those two stated the failure direction backwards.
A ceiling in a source file is load-bearing: the next person treats it as proven.

Everything below marked **measured** was run against the shipped code and the
number in brackets is what came back.

| residual hole                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | how known                                             |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| A placeholder inside a `variable` or `output` `description` is exempt and invisible. That is the trade the exemption buys.                                                                                                                                                                                                                                                                                                                                                                    | **measured** — by construction                        |
| A `description` written as a **heredoc** is not exempt, so a bracket token in one false-reds. **Three** heredoc descriptions exist in the tree, none carrying one — re-counted 2026-08-14, because this row said "one" and two more arrived the same day.                                                                                                                                                                                                                                     | **measured** [1 violation]                            |
| A comment marker inside a heredoc deletes the rest of that line before the scan runs, so a placeholder after a `//` or `#` is invisible. **OPEN, deliberately.** It was closed for four review rounds and reverted on 2026-08-14, because the shared stripper feeds the T4-7 cleanup gate and three of those rounds left THAT gate looser. The counterexamples are kept as `todo` fixtures at the end of this gate's test file — see the residual under section 3, which is the full account. | **measured** — five `todo` fixtures, all uncaught     |
| An **unspaced comparison** — `count = var.x<var.y && var.z>var.w` — false-reds as a bracket token. `terraform fmt` spaces those operators, so formatted code is safe.                                                                                                                                                                                                                                                                                                                         | **measured** [1 violation]                            |
| A placeholder written in another notation — `${ROLE}`, `{{ROLE}}`, a bare `TODO` — is not caught.                                                                                                                                                                                                                                                                                                                                                                                             | **measured** [0 violations]                           |
| A **resolved but wrong** value passes. Putting `roles/owner` where the real role belongs is silent.                                                                                                                                                                                                                                                                                                                                                                                           | **measured** [0 violations]                           |
| A key-id fragment **one hex character shorter** than the declared minimum passes, as does any filename not shaped `<project>-<hex>.json`.                                                                                                                                                                                                                                                                                                                                                     | **measured** [0 violations]                           |
| A sentence saying a grant can be taken back **using none of the vocabulary** passes — "take the binding back", "drop the role", "let it lapse". The rule now runs against fixtures only; there is no grant in this file for it to guard.                                                                                                                                                                                                                                                      | **measured** — mutation 16 is GREEN on purpose        |
| A **nested block header written above the description** inside a `variable` — `validation { … }` before `description` — takes ownership and the exemption is lost, so a naming convention there false-reds. Below the description it has no effect. No `variable` in the tree is written that way.                                                                                                                                                                                            | **measured** [1 violation, and 0 the other way round] |
| Nothing outside `deploy/terraform/**` and this file is scanned, and nothing here contacts Google, so it cannot confirm the account exists.                                                                                                                                                                                                                                                                                                                                                    | by construction                                       |

**What it does cover, and this is the part worth trusting:** no
`google_service_account_key` resource anywhere under `deploy/terraform`, however
it is written — including with block comments jammed against the tokens; no
`<…>` placeholder outside variable and output documentation, shouted or quiet,
**including where the owning block header is indented or prefixed by a comment**;
and no key material in this file, proven at the boundary its own pattern declares.
The two clauses that used to follow — the owner's grant command asserted as one
string, and the permanence claim that could not be reversed — went with the grant
on 2026-08-14 and are struck above rather than silently dropped.

That indented-or-comment-prefixed clause is not decoration. Until the final round
this file claimed the broader sentence without it, **and the claim was false**: a
resource written `/*x*/resource "images" {` strips to ` resource "images" {`, one
space short of column zero, so the scan missed the header, the preceding
`variable` block stayed the owner, and that resource's provider-managed
`description` was wrongly exempted. Measured at **0 violations** where a
column-zero header gave 1.

**The most useful thing in this file, for whoever reads it next: that gap was
created by two corrections that were each individually right.** One round made the
comment stripper collapse a block comment to a **space**, so a comment jammed
against a token could not hide a declaration. A later round anchored the block
scan at **column zero**, so a heredoc could not fabricate a header. Neither was
wrong. Their intersection — the space that one deliberately adds landing where the
other demands nothing — was a fail-open that neither round's tests could see,
because each was tested against the problem it was solving. **A five-round gate
does not converge just because every round closed its own finding.** Check the
seams between fixes, not only the fixes.

**Three claims previously in this file were wrong and are recorded rather than
quietly fixed.** The first said the block scan "false-reds loudly rather than
failing open" for an indented closing brace — it failed **open**, measured at 0
violations on the exact case, and that is the most damaging kind of error a record
can carry. The second said "any part of speech fails" of the vocabulary, which in
fact matched only the verb and one adjective — **and this file already contained a
noun form it did not match**, outside both sanctioned sentences, at the moment the
claim was written. The words themselves cannot be reproduced here, for the reason
this whole rule exists. The third is the coverage sentence above. All three are
closed and all three are pinned by mutations.

**24 mutations backed this entry when it was written: 23 red, 1 green by design
(the paraphrase ceiling above), control green either side.** That number is left
as the historical measurement rather than restated: three assertions were retired
on 2026-08-14 with the grant they guarded, and the count has **not** been
re-derived against the smaller gate. The replacement coverage carries its own
proof — ten mutations, all red, control green — in
`tools/deploy/gcp-declaration-drift.test.mjs`. Do not quote 24 as current.

---

## 2. The service-account-key org policy lift — **still open, not restored**

Creating a key for a push identity requires lifting
`constraints/iam.disableServiceAccountKeyCreation`. That lift is temporary by
intent and **must not be codified in Terraform** — a standing exception in code
is an exception nobody ever closes.

### Measured state — the lift is still in place

```
$ gcloud resource-manager org-policies describe \
    constraints/iam.disableServiceAccountKeyCreation --project veyviz-staging
booleanPolicy: {}
constraint: constraints/iam.disableServiceAccountKeyCreation
etag: CN62vNMGELjH3NMC
updateTime: '2026-08-02T10:26:38.712451Z'
```

`booleanPolicy: {}` has **no `enforced: true`**, so key creation is **permitted**
on this project, and has been since 2026-08-02. The lift was never restored.

**This is not theoretical any more, and the measurement is the point rather than
the blame.** A downloadable key was created at **2026-08-13T19:08:16Z**, for the
push sender in section 1, as
`staging-admin-55@veyviz-staging.iam.gserviceaccount.com` — i.e. by an agent
working in this repository, not by the owner. It was possible **only** because the
constraint has been unenforced since 2026-08-02. That is the finding: a key
existed that the policy was meant to make impossible, for eleven days, and nothing
noticed. Read from the audit log, not inferred:

```bash
gcloud logging read 'protoPayload.methodName:"CreateServiceAccountKey"' \
  --project veyviz-staging --freshness=7d \
  --format="value(timestamp,protoPayload.authenticationInfo.principalEmail)"
```

Re-enforcing the constraint is refused for every credential on this host — it is
administered at organization `786255455874`, which no account here can see — so
the restore is an owner action in the Cloud Console. Step 7 of the procedure
below, listing the keys and deleting the ones nobody just issued, is the half that
can be done from here.

A second override exists on the managed equivalent,
`constraints/iam.managed.disableServiceAccountKeyCreation`. Its value could
**not** be read: `gcloud org-policies describe` fails with
`PERMISSION_DENIED: Organization Policy API has not been used in project
687844045024 before or it is disabled`. Enabling an API is a project mutation and
was not taken here. **Its state is unknown, not benign.**

### The procedure, so it is repeated deliberately

Run it as a closed loop. Do not start step 2 until step 1 has printed the
policy you are going to put back.

1. **Record the current policy** so the restore is a restore and not a guess:
   ```bash
   gcloud resource-manager org-policies describe \
     constraints/iam.disableServiceAccountKeyCreation \
     --project veyviz-staging --format=yaml > /tmp/sa-key-policy.before.yaml
   ```
2. **Lift it**, at the narrowest scope that works — the project, never the org:
   ```bash
   gcloud resource-manager org-policies disable-enforce \
     constraints/iam.disableServiceAccountKeyCreation --project veyviz-staging
   ```
3. **Create the one key you came for**, and nothing else:
   ```bash
   gcloud iam service-accounts keys create <path> \
     --iam-account <account>@veyviz-staging.iam.gserviceaccount.com
   ```
4. **Move the key to its consumer immediately** and delete the local copy. It
   does not go in the repository, in a chat message, or in a terminal that keeps
   scrollback.
5. **Restore enforcement in the same sitting** — not "later", not next session:
   ```bash
   gcloud resource-manager org-policies enable-enforce \
     constraints/iam.disableServiceAccountKeyCreation --project veyviz-staging
   ```
6. **Prove the restore**, by reading it back rather than trusting the exit code:
   ```bash
   gcloud resource-manager org-policies describe \
     constraints/iam.disableServiceAccountKeyCreation --project veyviz-staging
   # must now print: booleanPolicy: {enforced: true}
   ```
7. **List the keys that now exist** and delete any that are not the one you just
   issued:
   ```bash
   gcloud iam service-accounts keys list \
     --iam-account <account>@veyviz-staging.iam.gserviceaccount.com \
     --managed-by=user
   ```

**Step 6 is the step that was skipped on 2026-08-02.** The lift is still open as
of 2026-08-13.

---

## 3. T4-7 — the image cleanup policy that deleted a live image

### What broke

The Artifact Registry repository `veyviz` carried two cleanup policies set out of
band, declared in no Terraform anywhere:

| policy                   | effect                                                                              |
| ------------------------ | ----------------------------------------------------------------------------------- |
| `delete-old`             | DELETE anything `olderThan: 172800s` (48h) with **`tagState: ANY`** — tagged or not |
| `recent-versions-retain` | KEEP only the **2** most recent versions per package                                |

A deploy failed with `MANIFEST_UNKNOWN` on
`asia-south1-docker.pkg.dev/veyviz-staging/veyviz/mediamtx@sha256:dabf100a…`,
an image its own mirror step had pushed 40 minutes earlier.

Two mechanisms combined, and neither is obvious on its own:

- **Mirrored third-party images are byte-identical every run.** Artifact Registry
  dedupes them, so their `createTime` never refreshes. A mirror "pushed" today
  can already be older than 48 hours, and `tagState: ANY` then deletes it.
- **The deploy's own signing step writes newer versions into the same package** —
  attestation, signature, SBOM — which took both `keepCount: 2` protected slots
  and let the image itself fall through to the delete rule.

First-party images were immune by accident: their content changes every commit,
so they get fresh digests and fresh clocks.

### What is declared now

The live repository was repaired by hand through the REST API. That repair is now
the declared truth in
`deploy/terraform/modules/gke-foundation/main.tf`, on
`google_artifact_registry_repository.images`:

| policy                   | declared                                                       |
| ------------------------ | -------------------------------------------------------------- |
| `delete-untagged`        | DELETE, **`tag_state = "UNTAGGED"`**, `older_than = "172800s"` |
| `recent-versions-retain` | KEEP, `keep_count = 5`                                         |

Two rules carry the fix:

- **No policy can reach a TAGGED image.** A deploy tags every image it intends to
  use, so tagging is the signal "something references this".
- **`keep_count` is above the signing artifact count.** Measured on the `mediamtx`
  package, one run adds three newer versions to the package, and the `.att` and
  `.sig` artifacts are themselves **tagged** — so they are protected from the
  untagged sweep _and_ consume `keep_count` slots. `keep_count: 2` gave both slots
  to signing artifacts. `5` leaves the image its own.

**Verified by plan, and the plan was actually run — 2026-08-13.** An earlier
version of this paragraph made this same claim before anybody had run one, which
is worse than saying nothing: a record that asserts an unperformed proof reads
exactly like a record that asserts a performed one. What follows is the output.

```
$ terraform -chdir=deploy/terraform/envs/prod init -reconfigure -lockfile=readonly \
    -backend-config=backend-veyviz-staging.hcl
Terraform has been successfully initialized!

$ terraform -chdir=deploy/terraform/envs/prod plan -lock=false -input=false -no-color \
    -var-file=../../../config/tenants/veyviz-staging.premium-shared-cost.tfvars.json \
    -var=create_global_edge=true
module.foundation[0].google_artifact_registry_repository.images[0]: Refreshing state... [id=projects/veyviz-staging/locations/asia-south1/repositories/veyviz]
...
Plan: 5 to add, 0 to change, 7 to destroy.
```

916 resources were refreshed. The registry appears in the run **once** — that
refresh line — and in **no change block at all**, and the summary reports
**`0 to change`**. That settles the four things a `gcloud artifacts repositories
describe` cannot: the state really is the `veyviz-staging` backend, the address
really is `module.foundation[0].…images[0]` at count index 0, the declaration
survives the provider's own normalisation, and it plans to nothing.

**Read the rest of that summary before quoting it.** The `5 to add` and
`7 to destroy` are elsewhere and are artifacts of running the plan by hand rather
than through the deploy script:

- the 7 destroys are all `google_secret_manager_secret_version.operator_runtime[…]`,
  each annotated `is not in for_each map`, because this invocation passed **no
  operator runtime secret overrides** — the deploy supplies those from the private
  config outside the repo;
- the 5 adds are the `iam-operator-bootstrap-secret` resources a sibling lane has
  just added to the tenant-cell inputs, which have never been applied.

Neither touches the registry. **Nothing was applied**, `-lock=false` means no
state lock was taken, and `-lockfile=readonly` means the provider lock file was
not rewritten. **Rerunning it needs Application Default Credentials for
`staging-admin-55@veyviz-staging`** — the operator's own default ADC is
`cloud.admin@veyviz.com`, which is `403` on `storage.objects.list` for the
`veyviz-tfstate-veyviz-staging` bucket and cannot read the state at all.

### The gate

`tools/deploy/terraform-artifact-registry-cleanup.test.mjs` reads whatever
`cleanup_policies` blocks are declared and judges them on **what they would do**,
not on their ids or strings. It is registered in the `deploy:config:test` bundle,
so CI runs it — a test nobody runs is not a gate (T4-9). It refuses:

- a DELETE policy with `tag_state` `ANY` or `TAGGED`;
- a DELETE policy with **no `condition` block**;
- a DELETE policy whose condition **omits `tag_state`** or sets it to anything
  that is not a literal string — Artifact Registry reads an unspecified tagState
  as ANY, so an omission deletes tagged images;
- an action it does not recognise, rather than waving it through as not-a-DELETE;
- a KEEP policy retaining no more versions than one run's signing artifacts,
  **read from that policy's own body**, so appending a second smaller KEEP policy
  after a large one is caught in either order;
- a KEEP policy declaring `most_recent_versions` with no literal `keep_count`;
- **no repository-wide KEEP policy**, so the retention floor cannot pass
  vacuously on a set of package-scoped policies;
- **no cleanup policy at all**, which is the unmanaged hole this entry exists for;
- a `dynamic "cleanup_policies"` block, which the static parser cannot render and
  therefore must not silently skip;
- a **second Artifact Registry repository declared anywhere under
  `deploy/terraform`**. The audit is scoped by resource name, which is the shape
  every stale gate in this program had, so a new repository fails the gate until
  the audit is extended to cover it rather than quietly covering one of two.

It strips HCL comments before parsing, and the stripper is string-aware because
this module carries `"https://www.googleapis.com/auth/cloud-platform"` twice. A
review reproduced two green mutations against the first version, which read the
raw text: a decoy `# condition { tag_state = "UNTAGGED" }` written above the real
`condition { tag_state = "ANY" }`, and the whole fix commented out line by line.
Terraform ignores comments; a gate that reads them is reading a policy that does
not exist. Both shapes are now pinned as fixture tests.

**Known ceiling, unchanged and now deliberate: heredoc bodies are not quoted, so a
`#` or `//` inside one is stripped as a comment.** For THIS gate that is
fail-closed — it reads a declaration, and removing text either leaves the audit
stricter or unbalances a brace and throws. For the placeholder rule in section 1 it
is not, because that rule refuses a shape which can sit **inside** the removed span.
That asymmetry is written up as its own residual below, along with why closing it was
abandoned.

### THE HEREDOC RESIDUAL, AND WHY FOUR ATTEMPTS TO CLOSE IT WERE REVERTED

**What is not caught.** In the placeholder rule, an unresolved `<placeholder>` inside
a heredoc body is invisible whenever a `//` or `#` precedes it on the same line — and
a URL is the ordinary way a `//` reaches a heredoc. This repository's own
`firebase-push-identity.tf` demonstrated it. Four more shapes are uncaught for related
reasons: a CRLF terminator, a hyphenated marker, a Unicode marker, and a `KEEP` policy
written inside a heredoc satisfying this gate's retention floor. **All are pinned as
`todo` fixtures** — five in `tools/deploy/terraform-out-of-band-record.test.mjs`, one
in `tools/deploy/terraform-artifact-registry-cleanup.test.mjs` — so the
counterexamples survive without being counted as coverage.

**Why it is left open.** A heredoc-aware scanner in `hcl-source.mjs` closed it. That
module is shared with this cleanup-policy gate, and every accuracy fix to the scanner
moved where a heredoc span ended, which moved where this gate's brace counter thought
a resource closed. **Four rounds, and three of them left this gate looser than it
started** — most sharply a nested heredoc whose inner body repeats the outer marker,
where the span stopped early, a trailing `}` closed the resource, and an unsafe
`DELETE` on `tag_state = "ANY"` went unseen. Each round closed a genuine divergence
from `hclsyntax` and each round a review found another: trimmed terminators, a
nested-marker stack, Unicode identifiers, then a decomposed Unicode marker. It was not
converging.

**The risk is not symmetric, and that is what decided it.** A placeholder missed in a
heredoc costs a `terraform plan` failure later with a confusing message. A cleanup
policy missed here deletes a deploy's own images mid-run — **which has happened in
this project once, and cost a deploy**. The scanner was reverted to its `693e957b`
behaviour on 2026-08-14, and this gate is byte-identical to that baseline again.

**Stated plainly, because it is the useful part: an attempt to close a low-severity
gap made a higher-severity gate looser four times. Closing it needs a different
approach from a hand-written scanner** — a real HCL parser, or moving the placeholder
rule off raw text entirely. Do not reopen it with another regex.

This gate ends at **17 tests, 16 pass, 1 todo**, against **13** at `693e957b`. The
four added tests carry no production change: three pin behaviour this gate already
had, so they redden if a heredoc scanner is reintroduced without them, and the fourth
records the shape it does not catch.

**That is the sixth claim on this page corrected by measurement rather than review
taste, and the fourth of its exact shape:** a ceiling written from reasoning about
what a change "could only" do, believed for two rounds, and false the moment somebody
ran it. Two of the six were mine in this lane — "the change can only make this gate
stricter" and "the nested-marker residual only under-consumes, so it is noisy" — and
both were reasoned rather than run.

Three gates in this program have gone stale because they were keyed to a literal.
This one is keyed to the rule.

---

## 4. Owed: a retention rule for TAGGED run images

**Do not close this by adding a cleanup policy.** Recorded here because it is a
real cost item and because the obvious fix reintroduces the outage.

### Measured, 2026-08-13

- The project has **one** repository, `veyviz`, holding **40** packages.
- Repository size read **11,628.791 MB**, then **11,090.079 MB** about twenty
  minutes later. It is still shrinking, so the untagged sweep is working.
- The 28,919 MB figure carried in the task log is **not** what this project
  measures today. Use the numbers above.
- On the `mediamtx` package: 10 versions, of which **3 are tagged** (the image
  and its `.att` / `.sig` artifacts) and 7 untagged. The untagged 7 are the part
  that self-prunes.

So the honest statement is not "storage now grows where it previously
self-pruned". It is: **untagged garbage still self-prunes at 48 hours; tagged run
images and their signing artifacts accumulate with no rule at all.**

### Why this cannot safely be an Artifact Registry cleanup policy

The requirement is "one that can never delete an image a deploy is referencing".
No cleanup policy can satisfy it, because a cleanup policy cannot see what the
live Helm release pins:

- **`tagState: TAGGED` + `olderThan`** deletes the currently-deployed image
  whenever no deploy has happened inside the window. That is the same outage,
  just on a slower fuse.
- **`mostRecentVersions.keepCount`** counts signing artifacts as versions, which
  is precisely how `keepCount: 2` produced the failure. Raising it delays the
  problem; it does not change the shape.
- **`tagPrefixes`** on the run tag looks promising and is not safe either: the
  deployed release keeps whatever tag it was deployed under, and that tag ages
  like any other.

### What would actually be safe

A **tool**, not a policy, run as a deliberate operator action:

1. Read the digests the live Helm release pins — the generated image overlay is
   the authority and is already written per RunId.
2. Read the digests of the previous _N_ releases still in `helm history`, so a
   rollback target survives.
3. Delete only tagged versions in neither set, and only above a floor age.
4. Refuse to delete anything if step 1 returns an empty or partial set — an empty
   "in use" list must fail closed, not sweep the repository.

Until that exists, the cheapest correct action is to **leave tagged images
alone** and revisit when the repository size actually costs something. 11 GB does
not.

---

## 5. The account the deploy runs as

Nothing else in this repository says what identity a deploy authenticates as, so
step zero of a rebuild is archaeology against a project the premise says is gone.
Written down here rather than declared in Terraform, because **Terraform cannot
create the credential that runs Terraform** — this is the bootstrap edge, and a
resource block for it would be a circular dependency wearing a hat.

The operator identity is
**`staging-admin-55@veyviz-staging.iam.gserviceaccount.com`**. It is the active
`gcloud` account on the deploy host and the identity every measurement on this
page was taken with. It is also **not declared in Terraform** — expected, and the
drift tool in section 6 reports it every run rather than hiding it.

Measured 2026-08-14, `gcloud projects get-iam-policy veyviz-staging`:

| role                         | needed?                                                                               |
| ---------------------------- | ------------------------------------------------------------------------------------- |
| `roles/owner`                | **yes** — this is the one that works                                                  |
| `roles/editor`               | no. Owner is a strict superset.                                                       |
| `roles/storage.admin`        | no. Owner already carries it; it reads like a Terraform-state-bucket fix left behind. |
| `roles/iam.securityReviewer` | no, **and it looks like a mistake with a story** — see below                          |

`roles/iam.securityReviewer` is the exact role, on the exact principal, that an
earlier version of section 1 told the operator to grant **on a different project**
so the push identity could be read. It is bound here instead. The most economical
explanation is that the grant command was pasted with this project's id, which is
also why nothing appeared to change: Owner already implied it.

**Do not "clean up" the three redundant roles as part of a deploy.** Removing a
role from the identity that is running the deploy is the class of change that
strands the operator halfway through. It is a deliberate, standalone action taken
when nothing is in flight, with `roles/owner` confirmed present first. The gcloud
subcommand is deliberately not written out here — a pasteable one-liner is exactly
how a "clean this up later" note becomes an outage. **Stated precisely, because
overstating it would be the same fault this page keeps recording:** the gate that
refused that literal still ships in `auditRevocationProse`, but it is no longer
applied to this record (section 1, "The gate on this entry"). Leaving the command
out is a convention here now, not a refusal.

A second human account, `user:neeravsoumy8@gmail.com`, holds **`roles/owner` and
`roles/editor`** on this project and is declared nowhere. **Recorded as a
measurement, not as a finding against anyone** — this is not speculation about
whose account it is, and it is not a request to remove it. Someone needs to be
able to see that it exists, and today nothing in the repository shows it.

---

## 6. What the repository does not declare — measured, and now measurable

The question this page exists to answer is: if `veyviz-staging` were destroyed,
would the committed repository rebuild it? For anything Terraform does not
declare, the answer is no, and until now nobody could say what that set was.

`tools/deploy/gcp-declaration-drift.mjs` now says. It enumerates the live enabled
APIs, project IAM bindings and service accounts, compares them to what Terraform
actually declares, and sets aside the principals and services Google creates by
itself so the residue is the part a human has to decide about.

**What it needs to run, because an undocumented prerequisite is how a gate quietly
stops running.** Two inputs: gcloud authenticated against the project, and a
Terraform state it can read. By default it gets the state by running
`terraform show -json` in `deploy/terraform/envs/prod`, which needs that root
**already initialised against the veyviz-staging backend** and credentials with
read access to `gs://veyviz-tfstate-veyviz-staging`. **Neither is available in CI
or to a developer without deploy access**, so both inputs can be handed over as
files instead (`--live`, `--state`) and the comparison needs neither. The tool says
so in its own failure message rather than surfacing Terraform's.

**It also refuses a state with no root module rather than reporting it.** Found
while testing that error path: `terraform show -json` in a root that was never
initialised exits 0 and prints a document with no state in it, and the first
version happily reported "declared 0, undeclared 26" — the loudest possible answer,
produced entirely by having read nothing. A report that alarming has to be earned.

```bash
pnpm run gcp:drift:check                      # live project vs applied state
# what a rebuild from the repo would produce, rather than what is applied today:
terraform -chdir=deploy/terraform/envs/prod plan -out=plan.tfplan \
  -var-file=../../../config/tenants/veyviz-staging.premium-shared-cost.tfvars.json
terraform -chdir=deploy/terraform/envs/prod show -json plan.tfplan > plan.json
node tools/deploy/gcp-declaration-drift.mjs --project veyviz-staging --state plan.json
```

**It reports; it does not fail the build.** That is deliberate and the reason is in
the source: a gate that reddens on day one over dozens of pre-existing differences
gets switched off inside a week, and then its silence reads as agreement. Pass
`--fail-on-drift` when somebody has decided what the residue should be.

### Baseline — 2026-08-14, against applied state, BEFORE this change is applied

| set              | declared | live | undeclared | Google's own | declared-but-gone |
| ---------------- | -------- | ---- | ---------- | ------------ | ----------------- |
| API services     | 17       | 64   | **9**      | 38           | 0                 |
| project IAM      | 13       | 40   | **7**      | 20           | 0                 |
| service accounts | 49       | 53   | **2**      | 2            | 0                 |

**Correct the headline numbers before repeating them.** A count of `google_*`
blocks in the HCL is not a count of declared resources: three
`google_service_account` blocks with `for_each` are **49** managed accounts, not
three. The real gap was never "53 versus 3". And the direction that would actually
break an apply — Terraform believing it manages something that is gone — is
**zero** in all three sets.

What the nine undeclared APIs and the seven undeclared bindings actually are:

- **Closed by this change:** `cloudtrace`, `fcm`, `firebase`,
  `firebaseinstallations`; the `eas-fcm-push` account and its
  `roles/firebasecloudmessaging.admin` binding.
- **Left open, named rather than swept up:** `dns`, `file`, `gkebackup`,
  `networkconnectivity` and `pubsub` are enabled and declared nowhere —
  `gkebackup` in particular is declared only when `mongodb_backup_mode` is
  `gke-backup`, and staging is on `snapshot`. The remaining IAM rows are the
  operator account's four roles and the second human account, all in section 5.
- **Known-stale, left alone deliberately:**
  `tools/architecture/generate-phase-12n-terraform-import-inventory.mjs` carries
  its own hardcoded list of eleven `*.googleapis.com` services — an independent
  copy of `local.required_services` that nothing keeps in step. It already omits
  `cloudkms`, `containeranalysis`, `iam`, `iap`, `networksecurity` and the four
  added here. It feeds a `veyviz-qa` import inventory, not a deploy, so it is
  named rather than fixed: touching it is a different lane's blast radius, and a
  second stale literal is worth recording precisely because the first one on this
  page cost a correction.

---

## Standing notes

- Enumerate through `rtk proxy`. `rtk` trims output, and a trimmed enumeration
  reads exactly like an absence.
- Read the body of a command's output, never its exit code.
- **A record of live state is stale from the moment somebody acts on it**, and the
  person most likely to act is the one who just read it. Section 1's claim was true
  when written and false within hours, because the reader created the thing the
  record said was missing. Date every measurement, name the command that produced
  it, and where it matters put the check in a tool that re-reads the live thing
  rather than in a sentence.
- Terraform authenticates with **Application Default Credentials**, not the
  gcloud active configuration. This host's ADC is `cloud.admin@veyviz.com` and it
  cannot read the staging state bucket; a matching `gcloud config get-value
project` proves nothing. Pin credentials explicitly for any run that mutates.
