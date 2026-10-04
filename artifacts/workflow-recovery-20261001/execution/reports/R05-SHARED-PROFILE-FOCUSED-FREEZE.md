# R05 retained synchronization contract and Reports freeze

The optional owner `profileChanges` section preserves older summaries. Successful evidence is strictly partial with reconciled safe integer `total`, `upserted`, and `deleted` counts. Unavailable evidence is strictly metadata and reason only. Both states identify retained tenant-wide profile synchronization events, carry null `dataThrough`, and avoid profile identities, raw event IDs, complete-history claims, site counts, and create-versus-update separation.

Reports maps positive evidence to `watchlistProfileChanges` metrics `profileChangeEvents`, `profileUpserts`, and `profileDeletions`. The interval is occurrence time `[from,to)`. Missing optional or unavailable sections have explicit reasons and no metrics. English and Arabic summary and renderer labels describe retained tenant-wide sync events and the stream trimming/projection gaps. Existing current inventory and retained match facts remain independent.

All 150 focused checks passed with process exit 0: 117 Reports facts/summary/service checks, 27 frozen LPR actor checks, and six native-style contract checks. Logs and SHA256s are in `R05-SHARED-PROFILE-FOCUSED-FREEZE.json`. Reports tests explicitly use their existing legacy incident fixture mode. The contract suite runs in-process with `--test-isolation=none` after the root-owned canonical contract build.

`R05-SHARED-PROFILE-SOURCE-FREEZE.json` retains all seven source-before/source-after pairs and validates unchanged LPR actor and R07 ReportsService hashes. No source edits occurred after this freeze. The existing R04 source freeze, original receipts, failed reproduction, and old after runner are preserved.

The new syntax-checked `R04-actor-count-after-profile-native.cjs` advances only the four reviewed additive contract/facts/summary/renderer source pins. All existing native four policy inputs, nine decision events, three verified principals, legacy unknown-principal control, missing-principal refusal, English/Arabic, scope, and independent cold assertions remain unchanged. Runtime requires root-owned fresh builds and GO.

Full R04 remains incomplete because authoritative immutable historical evaluated-policy evidence is absent. R05 synchronization evidence remains partial and does not establish complete physical profile mutation history.
