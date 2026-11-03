# U1 release boundary and first-failure decision tree

**R3.1 submission correction.** Use prompts/STOP-PAID-RETRIES.txt in the existing session and recovery/PRE-SUBMIT.md at the actual provider submit boundary, including paid preflights. Never rewind an installed or accepted feature.

Use this sheet while inspecting the existing release, not as a separate release project. Stop at the first unresolved boundary. A pre-install failure does not require rebuilding a qualified application image; an application failure after successful install does not justify changing the build runner.

## Responsibilities and evidence

| Place | Owns | Check that distinguishes this cause |
|---|---|---|
| Windows desktop and existing Codex worktree | Choose authorized two-image candidate, read/check private evidence, submit and watch Cloud jobs, direct staging browser/phone | Provider receipt/region and final status are authoritative over console text. A C:/ or E:/ pathname is meaningful only on the operator machine; a browser runtime failure before navigation has generated no app request. Never send a Windows path as a Linux private artifact location. |
| Linux Cloud Build | Validate/build server components; run the selected control source and staging wrapper; mount inputs; capture readbacks. Linux pwsh is intentional | See tools/deploy/cloud-runtime.ps1 (Linux required), cloud-runtime-portability.test.ps1 and released source in RELEASE-SOURCE.md. A pnpm/Jest/TypeScript failure with missing declarations is a build-context/dependencies problem until proven otherwise. Use the normal workspace and built shared contracts, then the one failed selector. Restore prerequisites; do not move server work to Windows. |
| Another step in the same build | Runs in its own container | /workspace is shared for the build. A file outside it remains available in another step only by a correctly mounted shared volume or explicit transfer. Check file identity, user permissions, expected path and prerequisite completion. For confidential inputs preserve the existing private volume contract. |
| Another Cloud build | New workspace and containers | Reference approved immutable source or private object generation and digest, restore to this build and verify. No volume survives between jobs. Keep large artifacts out of request JSON and command arguments. Use the repository's supported connected-source or pinned artifact path; preserve _SOURCE_REVISION, substitutions, escaping and provider-metadata bindings. Never silently switch source modes. |
| Helm + GKE | Actual installed revision, hook outcomes, workload spec and observed running imageIDs | A build's success/ID does not install anything by itself. Capture revision, effective imageIDs/readiness, previous and current history, releases/hooks and scoped deltas under the existing authorized evidence mechanism. |
| Real operator browser | Cold first-use, authorized zero/history, scope, navigation and updates | Verify browser control opens before attributing timeouts to the application. Record the exact site, first failing request or step, trace/capture time and UI outcome. A genuine signed-in human verifier may use the approved direct browser route if the automation control is unavailable. Do not start a Cloud browser job for the visible flow. |

## Inspect the actual attempts without side effects

1. First read the local release proposal, approval, the failed and cancelled attempt records and current live ledger. Identify submitting project, connected-repository resource/region, build job ID and own region, signer/service account, executor commit and install scope. Retain private artifact locations privately.
2. Query only the provider ID in its recorded location, for example:
   ```text
   gcloud builds describe BUILD_ID --project=veyviz-staging --region=RECEIPT_REGION --format="yaml(id,status,createTime,startTime,finishTime,timeout,timing)"
   ```
   Use authorized private extraction for step status, substitutions and exact submitted config. Shell logs and expansion can expose credentials; use the repo's redacting collector and expose only IDs, timing, hashes and allowlisted paths in handoffs. Do not guess job region from GKE, artifact registry or source repo. Release-selection code verifies *specific* image origin builds at its pinned location: preserve their existing origin check, distinguish those IDs from current release-job location.
