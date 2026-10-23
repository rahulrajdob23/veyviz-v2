# Keycloak signing blocker triage (2026-10-05)

For `veyviz-staging`, exact image digest `sha256:f98632fcdbea7bedf10390b827932923376b37640c2db09cf567365620619a45` failed signing build `47fb44ff-8dd7-4d7a-bc95-53040bec0b60` at step 2 (`write-vulnerability-policy`): five rows across three unique acceptances expired 2026-10-03. IAM/Tenancy build succeeded.

The capsule records PCRE2 (`pcre2`, `pcre2-syntax`) and Netty (`netty-handler`), but no package versions. SBOM generation was cancelled and vulnerability scan stayed queued, so this digest has no completed scanner findings, severity, or exact affected-version proof. Prior rationale says Keycloak 26.7.4 immutable vendor base; captured evidence does not establish that as an independently scanned version.

Upstream fixes: PCRE2 10.48 fixes CVE-2026-86145 and CVE-2026-89161 ([DFA advisory](https://github.com/PCRE2Project/pcre2/security/advisories/GHSA-3r4p-g7gg-ppmf), [10.48 release / PR 937](https://github.com/PCRE2Project/pcre2/releases/tag/pcre2-10.48)); Netty `netty-handler` 4.1.137.Final or 4.2.17.Final fixes GHSA-c4c3-7fpv-j4q5 ([maintainer advisory](https://github.com/netty/netty/security/advisories/GHSA-c4c3-7fpv-j4q5)).

Actionable gap: obtain a completed SBOM/scan for this exact digest and package versions, then use a vendor Keycloak base containing those fixed versions (or documented vendor backports) and rerun the normal signing gate. Do not infer exceptions from absent scan data.
