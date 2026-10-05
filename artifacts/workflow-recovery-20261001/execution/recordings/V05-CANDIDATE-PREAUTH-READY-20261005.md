# V05 frozen candidate positive native preauth

Ready preparation only. No native owner, human code flow, IAM write, credential recovery, Legal mutation, browser, or external message has run in this child. V05 remains open.

Candidate: `f9a4c75787188da33fb32c012a7eed80cc393eea`; actual Web BUILD_ID `o1V4QCdKM3Oo6qxPLWgyH`.

- Child scope: `V05-candidate-preauth-scope-20261005.json`, SHA256 `c6cd116276a4a360c1b8ebf2cb7e97203f9aedbd3147f13d72d519121102900e`.
- Child admission: `V05-candidate-preauth-admission-20261005.json`, SHA256 `688185a81cae1c955a3d0abbdd428ede25ef0915a512e6c7047c5594d526b56e`.
- Wrapper SHA256: `79576d07244652e67d8fdeff62ee8b43ba19b697a1e117875066db57d7a4ab6b`.
- Monitor SHA256: `e36c0a3569f11026e1fa2c2b3dea7749a2aea8f6a019b4462ec81eea42c43dea`.
- Negative helper SHA256: `7351a6f6561532c178899292bc8de76aae6fda7d865722900aa48f01d9b5c30d`.

The historical parent `V05-standalone-current-scope.json` and helper-only `V05-derived-admission-20261005.json` remain byte-exact. The child changes only the finite 24 root-recorded source/build/admission pins, the prior 3 helper deltas, actual Web build ID, and the explicitly documented native A02 security transition. Three new child helper pins are added: all 1,548 actual pin hashes currently match.

The single bounded native Mongo snapshot used maxPoolSize 1, four-second query bounds, no owners, no initialization, and no writes. Its security CAS is `f06ecbbca3e7884708b8ac9b75a3361bcc562f817893f9dd5f9aac663157b550`, exactly the root preparation hash. Complete 6 roles, 25 memberships, and 6 bindings are retained. The child accepts only the pinned 3 role updatedAt changes and 15 regenerated membership identities/timestamps from `C04-A02-IAM-transition-forensic-20261005.json` SHA256 `b21e960aa651c45c64c487b8802dad022bb3c39a9b44a53adcbec43e7f779279`; current full BSON hashes, reconstructed original fields, the complete original membership multiset, and all six unchanged binding hashes are checked. There is no generic metadata exclusion or native restore.

The wrapper reuses the original `compose`, `dependencyReads`, `anonymousAdmission`, and owner setup. Native proof remains controlled existing operator/viewer principal dependency reads, actual anonymous Gateway/mobile HTTP 401, owned camera/recording reads, actual private Range 206 bytes, and native IAM/Topology/Recordings/RuntimeConfig owners. Authenticated browser/mobile HTTP, OIDC, signed SDK expiry/reissue, policy reduction/restore, and human revocation are future separately approved effects. The human consumer decision preserving Web/mobile private proxies and signed SDK expiry/reissue remains unchanged.

Pure admission checks reject unknown source paths, authAuthorized, extra grants, changed bindings, unknown helpers, unlisted metadata, changed source pins, and security-effect authorization. Four direct security-lineage negative inputs also fail. No runtime starts in these checks. The copied monitor passes its existing 8 command/identity/pressure/parser checks. The actual run separately requires fresh complete native security CAS before execution and after owned cleanup, exact source pins, current HEAD and build ID, exclusive root lease, inherited existing private keys, and monitor request/ACK. A positive preauth receipt cannot accept the V05 family.

## Exact commands after root grants the lease

Root must first seal C04 cleanup and reserve exclusive W06-clone ownership. Do not overlap the approved A02 clone run. Inherit only the existing `INTERNAL_SERVICE_TOKEN` and `WS_TICKET_SECRET` in process environment through the existing private environment custody; never print, save, regenerate, or place their values in argv. The following commands contain no secrets.

Set the root-only gates in the runner process environment:

```powershell
$env:V05_RUNTIME_GATE='ready'
$env:V05_EXCLUSIVE_RUNTIME='approved'
$env:V05_PREAUTH_ADMISSION='approved'
$env:V05_CANDIDATE_ADMISSION_SHA='688185a81cae1c955a3d0abbdd428ede25ef0915a512e6c7047c5594d526b56e'
```

Monitor process, with a new prefix and hidden window if started with Start-Process:

```powershell
rtk proxy powershell -NoProfile -File E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/recordings/V05-candidate-preauth-monitor-20261005.ps1 -Freeze E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/recordings/V05-candidate-preauth-scope-20261005.json -FreezeSHA256 c6cd116276a4a360c1b8ebf2cb7e97203f9aedbd3147f13d72d519121102900e -DerivedAdmission E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/recordings/V05-candidate-preauth-admission-20261005.json -DerivedAdmissionSHA 688185a81cae1c955a3d0abbdd428ede25ef0915a512e6c7047c5594d526b56e -Prefix E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/recordings/V05-candidate-positive-native-preauth-20261005-1
```

Runner must have a real PTY (`tty: true`) and launch within the monitor's 30-second request wait:

```powershell
rtk proxy node --max-old-space-size=512 E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/recordings/V05-candidate-preauth-20261005.cjs --preauth c6cd116276a4a360c1b8ebf2cb7e97203f9aedbd3147f13d72d519121102900e E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/recordings/V05-candidate-positive-native-preauth-20261005-1
```

Retain failed attempts and exact cleanup receipts. Do not recapture/rewrite this scope or relax a guard if state changes; stop and document the new finite lineage. Future human security-effect approval is still absent.
