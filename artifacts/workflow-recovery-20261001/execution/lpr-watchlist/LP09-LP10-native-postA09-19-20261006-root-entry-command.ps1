$env:ROOT_A02_CANDIDATE_LEASE = 'ready'
$env:W06_RUNTIME_GATE = 'ready'
rtk proxy node "E:\vw\veyviz-mobile-app-v2\artifacts\workflow-recovery-20261001\execution\lpr-watchlist\LP09-LP10-native-postA09-tail19-private-launch-20261006.cjs" --execute --lease "E:\vw\veyviz-mobile-app-v2\artifacts\workflow-recovery-20261001\execution\lpr-watchlist\LP09-LP10-native-postA09-19-20261006-runtime-descriptor.json" --entry-only
exit $LASTEXITCODE
