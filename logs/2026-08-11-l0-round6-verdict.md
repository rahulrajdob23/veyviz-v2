 {
81-    return 'canonical-kustomize-secret-contract-drift';
82-  }
83-  return 'unclassified';
84-}
85-
86:function changedResources(committed, generated) {
87:  const committedDocuments = new Map(
88:    runtimeDocuments(committed).map(({ key, text }) => [key, text]),
89-  );
90-  const generatedDocuments = new Map(
91-    runtimeDocuments(generated).map(({ key, text }) => [key, text]),
92-  );
93:  return [...new Set([...committedDocuments.keys(), ...generatedDocuments.keys()])]
94-    .sort()
95:    .filter((key) => committedDocuments.get(key) !== generatedDocuments.get(key))
96-    .map((resource) => {
97:      const state = !committedDocuments.has(resource)
98-        ? 'generated-only'
99-        : !generatedDocuments.has(resource)
100:          ? 'committed-only'
101-          : 'changed';
102-      return { resource, state, classification: classifyResource({ resource, state }) };
103-    });
104-}
105-
106-async function main() {
107-  const enforce = process.argv.slice(2).includes('--enforce');
108-  const unknown = process.argv.slice(2).filter((argument) => argument !== '--enforce');
109-  if (unknown.length > 0) {
110-    throw new Error(`unknown argument(s): ${unknown.join(', ')}`);
111-  }
112-
113-  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'veyviz-helm-parity-'));
114-  const results = [];
115-  try {
116-    for (const profile of profiles) {
117-      const generatedPath = path.join(tempDir, `${profile.name}.yaml`);
118-      const args = [
119-        renderer,
120-        '--source',
121-        profile.source,
122-        '--out',
123-        generatedPath,
124-        '--profile',
125-        profile.name,
126-      ];
127-      const result = childProcess.spawnSync(process.execPath, args, {
128-        cwd: repoRoot,
129-        encoding: 'utf8',
130-        shell: false,
131-        maxBuffer: 64 * 1024 * 1024,
132-      });
133-      if (result.status !== 0) {
134-        throw new Error(
135-          `${profile.name} render failed: ${String(result.stderr || result.stdout || result.error).trim()}`,
136-        );
137-      }
138-
139:      const committed = normalize(
140:        await fs.readFile(path.join(repoRoot, profile.committed), 'utf8'),
141-      );
142-      const generated = normalize(await fs.readFile(generatedPath, 'utf8'));
143-      results.push({
144-        profile: profile.name,
145-        source: profile.source,
146:        committed: profile.committed,
147:        exactMatch: committed === generated,
148:        committedSha256: sha256(committed),
149-        generatedSha256: sha256(generated),
150:        committedLines: lineCount(committed),
151-        generatedLines: lineCount(generated),
152:        byteDelta: Buffer.byteLength(generated) - Buffer.byteLength(committed),
153:        changedResources: changedResources(committed, generated),
154-      });
155-    }
156-  } finally {
157-    await fs.rm(tempDir, { recursive: true, force: true });
158-  }
159-
160-  const exactMatch = results.every((result) => result.exactMatch);
161-  const unclassified = results.flatMap((result) =>
162-    result.changedResources
163-      .filter((resource) => resource.classification === 'unclassified')
164-      .map((resource) => ({ profile: result.profile, ...resource })),
165-  );
166-  console.log(
167-    JSON.stringify(
168-      {
169-        exactMatch,
170-        mode: enforce ? 'enforce' : 'inventory',
171-        classificationVersion: 1,
172-        policy:
173:          'committed bundles remain authoritative until exact parity; enforcement never accepts classified drift',
174-        unclassified,
175-        results,
176-      },
177-      null,
178-      2,
179-    ),
180-  );
181-  if (unclassified.length > 0) {
182-    process.exitCode = 2;
183-  } else if (enforce && !exactMatch) {
184-    process.exitCode = 1;
185-  }
186-}
187-
188-main().catch((error) => {
189-  console.error(`FAIL helm runtime bundle parity audit: ${error.message}`);
190-  process.exitCode = 1;
191-});

