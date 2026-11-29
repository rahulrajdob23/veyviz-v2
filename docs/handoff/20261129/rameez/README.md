# Rameez Supermarket engineering handoff

Prepared 29 November 2026 IST for the r427 starting point. The [Batch 1 thread report](BATCH1-THREAD-REPORT.md) records the subsequent work on r428–r437, its source and live results.

## The customer story

A Rameez admin enables people counting on the checkout camera, gives an existing service client permission to report counts for that camera, and publishes a box called **Checkout 1** in Drawings. A small program on the operator’s laptop sends a made-up count of **3** for that box. Rameez sees **3** in Veyviz Analytics. A separate laptop test sends a made-up number plate and sample image. An authorized Rameez user opens that image in Number Plates.

The test should represent a real external integration. Veyviz runs on staging. The temporary mock sender runs on the operator’s laptop and uses machine credentials kept there. The service client is registered in the Rameez tenant. Neither test needs an AI model or a local Veyviz service stack.

## What should control a count

| Existing Veyviz control | What it should decide |
| --- | --- |
| Site Topology and camera capabilities | Which camera is in use and whether it is configured and entitled to send people counts. Use the actual per-camera capability if the product requires a separately enabled capability. |
| IAM and service-client scope | Which authenticated client can send people counts for which tenant and camera. Registration establishes the client's identity. The scoped grant gives it permission to send. |
| Drawings | Which published area the reading belongs to. If the same authorized camera has Checkout 1 and Checkout 2, the reading identifies the relevant area. An admin should not have to grant the same sender access again for every drawing. |
| Analytics module | Who can open Analytics and see reports and counts under existing access rules. Rameez already had this module enabled. |
| Account tier | Capacity and service level. The Business label should not decide access to people-count ingestion. |

The server may need to track which running copy of the program currently owns the work. For example, if an old program keeps running after a replacement connects, the server should prevent both from writing counts for the same area. The existing backend already had a model for that. Keep the active-sender record, exact published binding, version checks, and acknowledgements where they protect correctness. Review how to derive the record from the existing camera scope and published areas. When Rameez publishes Checkout 2 under the same approved camera and sender, the normal workflow should bring it into scope without a second admin task. If a real customer needs different processors for different areas, review that case separately.

### What was new and why it was a mistake

The backend counting-work contract existed before this task. On 28 November the agent added a real **Measurement assignment** form under **Settings → Service clients**, then deployed it to staging. It exposes an engineering operation to authorized tenant admins. It was not a disposable mock screen. It expects an internal camera ID, published area IDs, assignment ID, reason, expiry and **Expected work generation**. The latter is a server version check. A first grant expects zero and later operations compare the current saved version. The server should maintain that value itself.

The earlier suggestion to add a camera-and-drawing picker was a proposal and was never implemented. A separate picker for every drawing would still duplicate the approved camera and service-client relationship. Review existing IAM and camera controls first. The customer-facing outcome should be clear status for published work, using the existing authorization workflow. Treat the raw-ID form as a release gap.

### Why the Business plan was involved

This staging write path had a second backend check when issuing a counting assignment. It read a shared Business plan field called `aiIncluded`. Business already applied to Rameez and Analytics was enabled for the tenant. The plan field was blank, which caused the request to fail after the request format was corrected. The entitlement reader also rejected a valid initial account revision of zero. The revision defect was fixed. The shared plan field was left alone. A temporary, expiring test permission was added for one service client, the four test cameras and their exact published counting areas. The regular product rule still needs review.

That exception had a configured expiry of **29 November 2026 at 03:45:37 IST**. The handoff treats it as historical. A service-client assignment potentially created by the final click was never confirmed. Before any separately authorized retry, reconcile its saved status and the remaining test-client scope. The preactivation check found no legacy measurement work, sessions or grants for the tenant. Do not infer the post-attempt state from that baseline.

## What was completed and what still needs evidence

