const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const base = __dirname;
const repo = path.resolve(base, '../../../../..');
const review = 'C:/Users/rahul/.codex/worktrees/customer-native-signin/veyviz-mobile-app-v2';
const run = path.join(review, 'artifacts/deploy/veyviz-staging-greenfield/customer-native-44d8dfb14df7-20261004-prep01');
const hash = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const read = p => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
const ref = p => ({path:p.replace(/\\/g,'/'),sha256:hash(p),bytes:fs.statSync(p).size});
const manifest = read(path.join(run, 'image-signing-manifest.json'));
const records = manifest.records;
const submissions = records.filter(r => fs.existsSync(path.join(run,'image-signing-builds',r.key+'.submitted.json')));
const pending = records.filter(r => !submissions.includes(r));
if (records.length !== 38 || submissions.length !== 15 || pending.length !== 23) throw new Error('Saved manifest/submission counts changed');
const receipt = {
  kind:'signed_release_minimum_remedy_readonly', capturedAt:new Date().toISOString(), target:'veyviz-staging',
  scope:'NEW evidence leaves only; no source edits, cloud build, new runtime, image pull/tag/push, signing, login or deployment.',
  release:{runId:path.basename(run),manifest:ref(path.join(run,'image-signing-manifest.json')),records:38,submitted:15,success:14,failed:1,pending:23,
    pendingKeys:pending.map(r=>r.key),summaryExists:fs.existsSync(path.join(run,'image-signing-summary.json')),
    lateBatchReadback:{key:'kubectl',buildId:'aaa4af94-e671-4461-b44c-3155af32b30d',status:'SUCCESS',qualification:'Saved read-only Cloud Build describe proves success; submitted file exists but final local build readback was skipped after Keycloak throw.'}},
  failed:{buildId:'47fb44ff-8dd7-4d7a-bc95-53040bec0b60',status:'FAILURE',step:'write-vulnerability-policy',exitCode:1,
    reason:'Five Keycloak package acceptance rows expired October3; policy generation failed before a fresh scan. A further bcprov exception expired October5.'},
  substantiveFindings:{keycloak:{digest:'sha256:f98632fcdbea7bedf10390b827932923376b37640c2db09cf567365620619a45',
    netty:{version:'4.1.136.Final',finding:'GHSA-c4c3-7fpv-j4q5',severity:'Critical',fixedVersion:'4.1.137.Final'},
    bcprov:{version:'1.84',finding:'GHSA-9pwp-9qqc-pr26',severity:'Critical',fixedVersion:'1.85'},
    pcre2:{version:'10.40-6.el9',findings:['CVE-2026-89161','CVE-2026-86145'],severity:'High',fixedVersion:null,remedy:'Remove redundant expired named rows while retaining only-fixed:true and critical threshold.'}},
    tailscale:{images:['tailscale-operator','tailscale-proxy'],version:'v1.102.4',packages:['libcrypto3','libssl3'],versionInstalled:'3.5.7-r0',findings:['CVE-2026-63073','CVE-2026-75803'],severity:'Critical',fixedVersion:'3.5.8-r0',remedy:'Identify and verify vendor replacement immutable digests; mirror only these affected support images.'},
    redis:{image:'redis-publisher-gateway',finding:'CVE-2026-85091',package:'zlib',severity:'High',fixedVersion:null,remedy:'Remove redundant expired named exception, then let unchanged current scanner policy decide; no image rebuild justified by this retained finding.'}},
  candidate:{reviewHead:'3fea6d382333c88bef3b7509826231444a3d21e0',publishedHead:'44d8dfb14df7323319e93c528d8ca0af7bd1e4ae',publicationState:'Local security candidate unpublished/unbuilt/undeployed',
    vendorIndex:'sha256:37dbaf6f0722c9ec246335f36e1ef8b2e6cb960f7c27e0d8c615121a3d475a85',vendorVersion:'26.7.5',freshRegistry:ref(path.join(base,'V05-keycloak-candidate-fresh-registry-20261006.json')),
    policy:'Deletes seven obsolete Keycloak rows and nine expired Redis/Tailscale rows. Does not extend dates, lower severity, disable signing or change only-fixed.',
    compatibility:{proven:'Real 26.7.4 owner provisioning, direct grant, refresh and logout revocation; same unchanged owner REST/client schema and basic scope contract.',unproven:'Actual26.7.5 authentication compatibility; fresh derived replacement SBOM/Grype scan and signing.'}},
  minimumSourceLocations:[
    {path:'docker/keycloak/Dockerfile',line:3,action:'Adopt reviewed immutable26.7.5vendor base only after candidate scan/compat proof; rebuild only affected derivedKeycloak.'},
    {path:'cloudbuild.sign-image.yaml',line:113,action:'Adopt reviewed deletion of obsolete/expired rows. Preserve expiry validation, class/image/package scope, only-fixed, fail-oncritical and KMS/signature/provenance/evidence gates. Correct obsolete test filename comment at85.'},
    {path:'cloudbuild.external-images.yaml',line:158,action:'Replace only verified immutable Tailscale operator/proxy upstream pins; no blanket support or unchangedfirstparty rebuild.'},
    {path:'tools/deploy/validate-supply-chain-signing-config.test.mjs',line:203,action:'Remove test expectation requiring obsoleteKeycloakfirstparty exemption; add failclosedpolicy cases below.'},
    {path:'tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1',line:1990,action:'Minimal canonical signing continuation: retain build receipts, reconcile submitted terminal builds and authenticated evidence objects before resubmission, persist partial proof after each success; final38recordassertion unchanged. Builds currently always rebuild/mirror and signing currently always resubmits; do not blindlyrerunAll/Builds.'},
    {path:'tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1',line:2105,action:'Reuse only exact verified image/source/origin/config/KMS/policy-compatible SUCCESS+threeobjects; refuse changed/missing/corrupt tuple before effects. New reviewedcontext must preserve oldfailedreceipts.'}
  ],
  verification:{completed:[
    {command:'node --max-old-space-size=128 --test tools/deploy/validate-supply-chain-signing-config.test.mjs tools/deploy/generate-image-signing-manifest.test.mjs',workspace:review,head:'3fea6d382333c88bef3b7509826231444a3d21e0',passed:18,exitCode:0,execChunk:'d925ae'},
    {command:"node --max-old-space-size=128 --test --test-name-pattern='runtime enumerates|runtime can reuse signed images|reviewed build image set' tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs",workspace:review,passed:3,exitCode:0,execChunk:'cd9b16'}],
    newPolicyCases:['Expired matchingrow rejects before scan even at date boundary; expired unrelatedimage/class row does not silently become an ignore.', 'No named Keycloakfirstparty exemptions; no expired Redis/Tailscale rows; class+image+package+ID matching stays exact.', 'Fixable Critical Netty/bcprov/Tailscale fixtures fail; fixedreplacementfixtures pass unchangedthreshold; no-fix PCRE2/Redis follows existingonly-fixed policy; other Critical findings stillblock.'],
    newContinuationCases:['ValidSUCCESS+threeauthenticatedobjects causeszerojobs; already-submittedterminalkubectl is readbackwithoutresubmit.', 'Failed/replacedKeycloak gets freshjob; onlymissing23 records submit; preserve priorattempts.', 'Image/source/origin/config/KMS/policy or objecthash mismatch refuses beforeeffects; final38uniqueproofs required; secondcontinuationzerojobs.'],
    stillRequired:['Fresh derived replacement CycloneDX SBOM and currentDB pinnedGrype scan, then normal KMSsignatureverification/provenanceattestation/evidenceobject gates.', 'Real26.7.5nativeclient provisioning+directgrant+refresh/logout revocation and WebPKCE compatibility after root releases localruntime lease.', 'PatchedTailscale immutablevendor evidence and freshscans.', 'Review/publish narrowlyapprovedsecurityfix and canonicalcontinuation, then separate stagingrollout approval.'],
    scannerAvailability:{trivy:false,syft:false,grype:false,docker:true,qualification:'Fresh publicQuay scanner inventoryGET completed. Scanner CLIs absent; no container scanner started during heldruntime lease. Canonical scanner isSyft+Grype, notTrivy.'}},
  device:{serial:'RZ8RB02EZ6B',command:'adb -s RZ8RB02EZ6B devices -l',state:'device',product:'f22ins',model:'SM_E225F',device:'f22',transportId:1,execChunk:'1f9848',qualification:'One serialscopedinventorycheck only; no login or Chrome.'},
  refs:['V05-native-release-dependency-20261006.json','customer-native-keycloak-signing-failure-20261005.json','customer-native-keycloak-retained-scan-proof-20261005.json','customer-native-expired-exception-triage-20261005.json','customer-native-keycloak-candidate-checkpoint-20261005.json','customer-native-policy-keycloak-2026-10-04T04-27-41.409Z-3556a91d-0b63-4254-aa77-43ecddf8bdf5.json','local-keycloak-runtime-2026-10-04T04-27-09.987Z-1934270a-5619-49ec-8b69-7f88f3bd0149.json'].map(n=>ref(path.join(base,n))),
  conclusion:'Native functional repair does not require aKeycloakupgrade, but selected signedrelease requires targetedsecurityreplacement and proven gates. No readygreenrolloutpacket. No bypass or unchangedimageblanketrebuild.'
};
const out = path.join(base,'V05-signed-release-remedy-20261006.json');
fs.writeFileSync(out, JSON.stringify(receipt,null,2)+'\n');
console.log(JSON.stringify({path:out,sha256:hash(out),records:records.length,submitted:submissions.length,pending:pending.length}));
