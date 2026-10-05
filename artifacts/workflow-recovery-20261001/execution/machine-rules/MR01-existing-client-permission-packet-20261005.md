# MR01 existing-client permission packet

Reuse supported: `worker-applying`, tenant `applying-01e1801c`, identity DB `workflow_ai_sync_dd52a379afdc49b6a8bc74f46cbbf6ab`; certificate unchanged.

Approve temporary native `service-client.registry.update` / `DeviceIdentityAuthorityService.serviceClientUpdate` (HTTP `PUT /api/service-clients/worker-applying`; admin, `topology.service_identity.configure`): add `ai_rule_measurements_ingest` to `[topology_sync, calibration_readiness]`, then restore that list. Registry derives permission `topology.ai_rule_measurements.ingest`; no reissuance.

New owned business Mongo namespace only; rekey retained neither BUSINESS fixture to this same tenant. Exact resource `camera-neither`, local camera `local-camera`, site `site-neither`. Original fixture tenant differs; never relabel its security identity.

Native `IamService.upsertRole/upsertBinding` (`iam.roles.upsert`, `iam.bindings.upsert`): one new role with only that permission; binding `{principalType:client, principalId:worker-applying, scope:camera, scopeId:camera-neither}`. Delete only new binding/role through native delete methods. Admin permissions: `iam.roles.write`, `iam.roles.delete`, `iam.bindings.grant`, `iam.bindings.revoke`. Preserve original grants.

Semantic restoration leaves registry `updatedAt/updatedBy`, runtime-projection access-change events, and IAM audit/revocation records. Approval must cover these effects. Topology association version stays unchanged. No mutation, issuance or runtime executed.
