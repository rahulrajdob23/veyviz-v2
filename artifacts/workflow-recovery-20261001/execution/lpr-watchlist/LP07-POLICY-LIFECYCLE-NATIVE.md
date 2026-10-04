# LP07 native policy lifecycle

Saved matrix: create/update/delete future-visit vehicle policy, new matching visit, inspect old visit. Real Mongo upsert must succeed; current policy inventory remains distinct from historical decisions and physical gate/action claims. This runner additionally tests disabling an existing policy.

Actual execution EXIT0: `LP07-policy-lifecycle-2026-10-02T23-43-36.493Z-8bbf3c89-983d-4aaa-b465-3eafaf3f5ef3.json`, SHA256 `d77fcca5e5d25eea951ddf29a85f21e17a3de078f7fdff790ad8cd47d5708c77`. All nine groups passed. Forty-five native loaded source/dist pairs passed exact hash/freshness guards before and after execution. All eleven owned resources closed; UUID Mongo fixtures retained.

Run command from repository root:

```powershell
rtk proxy node artifacts/workflow-recovery-20261001/execution/lpr-watchlist/LP07-policy-lifecycle-native.cjs
```

Prerequisite: native Mongo replica set at loopback51469 and the exact pinned compiled owners. No build, external dependency startup, fixed browser port, deployment or source edit is performed. Dynamic loopback TCP owners use a process-only internal token. Run budget90seconds, individual RPC timeout7seconds. Existing helpers are imported unchanged.

## Exact native sequence

1. Before policy creation, a synthetic recognition creates an unconfigured visit; save a separate resolved operator decision.
2. Actual `lpr.vehicle_policies.upsert` creates restrict policy; current inventory has exactly one policy. A new recognition captures restrict/alert=true/restrict=true/auto=false; record denied_entry separately.
3. Mode-only supported update to auto_allow preserves policy identity/plate. A new recognition captures auto_allow/auto=true/restrict=false/alert=false; save authorized_once separately.
4. Enabled-only update disables the same policy. It remains in current inventory with enabled=false; a new recognition is unconfigured with all toggles false.
5. Actual delete removes current tenant inventory. A same-plate foreign-tenant policy is created through the supported owner; it cannot match this tenant's next recognition, which stays unconfigured.
6. Every phase independently checks all earlier visit and recognition documents and native visit readbacks unchanged. Each of five visits has exactly one saved decision with its actual action identity; policy association is not an operator action.
7. Replay all exact original recognitions and decision keys after deletion: exact raw documents unchanged, five visits/five recognitions/five saved decisions, unchanged28 pending outbox rows, same action identities.
8. Independent Mongo connection plus recreated native read service/TCP owner returns all five exact historical views/documents, empty current inventory and unchanged foreign policy. Native required occurredAt/nextAttemptAt outbox fields retain BSON Date types.
9. Wrong internal token refuses policy write403; policy/history remains unchanged.

## Caller and fixture corrections

Gateway `LprController.updateVehiclePolicy` places route id in its body; `LprAuthorityRoutingService.upsertLprVehiclePolicy` sends `{tenantId,body}`. Native authority inputBody uses that body. The first new fixture incorrectly put id only beside body, producing400 at edit; exact failed runner/pins and receipts are retained as `*-before-envelope.*`. Only body.id was corrected; mode-only/enabled-only oracles were preserved. A shell quoting failure left that old driver unchanged and produced another retained identical failure.

The next actual run passed lifecycle and replay groups but its ancillary Date oracle named createdAt/updatedAt, which are absent from `LprOutboxEventSchema`. That schema requires occurredAt/nextAttemptAt as Dates and has no timestamps option. Exact before runner/pins are retained as `*-before-outbox-type.*`; the final oracle checks the two actual required fields. No policy/history/count golden changed, and no product code was modified.

Frozen driver SHA256 `03c1fb4f4f5591b1026874fd34596344ed76e3f198b66f6f092f11ca552b602a`; pins SHA256 `d0fd165608e5b95306babb21670fd81ab9287e4bd4bdbc7568a75f8ed71996e6`. Final log `LP07-policy-lifecycle-schema-after.log`. Initial failure logs/receipts and raw before copies remain immutable.

## Limits

Synthetic recognition, principal and trusted camera scope are explicit input leaves. Actual native LPR write/read controllers, Mongo persistence, policy selection, action persistence, idempotency and cold readbacks are authoritative. No Gateway/browser, human IAM/OIDC, device mTLS, physical recognition, gate actuation or provider delivery is claimed. There is no dispatcher; secondary endpoints are genuinely unserved loopback and all native outbox rows remain pending. No fake secondary ACK or completed row is supplied. All clocks are real; no Date override or host clock change.

The materializer/read-schema/module source guards were released to the separate R04 policy-evidence worker only after this run and all resources closed. This receipt describes its exact frozen native bytes; subsequent owner changes need their own freshness review. Root decides matrix acceptance independently.
