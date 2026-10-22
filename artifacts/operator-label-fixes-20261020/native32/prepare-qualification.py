"""Prepare the root-owned Cloud qualification request; no submission or product execution."""
import json
from pathlib import Path

out = Path(__file__).resolve().parent
recipe = json.loads((out.parent / 'native31/checks.request.json').read_text(encoding='utf-8-sig'))
recipe.pop('source', None)  # Root must bind its frozen source, never native31's old archive.
recipe['tags'] = ['operator-label-native32-label-checks']
contracts = [
    'src/redesign-v2/state/records.contract.test.mjs',
    'src/redesign-v2/alerts/alertProjection.contract.test.mjs',
    'src/redesign-v2/alerts/alertDetailProjection.contract.test.mjs',
    'src/redesign-v2/live/cameraDetailProjection.contract.test.mjs',
]
renders = [
    'tests/render/v2/alert-detail.render.test.tsx',
    'tests/render/v2/evidence-viewer.render.test.tsx',
    'tests/render/v2/vehicle-visit-evidence.render.test.tsx',
    'tests/render/v2/redesign-v2-app.render.test.tsx',
    'tests/render/v2/camera-detail.render.test.tsx',
]
required = [
    'keeps English configured labels and an independent replay warning through detail and evidence navigation',
    'retains the exact English configured alert title independently of replay while media is unavailable',
    'retains the English replay warning while evidence loads or fails and never infers it from a camera name',
    'preserves the exact configured camera name in the evidence caption',
    'preserves the English configured alert title and independent replay warning for linked alert evidence',
    'English shell preserves scoped camera naming and registry availability true',
    'English shell preserves scoped camera naming and registry availability false',
    'English camera detail preserves exact configured code-like camera and alert names',
]
pattern = '^AlertDetailScreen |^EvidenceViewerScreen |^vehicle visit evidence ownership |English shell|English camera detail'
gate = "const fs=require('fs'),r=require('/workspace/results/mobile.json'),required=" + json.dumps(required) + ";const a=r.testResults.flatMap(s=>s.assertionResults);if(r.numTotalTestSuites!==5||r.numPassedTestSuites!==5||r.numFailedTestSuites||r.numFailedTests||!r.success||!required.every(n=>a.some(t=>t.title===n&&t.status==='passed'))||a.some(t=>t.status==='passed'&&/arabic/i.test(t.fullName)))process.exit(1)"
script = '''node -e 'const fs=require("fs"),c=require("crypto"),m=require("./source-manifest.json");for(const f of m.files)if(c.createHash("sha256").update(fs.readFileSync(f.path)).digest("hex")!==f.sha256)throw Error(f.path)'
mkdir -p /workspace/results
cp source-manifest.json /workspace/results/
( set -e
corepack enable pnpm
pnpm install --frozen-lockfile --filter veyviz-hub --filter @veyviz/mobile... --filter @veyviz/contracts... --filter @veyviz/shared...
pnpm --filter @veyviz/contracts build
pnpm --filter @veyviz/shared build
pnpm --filter @veyviz/mobile run typecheck
'''
script += "pnpm --filter @veyviz/mobile exec node --test --test-name-pattern='^English ' " + ' '.join(contracts) + ' > /workspace/results/contracts.tap 2>&1\n'
script += "node -e 'const s=require(\"fs\").readFileSync(\"/workspace/results/contracts.tap\",\"utf8\");if(!/^# pass 5$/m.test(s)||!/^# fail 0$/m.test(s))process.exit(1)'\n"
script += 'pnpm --filter @veyviz/mobile exec jest --config jest.config.cjs --runInBand --runTestsByPath ' + ' '.join(renders) + " --testNamePattern='" + pattern + "' --json --outputFile=/workspace/results/mobile.json\n"
script += 'node -e ' + "'" + gate.replace("'", "'\"'\"'") + "'\n"
script += ''')
rc=$$?
printf '%s' "$$rc" > /workspace/results/check-status
exit "$$rc"'''
recipe['steps'][0]['args'] = ['-cu', script]
recipe['steps'][1]['args'][1] = recipe['steps'][1]['args'][1].replace('/native31/', '/native32/')
(out / 'checks.request.template.json').write_text(json.dumps(recipe, indent=2) + '\n', encoding='utf-8')
(out / 'selection.json').write_text(json.dumps({
    'status': 'PREPARED_NOT_EXECUTED', 'sourceBinding': 'Root must inject frozen source.storageSource and source-manifest.json',
    'contracts': contracts, 'contractPattern': '^English ', 'expectedSelectedContractTests': 5,
    'renders': renders, 'renderPattern': pattern, 'mandatoryRenderTitles': required,
    'language': 'English only; nonmatching legacy tests intentionally excluded, never acceptance passes',
}, indent=2) + '\n', encoding='utf-8')
