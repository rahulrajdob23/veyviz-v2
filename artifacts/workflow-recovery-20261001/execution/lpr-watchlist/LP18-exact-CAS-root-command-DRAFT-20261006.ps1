# ROOT ONLY after exact packet/helper review; NOT executed by preparer.
# The pinned root physical-closure receipt stays distinct from the aborted monitor.
$env:ROOT_LP18_EXACT_FIXTURE_RECOVERY='approved'
$env:ROOT_LP18_PHYSICAL_CLOSURE='approved'
$env:ROOT_LP18_PROJECTION_MODEL_FIDELITY='approved'
rtk proxy node --max-old-space-size=256 'E:\vw\veyviz-mobile-app-v2\artifacts\workflow-recovery-20261001\execution\lpr-watchlist\LP18-exact-fixture-projection-CAS-recovery-20261006.cjs' --execute --packet-sha '9c17315fdf68484963689ba6e9c51684e700e418a8bf95452e88e7f81031b6af'