3. Get the first failing step ID/exit code and ordered prior producer. Mark stage submission rejected / build accepted but not installed / Helm started / rolled back / installed / unknown. A submission rejected before an ID cannot be monitored as a running job; a prepared-but-unsent config has no remote effect. A cancellation after a local watch exits must be corroborated by provider and installed state. If mutated or uncertain, inspect Helm history and digests; no duplicate upgrade.
4. For the reportedly missing shared file, compare the final serialized submitted config to the corrected candidate **after generation and substitutions**, using its producer and all six actual consumer step IDs from the operator's log. Check volume name, mount point/path, step directory and ordering in both jobs. If routes straddle builds, use the existing pinned object-transfer path; adding six mount lines will not fix cross-build handoff. Minimal example: mount the same named private volume on the writer and each consuming step that needs the same relative file; use waitFor or an existing verified dependency chain. Fail fast if file absent, unreadable, empty when forbidden or checksum mismatched. A similarly named file with different bytes is a failure. If the corrected job already satisfies this, do not add another patch. Use the optional bundled check only if it saves time.
5. Inspect original generated command and final exit handling. In a Linux Bash step use the runner's strict error handling and pipeline failure propagation. In pwsh, explicitly capture a critical native tool's $LASTEXITCODE immediately; throw/exit nonzero on failure before a successful cleanup or later logging can overwrite it. Assert the actual qualification record exists, names the expected revision, covers the selected selectors, and reports success. For a critical step, reject allowFailure/allowExitCodes settings that disguise its failure. Keep cleanup in a finally/trap that preserves the original failing exit. Compare signed result and provider terminal status; a green build with a failed/missing mandatory result is a failed qualification. Prove with an existing negative fixture on the exact code path, reusing receipts when valid.
6. Investigate request rejection from the actual provider error, payload byte count, endpoint and source location. A request-size failure, connected source location error and a job timeout are three different failures. Use approved immutable private artifacts or the recorded Cloud repository resource for large input. Verify no shell expansion changed dollar-prefixed substitutions, embedded JSON, encodings or the exact source revision. An archived BOM can be handled when decoding at the consumer boundary while retaining the hash of original bytes. A stale test fixture can be corrected only if current owner schema proves the expected result; never repair a product failure by relaxing the oracle.
7. Compare the submitted build timeout, effectful step timeout, elapsed setup, authorization window, lease deadline, the actual required first-effect reserve, and local browser acceptance time. The checked generic 3,600 s timeout would be insufficient for U1 if actually used; we did not observe the submitted timeout. Split off reusable heavy qualification/preparation outside the short lease where existing controls allow. Do not detach an existing same-job freshness requirement/move signed capture or hooks outside the permitted trust boundary, extend authority, or reduce rollback time. If no safe remaining window, do no effect, finish the ready prework, and record the next admissible start.
8. The allowed application delta for U1 comprises precisely two reviewed image slots. Reuse the installed chart inputs, compare full rendered workload/hook/resource multisets including duplicate documents, security settings, environment and digests through existing checks. Preserve the last working config and exact rollback images. A broad flag change that restarts 31 workloads plus three stateful components (reported on another attempt) is outside this narrow approval. Do not bundle D1, D2, Reports, IAM changes or a general Helm refresh into U1.

## When to stop looking at the plumbing

If the provider shows a successful install, fresh readback confirms the candidate pair and scoped delta, and health converges, continue to the user test. Diagnose bad display against matching inputs before initiating any new release. If the installed version is genuinely wrong, take the existing safe rollback/forward path and inspect its readback. If the host access, lease or approved source is missing, log a concrete blocker for that action and continue independent qualified work. No further validator is required just to produce a green badge.

**Primary Cloud references.** [Shared data and volumes](https://docs.cloud.google.com/build/docs/configuring-builds/pass-data-between-steps) · [Step ordering](https://docs.cloud.google.com/build/docs/configuring-builds/configure-build-step-order) · [Build configuration, failure and timeouts](https://docs.cloud.google.com/build/docs/build-config-file-schema) · [Describe a build](https://docs.cloud.google.com/sdk/gcloud/reference/builds/describe).

### Two short repair patterns for a confirmed failure

Use only in the existing affected generator/step after tracing the submitted payload. The producer and consumer must resolve the same bytes; mount paths and IDs below are illustrative, not the six actual IDs.

```yaml
# In the actual writer step and every actual consuming step:
volumes:
  - name: private-input
    path: /cloud-private
# In the consumer step, if dependency order is not already guaranteed:
# waitFor: [ACTUAL_PRODUCER_ID]
```

Where the reported green Cloud status masks an inner failing command, preserve that command's outcome at its existing invocation. For example, in the appropriate PowerShell Core step:

```powershell
& pnpm @qualifiedTestArgs
$qualificationExit = $LASTEXITCODE
if ($qualificationExit -ne 0) {
    throw "Feature qualification failed (exit $qualificationExit)"
}
# Now validate the expected signed/structured qualification receipt.
# Missing, wrong-revision or failing assertions must still fail this step.
```

For a Bash pipeline, enable pipefail before piping through a log collector and preserve the original exit during cleanup. Test the negative path in an existing authorized no-effect test fixture. Reuse the selected application builds if only a release-control wiring error changed. A modified control executor, rendered request, private-input pin or lease still needs its own applicable current qualification. Any materially expanded effect requires a new scoped decision, not another request for the already approved U1 pair.
