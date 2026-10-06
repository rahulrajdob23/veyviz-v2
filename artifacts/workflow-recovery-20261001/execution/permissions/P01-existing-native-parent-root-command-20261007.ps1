$ErrorActionPreference='Stop'
$env:V05_RUNTIME_GATE='ready'
$env:V05_EXCLUSIVE_RUNTIME='approved'
$env:W06_RUNTIME_GATE='ready'
$env:ROOT_P01_EXCLUSIVE_LEASE='ready'
# Root only: fresh >=2300MiB and exclusive runtime lease; native1800/VM1536/abort512 stay unchanged.
# Existing parent selectively loads INTERNAL_SERVICE_TOKEN, WS_TICKET_SECRET and the existing RTSP signing-key references from the private local env.
node --max-old-space-size=128 'E:\vw\veyviz-mobile-app-v2\artifacts\workflow-recovery-20261001\execution\recordings\V05-actual-native-parent-20261006.cjs' --run-p01 'E:\vw\veyviz-mobile-app-v2\artifacts\workflow-recovery-20261001\execution\cross-feature\C01-C02-root-descriptor-actual12-20261006.json' '98ae434a5065ed8046e59e798d230ec78f3372fd219bdef9ea6b5c5aa7fbdb92' '6832f318de58a09d46754627c5631bb3e26a03342c9a1b2895502c531069a0f3' 'E:\vw\veyviz-mobile-app-v2\artifacts\workflow-recovery-20261001\execution\recordings\V05-P01-native-20261007-01'
