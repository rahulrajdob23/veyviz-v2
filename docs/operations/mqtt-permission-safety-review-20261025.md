# MQTT permission safety review — closed, 25 October 2026

## Conclusion

The permission change was caused by an authorized edit of the Rameez **Shop counter** camera, not a Reports image or Helm configuration change. The authenticated account was **quad.veyviz@gmail.com**, subject `e7f40e6a-bc2b-4252-82ff-9690156b8773`. Existing IAM policy granted `camera.registry.write` for that camera/site. This identifies the account used; it does not establish which person or automation operated it, or their intent.

The malformed source alias was subsequently corrected through the same authorized product path. Its twelve temporary MQTT grants have been withdrawn. Staging's requested/applied versions, ACL bytes, controller status, broker template and ready broker Pod now agree. Astra reviewed both the historical attribution and the closure evidence. No current security defect warranted another code patch or deployment.

## Historical chain

Tenant `rameez-supermarket`, site `Supermarket-UK`, agent `lenovo-rameez-model-tests`, stable camera registry ID `lenovo-rameez-model-tests-lenovo-rameez-model-tests-sm-licensed-display`.

| Event | IST on 25 October | Evidence |
|---|---|---|
| Camera-edit admission | 14:37:52.012 | Policy Audit6782614: authenticated subject above, exact camera/site, `camera.registry.write`, allow; request `865d76bd-1bcd-41de-814d-91ccdfd8ce93` |
| Bad alias committed | 14:37:52.212 | Transactional Topology event38, `1696b247-18dc-4bec-a55f-5fef7509222c`: source alias `lenovo-rameez-model-tests-sm-licensed-displaysm-licensed-display` |
| Same request succeeded | 14:37:52.429 | Policy Audit6782616: same actor/request, `http.mutation.execute`, HTTP201, `mutation_request_succeeded` |
| Correction admitted/committed/succeeded | 14:39:16.068–.332 | Audit6782994/6782995, request `ae208558-acdb-4cb0-b394-a9a12792f267`, same account; event39 `cf36af9b-313d-4e1a-840e-ccc68d07df54` at14:39:16.133 restores `sm-licensed-display` |
| Controller applied generation995 | 14:39:22 | Retained native controller log confirms reconciliation/application |

The original diff added twelve camera-alias topic grants: eight bridge, two signaling and two processor grants, covering the existing state/frame/control/WebRTC paths for the malformed alias. It did not remove original grants. The controller generated them from the saved camera configuration. Source inspection found no algorithm that duplicated this suffix: the saved caller-supplied source ID was already duplicated. Do not introduce an arbitrary repeated-text rejection or hardcoded camera exception.

Attribution is a strong **unique-resource/request-interval association**: the resource-specific admission and successful mutation share actor and request ID; the sole matching committed camera event falls inside that request. The event itself does not retain that request ID. Do not present this as an explicit database foreign-key join or claim the physical operator is known. Astra inspected the original audit rows and events and accepted operational closure with this qualification. The read retained all41 matching audit rows in the bounded interval, seven relevant camera events through14:58, and an untruncated two-user tenant identity lookup.

## Current staging proof

Read-only Cloud Build **`6ae84e16-727a-4c35-be91-27f14cbad71b`**, `asia-south1`, succeeded in all four steps. No product writes, provider sends, broker restarts, Helm changes or local application tests were performed by this review.

- Release remains **224**. Both Reports containers remain `sha256:d3916d22c39f8ab46a340123233530e7cf20c16c584e5fd9f96331bdeb7bf6d7`; Gateway remains059050ec; Web remains5b7d14c. Relevant workload image lists are identical to the prior retained224 capture.
- Requested, observed and applied controller generation are all **1010**. ACL, processor and transcoder targets are Applied; no current controller failure is reported.
- Current ACL SHA256 is **`649c0a6052e667f5ec227efaeed9001570bf42287bf01880826faa9b050a7351`**. Exact ConfigMap bytes, current controller status, VerneMQ StatefulSet template and ready `vernemq-0` annotation agree. The StatefulSet's current/update revisions agree and all desired replicas are updated/ready.
- All **12** originally added malformed-alias grants are absent. Current Shop counter source ID is `sm-licensed-display`, permitted, with its existing tenant/device binding. This review did not grant new access or edit other camera identities.
- Reports/SMTP and WhatsApp/AiSensy/Twilio/Meta-related ConfigMap settings match the prior224 snapshot; SecretProviderClass specifications and UIDs match. No Meta/template operation was performed.
- All five existing staging runtime/security smoke checks pass: Gateway health, deep health, login, browser BFF denial and query-token rejection.

Twenty-three generation-pinned Cloud originals were downloaded and checksum-verified. Private originals: `artifacts/notification-report-readability-20261025/live-status-fix/mqtt-safety-read-originals/`. Remote evidence prefix: `notification-report-readability-20261025/mqtt-permission-safety/6ae84e16-727a-4c35-be91-27f14cbad71b/read-proof/` in the existing private staging evidence bucket. Derived comparison and explicit qualifications: `artifacts/notification-report-readability-20261025/live-status-fix/mqtt-safety-closure.actual.json`.

## Preservation and limits

The original Reports deployment `5a6dca51-c6fe-4193-9dde-12a6a2377490` remains **FAILED** for `PROTECTED_OBJECTS_CHANGED`; its refusal was valid because the permissions changed while it ran. This supplementary investigation closes the safety review without relabeling that guard as passed or redeploying for a green receipt.

Working Reports and WhatsApp remain unchanged. The thirteen peer-policy changes remain reverted; the HD fix, connector bundle and unrelated Alerts/demo-seed work were not changed. The broader acceptance matrix and an application-wide security audit were not rerun. A future explicit event-to-request field could improve observability, but no such change is required to remedy this already corrected configuration or supported by a current authorization failure.
