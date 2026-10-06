$env:ROOT_A02_CANDIDATE_LEASE = 'ready'
$env:W06_RUNTIME_GATE = 'ready'
rtk proxy node "E:\vw\veyviz-mobile-app-v2\artifacts\workflow-recovery-20261001\execution\lpr-watchlist\LP09-single-expiry-recovery22c-20261006.cjs" --private-launch --lease "E:\vw\veyviz-mobile-app-v2\artifacts\workflow-recovery-20261001\execution\lpr-watchlist\LP09-LP10-single-expiry-22c-20261006-runtime-descriptor.json" --entry-only
exit $LASTEXITCODE