| Task | Completed and why | Outstanding and reason |
| --- | --- | --- |
| **Find and publish the reported drafts** | The external team reported four prepared configurations. The agent reviewed and published the existing drawings on `laptop-contract-replay-sparemate-01` through `04` inside **Rameez Supermarket** (`rameez-supermarket`). Staging confirmed version 1 for each. Runtime admission had initially blocked publishing, so staging configuration was adjusted for that tenant. Existing geometry and measurement settings were preserved. The four areas do not contribute to a whole-site occupancy estimate. | Publication was verified. `lenovo-rameez-model-tests / rs-cam-01` is a separate live-camera record. “Sparemate” was part of the test camera IDs and was previously used incorrectly as the tenant name. |
| **Identify the external client and the mock sender** | The existing external client was identified as `laptop-contract-replay-20261127`. The temporary test grant was configured for a **different existing staging client**, `rameez-counting-demo-20261120`. The cloud mock connected under its machine identity. The runtime takes tenant and client identity from the certificate and checks the active session, connector and permitted scope. | The cloud run did not prove the operator’s laptop could connect. The earlier mock job is cancelled. Before a future run, review which existing client to reuse, keep its test credentials on the laptop, and review any credentials and permissions from the cloud run through the authorized owner. |
| **Issue the four assignments** | The server and Web changes were deployed. The first form returned a profile response because it used the wrong content type. The Web fix sent JSON and distinguished pending or unknown status from success. The server verifies tenant and camera scope, fit to the current sender and published work, stale changes, expiry, and writer confirmation. | The agent clicked Submit for camera `01` on release 427 and did not verify the result. The other three were never submitted. None is confirmed active. This is one repeated operation across four cameras, not four IAM roles. |
| **Show sample counts in Dashboard and Analytics** | Test inputs of **3, 7, 0 and 12** were prepared for the four areas. Zero is an explicit empty-area reading. The sender connected and waited for assignment information. | The job sent **zero readings** and was cancelled. The agent used the wrong launch method and then the wrong API address on earlier attempts. Separate the laptop proof from app deployment. One known count is enough for the first proof, followed by a real zero, identical retry, and a wrong-scope rejection. |
| **Private number-plate image** | A private bucket, short-lived upload link, verification of the uploaded object against the recognition, and a camera-authorized viewing path were deployed. Storage/signing and anonymous-upload checks passed. The signed-in screen rendered an existing unknown-direction recognition. Such a record appears in recognition history. A vehicle visit requires an actual direction/visit decision. | The mock used the separate camera record `laptop-contract-replay-lpr` and prepared synthetic plate `MOCK83B0D5`. It never uploaded the image or submitted the plate. The agent chained it after the count test, so the wait for count assignments blocked both. Run the plate proof independently from the laptop. |
| **Watchlist cutoff** | A Watchlist sighting’s existing saved cutoff is now projected into history when available. For example, a score of 85 with a minimum of 80 can show the 80 used for that sighting. Seven automated cases passed and the fix was deployed. | The signed-in display was never verified. This came from the original external report and is independent of counting and number plates. |

## Engineering review to return

1. Confirm the authoritative camera capability and existing IAM grant for people-count submission. Explain how published areas become available automatically and what happens when an area changes or a sender is replaced. Identify the plan-based check to replace and how to preserve the tenant and camera boundaries.
2. Review retirement or replacement of the raw-ID admin form. Propose the smallest customer-facing change to the existing controls and the status the operator should see.
3. Reconcile the first attempted assignment and expiring exception before any retry. Review the earlier cloud sender’s credential custody and test permissions with the owning operator. This handoff does not authorize cleanup or renewed tests.
4. Define independent laptop-to-staging count and plate checks. The count must appear against the correct published area. The sample picture must open only for a permitted signed-in user. Keep the Watchlist verification separate.
5. Return source, installed release, automated check and signed-in product evidence separately. Use release **427** as this work’s last recorded staging checkpoint. Confirm current staging before relying on that checkpoint for future execution.

See [Git revisions and evidence](GIT-AND-EVIDENCE.md) for exact source commits, branch locations, and which states were actually verified.
