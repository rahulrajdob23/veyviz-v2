#!/usr/bin/env bash
# Cloud-only focused qualification of the additive executor boundary.
set -euo pipefail
test "$#" = 0
: "${SOURCE_REVISION:?}" "${SOURCE_TREE:?}" "${BUILD_ID:?}"
test "$(git rev-parse HEAD)" = "$SOURCE_REVISION"
test "$(git rev-parse 'HEAD^{tree}')" = "$SOURCE_TREE"
test -z "$(git status --porcelain)"
umask 077
python3 - <<'PY'
import importlib.util,json,os,pathlib,re,subprocess,sys,unittest
build=os.environ['BUILD_ID']
assert re.fullmatch(r'[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}',build)
root=pathlib.Path('/workspace/artifacts/i5-executor-q')
root.mkdir(mode=0o700)
def load(name,path):
    spec=importlib.util.spec_from_file_location(name,path)
    module=importlib.util.module_from_spec(spec)
    sys.modules[name]=module
    spec.loader.exec_module(module)
    return module
def run(label,module,suite,expected):
    assert suite.countTestCases()==expected, label+'_SOURCE_COUNT_CHANGED'
    with (root/(label+'.log')).open('x') as stream:
        result=unittest.TextTestRunner(stream=stream,verbosity=2).run(suite)
    ok=result.wasSuccessful() and result.testsRun==expected and not result.skipped and not result.expectedFailures and not result.unexpectedSuccesses
    value={'kind':'i5-executor-source-stage-v1','stage':label,'tests':result.testsRun,'expected':expected,'failures':len(result.failures),'errors':len(result.errors),'skipped':len(result.skipped),'expectedFailures':len(result.expectedFailures),'unexpectedSuccesses':len(result.unexpectedSuccesses),'exitCode':0 if ok else 1,'sourceFixtureOnly':True,'runtimeAcceptance':False}
    (root/(label+'.json')).write_text(json.dumps(value,sort_keys=True)+'\n')
    (root/(label+'.status')).write_text(str(value['exitCode']))
    print(json.dumps(value,sort_keys=True),flush=True)
    return ok
factory=load('executor_q_factory','tools/deploy/i5-original17/current-producer-request-factory.test.py')
baseline=load('executor_q_baseline','tools/deploy/i5-original17/current-prerequisite-live-baseline.test.py')
outer=load('executor_q_outer','tools/deploy/i5-original17/current-producer-outer-admission.test.py')
bridge=load('executor_q_bridge','tools/deploy/mobile-csa-bridge-control.test.py')
checks=[run('q-factory',factory,unittest.defaultTestLoader.loadTestsFromTestCase(factory.Factory),9),run('q-baseline',baseline,unittest.defaultTestLoader.loadTestsFromTestCase(baseline.LiveBaselineTests),8),run('q-outer',outer,unittest.defaultTestLoader.loadTestsFromTestCase(outer.CurrentProducerOuterAdmission),18)]
legacy=unittest.TestSuite()
for name in ('test_i5_both_phases_submit_exact_request_once','test_i5_guard_index_and_unqualified_plan_changes_refuse','test_i5_admission_cannot_spend_recovery_reserve','test_regional_i5_common_admission_rejects_wrong_location','test_i5_request_extra_step_or_secret_refused','test_i5_actual_ledger_provider_and_input_pins','test_i5_gateway_baseline_and_scope_refused_from_valid_floor','test_i5_full_suite_fixture_closure_and_tamper_refusal'):
    legacy.addTest(bridge.I5TwoPhaseCapsuleTests(name))
legacy.addTests(unittest.defaultTestLoader.loadTestsFromTestCase(bridge.I5QualifiedSuccessorBindingTests))
legacy.addTests(unittest.defaultTestLoader.loadTestsFromTestCase(bridge.I5RuntimeCaptureDescriptorTests))
checks.append(run('q-legacy',bridge,legacy,13))
with (root/'q-assets.tap').open('x') as stream:
    completed=subprocess.run(['node','--test','--test-reporter=tap','tools/deploy/i5-original17/current-producer-assets.test.mjs'],stdout=stream,stderr=subprocess.STDOUT,timeout=300)
tap=(root/'q-assets.tap').read_text().splitlines()
metrics={key:next((int(line.split()[-1]) for line in tap if re.fullmatch('# '+key+r' [0-9]+',line)),None) for key in ['tests','pass','fail','cancelled','skipped','todo']}
asset_ok=completed.returncode==0 and metrics=={'tests':7,'pass':7,'fail':0,'cancelled':0,'skipped':0,'todo':0}
asset={'kind':'i5-executor-source-stage-v1','stage':'q-assets','tests':metrics['tests'],'expected':7,'failures':metrics['fail'],'errors':0 if asset_ok else 1,'skipped':metrics['skipped'],'expectedFailures':metrics['todo'],'unexpectedSuccesses':0,'exitCode':0 if asset_ok else 1,'sourceFixtureOnly':True,'runtimeAcceptance':False}
(root/'q-assets.json').write_text(json.dumps(asset,sort_keys=True)+'\n');(root/'q-assets.status').write_text(str(asset['exitCode']));print(json.dumps(asset,sort_keys=True),flush=True);checks.append(asset_ok)
actual=[json.loads((root/(name+'.json')).read_text()) for name in ['q-factory','q-baseline','q-outer','q-legacy','q-assets']]
summary={'kind':'i5-executor-source-summary-v1','factory':actual[0]['tests'],'baseline':actual[1]['tests'],'outer':actual[2]['tests'],'legacy':actual[3]['tests'],'assets':actual[4]['tests'],'tests':sum(value['tests'] or 0 for value in actual),'skipped':sum(value['skipped'] or 0 for value in actual),'sourceFixtureOnly':True,'runtimeAcceptance':False,'exitCode':0 if all(checks) else 1}
(root/'summary.json').write_text(json.dumps(summary,sort_keys=True)+'\n')
print(json.dumps(summary,sort_keys=True),flush=True)
raise SystemExit(summary['exitCode'])
PY