[35m[3mcodex[0m[0m
Verdict: `changes-required`.

Current code improves settled-history selection. Four earlier items not all closed: findings 1–3 remain blocking. Finding 4 closes the repeated profile defect.

### Findings 1–6

| # | Status | Evidence |
|---|---|---|
| 1 | **Not closed — HIGH** | Selector/parser helpers are behaviour-tested, but actual sticky-kid wrapper is not. Every orchestrator run uses `-DryRun` at [deploy.test.mjs:1103](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs:1103), exiting at [deploy.ps1:916](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:916). Changing Execute-only return at `:944` to constant `wrongkid`, removing `--revision`, or ignoring selected revision keeps added tests green. |
| 2 | **Not closed — HIGH** | Source correctly filters maximum `status == deployed` at [operator-assertion-rotation.ps1:44](/E:/vw/review-l0/tools/deploy/operator-assertion-rotation.ps1:44) and reads its values with `--revision` at [deploy.ps1:921](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:921). But wrapper wiring remains untested, and newer failed/pending revisions may already have partially changed live objects. Silently selecting older deployed values is not proof of current pod state. |
| 3 | **Not closed — MEDIUM** | Preview early return remains at [deploy.ps1:916](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:916). Preview assumes no Mongo release at [deploy.ps1:848](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:848), then unconditionally plans two carried overrides at `:1889–1905`. First-install Execute carries none; established enforced-cell Execute runs one upgrade at `:1947–1971`. Test asserts only preview’s two-command fiction at [deploy.test.mjs:1234](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs:1234). |
| 4 | **Genuinely closed — LOW** | Both profiles declared at [helm-runtime-chart.test.mjs:5146](/E:/vw/review-l0/tools/deploy/helm-runtime-chart.test.mjs:5146). Rotated render and both assertions execute inside both iterations at [helm-runtime-chart.test.mjs:5460](/E:/vw/review-l0/tools/deploy/helm-runtime-chart.test.mjs:5460). Default-template-only regression now fails. |
| 5 | **Genuinely closed for named defect — MEDIUM** | Grammar `^[A-Za-z0-9._-]+$` at [operator-assertion-rotation.ps1:37](/E:/vw/review-l0/tools/deploy/operator-assertion-rotation.ps1:37), applied before phases at [deploy.ps1:345](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:345). Behaviour table rejects braces, quotes, backslashes, placeholder, empty/blank and separators at [deploy.test.mjs:1367](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs:1367). Repeated nonce remains declared live-state ceiling at [runbook:1076](/E:/vw/review-l0/docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md:1076). |
| 6 | **Genuinely closed — LOW** | Padding commentary now correctly says both consumers trim at [helm-runtime-chart.test.mjs:5397](/E:/vw/review-l0/tools/deploy/helm-runtime-chart.test.mjs:5397), with truthful assertion message at `:5417`. Deploy commentary correctly calls its rule deliberately tighter at [deploy.ps1:330](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:330). |

### A–G

**A.** Settled histories: deployed → selected; failed/superseded/pending → skipped; successful rollback → new deployed rollback revision selected. Fixtures cover normal, failed, successful atomic rollback, and no-deployed history at [deploy.test.mjs:1287](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs:1287). Missing: mixed `deployed + pending-upgrade`, failed rollback, and actual wrapper command behavior. Helm creates pending history before applying resources, applies objects before final status, then marks failure/rolls back; therefore pending/failed history can coexist with partially changed pods. [Helm upgrade source](https://github.com/helm/helm/blob/v4.1.4/pkg/action/upgrade.go#L379-L549), [rollback source](https://github.com/helm/helm/blob/v4.1.4/pkg/action/rollback.go). A constant wrong Execute kid still keeps suite green.

**B.** No command-plan equivalence. Preview and Execute differ for both ordinary states: first install and established enforced release. Equivalence is not compared by test; only preview text is asserted. Old early return survives as marker-return at `ps1:916`.

**C.** Closed strictly. Cost-cell and default templates are mutually exclusive, and both receive the rotated override plus inline-env assertions. Default-overlay-only hardcode fails default iteration.

**D.** Named cases closed by executed helper predicates: `{}`, both quote types, backslash, placeholder and empty all fail; valid values pass, defeating constant-true/false mutations. No shell-quoting workaround used. Repeated nonce remains documented ceiling requiring live annotation comparison.

**E.** Three identified false comments corrected. New terminal-LF issue below does not undo those specific corrections.

**F.** PowerShell suite: 37 → 39 tests. Added helper behaviour tests at `:1287` and `:1367`. Three old source-string assertions were removed and replaced by stronger preview-plan assertions—but Execute wrapper remains uncovered. Chart suite remains 164 dynamic tests. Its 21 deleted lines are comments plus assertion body moved inside the two-profile loop; neither assertion was lost or weakened. Given baseline, `deploy:config:test` becomes 572.

**G.** Exact scope: five permitted files only. No generated file edited. Both runtime bundles, both source overlays, renderer and parity auditor are identical parent-to-tip; therefore prior byteDelta 0 remains unchanged. Staging profile generator, input and all three generated outputs are also identical, preserving prior “up to date” result. Parity covers both bundles at [audit-helm-runtime-bundle-parity.mjs:11](/E:/vw/review-l0/tools/deploy/audit-helm-runtime-bundle-parity.mjs:11); profile check is [package.json:162](/E:/vw/review-l0/package.json:162). Node checks not rerun: no dependencies, and read-only instruction forbids their temporary outputs.

### New finding

**LOW — terminal LF bypasses claimed grammar.** PowerShell/.NET `$` matches before one final newline, so `"a\n"` passes [operator-assertion-rotation.ps1:37](/E:/vw/review-l0/tools/deploy/operator-assertion-rotation.ps1:37). Read-only probe returned `True`; mutation table omits LF. Both consumers trim it, so no wrong-kid outage, but allowed-character/whitespace claims are false. Use `\z`; add terminal-LF case.

### Test boundary

Could have been tested locally:

- Actual wrapper with injected/fake Helm history and values.
- Execute-versus-preview plan comparison.
- Refusal when a newer failed/pending revision exists.
- Terminal-LF grammar mutation.
- Mongo specialised-validator gap—declared ceiling, but local.

Needs real cell:

- Actual Secret Manager ring membership.
- CSI refresh, pod rollout and live active-kid state.
- Approval success through each rotation transition.
- Nonce freshness versus live pod annotation.
- Real failed/partial Helm convergence and rollback behavior.

### Review record

- **Intent:** Round-6 adversarial re-review.
- **Scope:** `80d9dd8c` versus `79f0d1bc`; findings 1–6 and A–G.
- **Coordinator decision:** `changes-required`.
- **Worker sequence:** Three independent read-only reviews, then coordinator reconciliation.
- **Files read:** Required context, five changed files, relevant templates, generators, parity/profile scripts and package scripts.
- **Files changed:** None.
- **Confidence:** High.
- **Risk:** Dynamic Node gates unexecuted.
- **Next action:** Behaviour-test full Execute wrapper and shared plan composition; fail closed on unsettled Helm history; replace regex `$` with `\z`.
[2mtokens used[0m
219,071
Verdict: `changes-required`.

Current code improves settled-history selection. Four earlier items not all closed: findings 1–3 remain blocking. Finding 4 closes the repeated profile defect.

### Findings 1–6

| # | Status | Evidence |
|---|---|---|
| 1 | **Not closed — HIGH** | Selector/parser helpers are behaviour-tested, but actual sticky-kid wrapper is not. Every orchestrator run uses `-DryRun` at [deploy.test.mjs:1103](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs:1103), exiting at [deploy.ps1:916](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:916). Changing Execute-only return at `:944` to constant `wrongkid`, removing `--revision`, or ignoring selected revision keeps added tests green. |
| 2 | **Not closed — HIGH** | Source correctly filters maximum `status == deployed` at [operator-assertion-rotation.ps1:44](/E:/vw/review-l0/tools/deploy/operator-assertion-rotation.ps1:44) and reads its values with `--revision` at [deploy.ps1:921](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:921). But wrapper wiring remains untested, and newer failed/pending revisions may already have partially changed live objects. Silently selecting older deployed values is not proof of current pod state. |
| 3 | **Not closed — MEDIUM** | Preview early return remains at [deploy.ps1:916](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:916). Preview assumes no Mongo release at [deploy.ps1:848](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:848), then unconditionally plans two carried overrides at `:1889–1905`. First-install Execute carries none; established enforced-cell Execute runs one upgrade at `:1947–1971`. Test asserts only preview’s two-command fiction at [deploy.test.mjs:1234](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs:1234). |
| 4 | **Genuinely closed — LOW** | Both profiles declared at [helm-runtime-chart.test.mjs:5146](/E:/vw/review-l0/tools/deploy/helm-runtime-chart.test.mjs:5146). Rotated render and both assertions execute inside both iterations at [helm-runtime-chart.test.mjs:5460](/E:/vw/review-l0/tools/deploy/helm-runtime-chart.test.mjs:5460). Default-template-only regression now fails. |
| 5 | **Genuinely closed for named defect — MEDIUM** | Grammar `^[A-Za-z0-9._-]+$` at [operator-assertion-rotation.ps1:37](/E:/vw/review-l0/tools/deploy/operator-assertion-rotation.ps1:37), applied before phases at [deploy.ps1:345](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:345). Behaviour table rejects braces, quotes, backslashes, placeholder, empty/blank and separators at [deploy.test.mjs:1367](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs:1367). Repeated nonce remains declared live-state ceiling at [runbook:1076](/E:/vw/review-l0/docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md:1076). |
| 6 | **Genuinely closed — LOW** | Padding commentary now correctly says both consumers trim at [helm-runtime-chart.test.mjs:5397](/E:/vw/review-l0/tools/deploy/helm-runtime-chart.test.mjs:5397), with truthful assertion message at `:5417`. Deploy commentary correctly calls its rule deliberately tighter at [deploy.ps1:330](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:330). |

### A–G

**A.** Settled histories: deployed → selected; failed/superseded/pending → skipped; successful rollback → new deployed rollback revision selected. Fixtures cover normal, failed, successful atomic rollback, and no-deployed history at [deploy.test.mjs:1287](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs:1287). Missing: mixed `deployed + pending-upgrade`, failed rollback, and actual wrapper command behavior. Helm creates pending history before applying resources, applies objects before final status, then marks failure/rolls back; therefore pending/failed history can coexist with partially changed pods. [Helm upgrade source](https://github.com/helm/helm/blob/v4.1.4/pkg/action/upgrade.go#L379-L549), [rollback source](https://github.com/helm/helm/blob/v4.1.4/pkg/action/rollback.go). A constant wrong Execute kid still keeps suite green.

**B.** No command-plan equivalence. Preview and Execute differ for both ordinary states: first install and established enforced release. Equivalence is not compared by test; only preview text is asserted. Old early return survives as marker-return at `ps1:916`.

**C.** Closed strictly. Cost-cell and default templates are mutually exclusive, and both receive the rotated override plus inline-env assertions. Default-overlay-only hardcode fails default iteration.

**D.** Named cases closed by executed helper predicates: `{}`, both quote types, backslash, placeholder and empty all fail; valid values pass, defeating constant-true/false mutations. No shell-quoting workaround used. Repeated nonce remains documented ceiling requiring live annotation comparison.

**E.** Three identified false comments corrected. New terminal-LF issue below does not undo those specific corrections.

**F.** PowerShell suite: 37 → 39 tests. Added helper behaviour tests at `:1287` and `:1367`. Three old source-string assertions were removed and replaced by stronger preview-plan assertions—but Execute wrapper remains uncovered. Chart suite remains 164 dynamic tests. Its 21 deleted lines are comments plus assertion body moved inside the two-profile loop; neither assertion was lost or weakened. Given baseline, `deploy:config:test` becomes 572.

**G.** Exact scope: five permitted files only. No generated file edited. Both runtime bundles, both source overlays, renderer and parity auditor are identical parent-to-tip; therefore prior byteDelta 0 remains unchanged. Staging profile generator, input and all three generated outputs are also identical, preserving prior “up to date” result. Parity covers both bundles at [audit-helm-runtime-bundle-parity.mjs:11](/E:/vw/review-l0/tools/deploy/audit-helm-runtime-bundle-parity.mjs:11); profile check is [package.json:162](/E:/vw/review-l0/package.json:162). Node checks not rerun: no dependencies, and read-only instruction forbids their temporary outputs.

### New finding

**LOW — terminal LF bypasses claimed grammar.** PowerShell/.NET `$` matches before one final newline, so `"a\n"` passes [operator-assertion-rotation.ps1:37](/E:/vw/review-l0/tools/deploy/operator-assertion-rotation.ps1:37). Read-only probe returned `True`; mutation table omits LF. Both consumers trim it, so no wrong-kid outage, but allowed-character/whitespace claims are false. Use `\z`; add terminal-LF case.

### Test boundary

Could have been tested locally:

- Actual wrapper with injected/fake Helm history and values.
- Execute-versus-preview plan comparison.
- Refusal when a newer failed/pending revision exists.
- Terminal-LF grammar mutation.
- Mongo specialised-validator gap—declared ceiling, but local.

Needs real cell:

- Actual Secret Manager ring membership.
- CSI refresh, pod rollout and live active-kid state.
- Approval success through each rotation transition.
- Nonce freshness versus live pod annotation.
- Real failed/partial Helm convergence and rollback behavior.

### Review record

- **Intent:** Round-6 adversarial re-review.
- **Scope:** `80d9dd8c` versus `79f0d1bc`; findings 1–6 and A–G.
- **Coordinator decision:** `changes-required`.
- **Worker sequence:** Three independent read-only reviews, then coordinator reconciliation.
- **Files read:** Required context, five changed files, relevant templates, generators, parity/profile scripts and package scripts.
- **Files changed:** None.
- **Confidence:** High.
- **Risk:** Dynamic Node gates unexecuted.
- **Next action:** Behaviour-test full Execute wrapper and shared plan composition; fail closed on unsettled Helm history; replace regex `$` with `\z`.
