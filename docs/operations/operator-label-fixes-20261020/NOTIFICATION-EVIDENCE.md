# Controlled notification evidence — 20 October 2026

L01–L07 retain the [original audit oracle](../operator-label-audit-20261020.md). One controlled English custom-type replay cannot establish all renamed built-in, live/replay, missing/deleted-resource, scope and language variants.

The human-approved effect budget is one fresh event through the existing N09 critical policy, to the existing **Operator** WhatsApp recipient and **N09 approved email** only. No routing, recipient, locale, provider or template configuration change is authorized here. Historical R1198 and accepted/indeterminate jobs must not be resent.

The qualified Alerts image is `sha256:53de83d0db1e7f90e68fc37512f75961c470e8d64735aa55f1b086a51c514b7c`. Correct-realm no-send preflight `921c8186-634b-44fd-9ade-ba5650e58fae` in `asia-south1` succeeded for canonical tenant `gated-community`; credential display name is not the tenant ID.

## Single controlled case

- Source ID: `operator-label-replay-20261020-acc417186d77`.
- Cloud Build: `c9761d4e-71f8-4dff-94ba-117c2c56e70e`, `asia-south1`.
- Evidence: `artifacts/operator-label-fixes-20261020/controlled-delivery/once-r4/`.
- Request checks the exact prior policy/routing fingerprint, selected recipient labels and English/inherited locale; requires one current authorized registered camera and absent source ID.
- Before its sole `alerts.create`, it stores the explicit body/intent privately in GCS with generation-match zero. The payload carries `testReplay: true`, `testContext.kind: replay`, exact `test-replay` tag, and leading `TEST REPLAY` title/message. No names are used to infer test status.
- Create automatically persists and notifies; there is no separate notify or resend call. Uncertain outcomes require readback only.

Cloud Build **SUCCESS** at `2026-10-20T16:00:37.921511Z`. It created exactly one event at `16:00:03.259Z` (21:30:03 IST), incident `08bb0384-dba3-4bf5-9f14-3a0f9739a201`, and read back two delivery jobs from the same owner. Safe joined evidence is `once-r4/result-safe.json`; private originals are under `once-r4/proof/controlled/`.

| Channel | Actual outcome | Correlation |
|---|---|---|
| WhatsApp / Operator | Failed before provider submission; one attempt, `retry_dead`, acceptance `rejected`; no provider message ID or authenticated callback | Job `6ad790095f8fe00eb25e5bf9` |
| Email / N09 approved email | SMTP accepted at `16:00:16.965Z`; one attempt, customer state `submitted`; no receipt/read/callback evidence | Job `6ad790095f8fe00eb25e5bfd`; Message-ID `<64018646-8e25-3ad0-1f29-9e2b89a8330a@veyviz.com>` |

WhatsApp's exact failure is **“Meta WhatsApp delivery requires the alert snapshot image.”** The approved case supplied no snapshot. The existing adapter rejects missing snapshots before its provider call (`services/alerts/src/notification.service.ts:883`). This guard should have been checked before consuming the one-event budget. No retry, resend, extra event, image, recipient, policy or template change followed.

The persisted/read-back event has exact taxonomy label **N09 delivery test** and current authorized registry names: camera **workflow-owner-20261002-fde507d6 synthetic camera**, site **workflow-owner-20261002-fde507d6 synthetic media site**, floor **workflow-owner-20261002-fde507d6 synthetic floor**. Those are actual configured names, even though they contain a technical-looking prefix. It retains explicit replay flag, exact tag, leading title/message warning and English locale. This proves the owner projection for this one case; it does not prove delivered message text.

Both terminal job payloads were already absent at the owner readback. Retained summaries prove `operator.v1`, locale `en`, and `testReplay: true`; WhatsApp additionally records template version `v2` and `hasIncidentLinkTemplate: false`. Email records subject/text/HTML presence. The original generated summary's payload hashes are hashes of JSON `null`, **not content hashes**. Full persisted payload, five actual wire parameters, email subject/text/HTML and immutable content remain unproved. Source explains terminal payload scrubbing; no database or job mutation was made to recover it.

The root coordinator was asked to obtain actual email receipt/content confirmation using the source ID, time, job and Message-ID above. No WhatsApp message should be requested from the recipient because this case never reached the provider. Receipt/content is pending; no delivered claim is made.

The first Cloud submission was rejected before build creation because an argument exceeded the provider limit. The transport was compressed and the same unique case submitted once successfully; no product create/send was retried.

## Evidence boundaries

Persisted payload snapshots prove the frozen content consumed by adapters. Provider acceptance is only submission. A delivered/read claim requires correlated authenticated callback evidence or supported recipient evidence. SMTP acceptance alone is insufficient for actual email receipt/content. Request recipient confirmation only after concrete sends and when read-only recipient evidence is unavailable.

L06 remains open: the existing approved English Meta `veyviz_critical_alert_v2` has five body parameters and no alert-link field. A link stored in the presentation snapshot does not prove a WhatsApp recipient received it. No parameters or template were invented.

L07 remains unverified: Arabic testing is expressly excluded. No language or Meta administration action was attempted.

The same already-required taxonomy read saved safe `once-r4/taxonomy-tags.json`: `crowd_threshold_exceeded` is **Crowd threshold exceeded**, and `custom_30` is **Synthetic inside-zone entry — N100 test**. Neither returned an `alertTags` field. This is not proof that visible `crowd_zone`/`zone_entry` tags are system-owned; no tag change was made.

No implementation source, browser, phone, Helm, infrastructure or provider configuration mutation was performed by this evidence lane. Existing unchanged successful Cloud tests remain separate from actual notification acceptance.

Tool status: Ponytail full and RTK loaded; named Jev call returned 401 (expired key), so no judgment is claimed. Archex/QMD status calls did not finish in bounded time; exact source/original-document reads were used without rebuilding indexes. Configured i-have-adhd file was absent; global concise-output guidance was applied.
