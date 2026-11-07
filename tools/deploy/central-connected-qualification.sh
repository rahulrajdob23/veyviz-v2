#!/usr/bin/env bash
# Cloud-only source qualification. Each phase is a separate closed runner step.
set -uo pipefail
umask 077
phase=${1-}; id=${BUILD_ID-}
[[ "$id" =~ ^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$ ]] || exit 1
private=/run/veyviz-private/capture-central-qualification
out=/workspace/artifacts/central-qualification
key=160c087ff97f227d6ab5a67fb11b7a092531d52a0c513f8870b6a2bec21b7c6c
owned(){ [[ -d "$private" && ! -L "$private" && -f "$private/owner" && ! -L "$private/owner" && "$(cat "$private/owner")" = "$id" ]]; }
case "$phase" in
 verify-source)
  revision=${2-}; [[ "$revision" =~ ^[a-f0-9]{40}$ ]] || exit 1
  [[ "$(git rev-parse --verify HEAD^{commit})" = "$revision" && "$(git rev-parse HEAD^{tree})" = "$(git rev-parse "$revision^{tree}")" && -z "$(git status --porcelain)" ]] || exit 1
  mkdir -p /run/veyviz-private /workspace/artifacts; [[ ! -L /run/veyviz-private && ! -e "$private" && ! -e "$out" ]] || exit 1
  mkdir "$private" "$out"; printf %s "$id" >"$private/owner" ;;
 dependencies)
  owned || exit 1
  ( set -euo pipefail; corepack enable pnpm; pnpm install --frozen-lockfile --ignore-scripts --filter veyviz-hub; node -e "require('js-yaml')"; apt-get update -qq; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq python3; python3 -c "import urllib.request;urllib.request.urlretrieve('https://get.helm.sh/helm-v4.1.4-linux-amd64.tar.gz','/workspace/helm.tar.gz')"; printf '%s  %s\n' 70b2c30a19da4db264dfd68c8a3664e05093a361cefd89572ffb36f8abfa3d09 /workspace/helm.tar.gz | sha256sum --check --strict; mkdir /workspace/helm-tools; tar -xzf /workspace/helm.tar.gz -C /workspace/helm-tools linux-amd64/helm ) >"$private/dependencies.log" 2>&1
  printf %s "$?" >"$out/dependencies.status" ;;
 whole-focused-tests)
  owned || exit 1
  ( set -euo pipefail; [[ "$(cat "$out/dependencies.status")" = 0 ]]; export PATH="/workspace/helm-tools/linux-amd64:$PATH"
   for item in live-index index source-cutover profile; do
    case "$item" in live-index) file=tools/deploy/central-prerequisite-live-index.test.cjs; expected=1;; index) file=tools/deploy/central-prerequisite-index.test.cjs; expected=8;; source-cutover) file=tools/deploy/source-cutover-indexes.test.mjs; expected=2;; profile) file=tools/deploy/central-connected-profile.test.cjs; expected=61;; esac
    node --test --test-reporter=tap "$file" >"$private/$item.tap" 2>&1
    node -e 'const fs=require("fs"),a=require("assert/strict"),s=fs.readFileSync(process.argv[1],"utf8"),n=Number(process.argv[2]);for(const [k,v] of [["tests",n],["pass",n],["fail",0],["skipped",0],["todo",0]]){const m=[...s.matchAll(new RegExp("^# "+k+" ([0-9]+)\\s*$","gm"))];a.equal(m.length,1);a.equal(Number(m[0][1]),v)}' "$private/$item.tap" "$expected"
   done
   for title in 'fresh post-Ledger baseline passes only with coherently rebound policy and admission' 'fresh baseline refuses old admission revision and old values hash separately' 'fresh baseline refuses the old source permit revision even with a reviewed new policy hash' 'refuses the obsolete three-step image recipe from a valid policy'; do grep -Fx "# Subtest: $title" "$private/profile.tap" >/dev/null; done
   for revision in 0 -1 1.5 9007199254740992 265 null; do grep -Fx "# Subtest: rejects malformed central baseline revision $revision" "$private/profile.tap" >/dev/null; done
   for role in iam indexes recovery; do for field in baselineRevision baselineSha256; do grep -Fx "# Subtest: fresh baseline refuses old $role $field from a valid admission" "$private/profile.tap" >/dev/null; done; done
   grep -Fx "# Subtest: Alerts ingress update requires the exact existing policy and its reviewed preimage" "$private/profile.tap" >/dev/null
   printf '%s\n' '{"kind":"central-index-focused-check-v1","liveIndexTests":1,"indexTests":8,"sourceCutoverTests":2,"profileTests":61,"passed":72,"skipped":0,"todo":0,"runtimeAcceptance":false}' >"$out/counts.json"
  ) >"$private/tests.log" 2>&1
  printf %s "$?" >"$out/tests.status" ;;
 boundary-tests)
  owned || exit 1
  ( set -euo pipefail; [[ "$(cat "$out/tests.status")" = 0 ]]
   python3 - <<'PYTEST'
import importlib.util,json,pathlib,unittest
base=pathlib.Path('tools/deploy');suite=unittest.TestSuite()
for name,expected in [('central-connected-admission.test.py',5),('central-connected-admission-input.test.py',5),('central-connected-image-contract.test.py',8)]:
 spec=importlib.util.spec_from_file_location('qualification_'+name.replace('.','_').replace('-','_'),base/name);module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
 selected=unittest.defaultTestLoader.loadTestsFromModule(module)
 if selected.countTestCases()!=expected:raise RuntimeError('central_boundary_python_count_changed')
 suite.addTests(selected)
result=unittest.TextTestRunner(verbosity=2).run(suite)
if result.testsRun!=18 or not result.wasSuccessful() or result.skipped or result.expectedFailures or result.unexpectedSuccesses:raise RuntimeError('central_boundary_python_failed')
PYTEST
   node --test --test-reporter=tap tools/deploy/central-connected-runtime.test.cjs >"$private/boundary-runtime.tap" 2>&1
   PROJECT_ID=veyviz-staging node tools/deploy/reports-image-update.test.cjs >"$private/boundary-reports.log" 2>&1
   node -e 'const fs=require("fs"),a=require("assert/strict"),s=fs.readFileSync(process.argv[1],"utf8"),get=k=>{const m=[...s.matchAll(new RegExp("^# "+k+" ([0-9]+)\\s*$","gm"))];a.equal(m.length,1);return Number(m[0][1])},n=get("tests");a(n>0);a.equal(get("pass"),n);for(const k of ["fail","skipped","todo"])a.equal(get(k),0);for(const title of ["refuses foreign account from a valid provider example","binds private volume declarations in the same complete runner recipe"])a(s.includes("# Subtest: "+title+"\n"));const reports=fs.readFileSync(process.argv[3],"utf8").split(String.fromCharCode(10)).filter(line=>line.startsWith("{\"kind\":\"reports-image-update-finite-cloud-fixtures\"")).map(line=>JSON.parse(line));a.equal(reports.length,1);const legacy=reports[0];a.equal(legacy.complete,true);a(Number.isInteger(legacy.tests)&&legacy.tests>0);for(const key of ["runtimeMutations","providerRequests","sendRequests"])a.equal(legacy[key],0);fs.writeFileSync(process.argv[2],JSON.stringify({kind:"central-boundary-source-check-v1",pythonTests:18,nodeTests:n,reportsHelperTests:legacy.tests,passed:true,skipped:0,todo:0,runtimeAcceptance:false})+"\n",{flag:"wx"})' "$private/boundary-runtime.tap" "$out/boundary.json" "$private/boundary-reports.log"
  ) >"$private/boundary.log" 2>&1
  printf %s "$?" >"$out/boundary.status" ;;
 fetch-retention-key)
  gcloud storage cp "gs://veyviz-staging-release-evidence/release-evidence/stg133-20261010-r01/cloud-inputs/b4c1bc8a-b065-4d10-9a69-59683d59777f/assets/$key.bin" /workspace/retention-public.pem --project=veyviz-staging --quiet || exit 1
  printf '%s  %s\n' "$key" /workspace/retention-public.pem | sha256sum --check --strict ;;
 seal-private-output)
  owned || exit 1
  node -e 'const fs=require("fs");fs.writeFileSync("/workspace/central-qualification-seal.json",JSON.stringify({roots:[process.argv[1]],publicKey:{path:"/workspace/retention-public.pem",sha256:process.argv[2]},buildId:process.env.BUILD_ID,attempt:"stg133-20261010-"+process.env.BUILD_ID}),{flag:"wx"})' "$private" "$key" || exit 1
  node tools/deploy/cloud-runtime/seal-runtime-originals.mjs /workspace/central-qualification-seal.json "$out/originals.sealed.json" >/dev/null ;;
 cleanup-private-output)
  owned && [[ -s "$out/originals.sealed.json" ]] || exit 1
  rm -r -- "$private" && [[ ! -e "$private" ]] && printf 0 >"$out/cleanup.status" ;;
 retain-safe-results)
  [[ "$(cat "$out/cleanup.status")" = 0 ]] || exit 1
  gcloud storage cp --if-generation-match=0 --recursive "$out" "gs://veyviz-staging-release-evidence/release-evidence/central-13-index-focused/$id/" --project=veyviz-staging --quiet ;;
 require-passed)
  [[ "$(cat "$out/dependencies.status")" = 0 && "$(cat "$out/tests.status")" = 0 && "$(cat "$out/boundary.status")" = 0 && "$(cat "$out/cleanup.status")" = 0 && -s "$out/counts.json" && -s "$out/boundary.json" ]] ;;
 *) exit 1 ;;
esac
