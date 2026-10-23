# A08 retained core and independent cold handoff

No publication replay, product/build/browser/ledger edits, or original receipt rewrite. Execution stopped after the ONE authorized cold audit.

Original actual run: `A08-socket-reviewed-run-2026-10-03T14-07-07.168Z-2d01bf634f364380b3a12812173f8f78.json` remains EXIT1/completed:false because it expected the second camera alias. Native Analytics actually uses the Topology row.id alias; both aliases are native IAM-authorized. One native LNPR publication; authorized1/otherSite0/empty0/foreign0 frames. The380-byte authorized frame equals native payload SHA256 `34672b149b3773a887c72a8306e32fde99d8ef105848a87305442b7fb18d6c3e`.

Cold: `A08-socket-reviewed-run-2026-10-03T14-07-07.168Z-2d01bf634f364380b3a12812173f8f78-independent-cold.json` remains EXIT1/completed:false. Three required independent checks passed: persisted native recognition/input/camera/site identity; actual native IAM/Topology scope sets for all four principals; exact original publication/frame hashes and denied-zero counts.

Cold stopped during legitimate historical publication-delta comparison: retained Extended JSON decoded latestDetectionAt as BSON Long, while the helper expected a JavaScript number (1791036428694). No data fault inferred. Raw whole current BEFORE snapshot: `A08-socket-reviewed-run-2026-10-03T14-07-07.168Z-2d01bf634f364380b3a12812173f8f78-independent-cold-before-bson.json`, 19collections/28rows. Original whole pre-publication snapshot: original run.beforePublication, 19collections/26rows. AFTER snapshot and whole equality checks were not reached; they remain UNPROVEN. No correction/rerun.

Current source/helper custody passed preflight and final checks:198current named pairs/194historical before-pinned pairs, four late modules current-only; original failed helper also preserved. Cold native source-before pins retained in cold.coldSourceBefore. No Recordings source was loaded/pinned. Cleanup errors none; original child EXIT0 and five ports closed. Cold opened only Mongo and closed it.

Root owns further review/whole snapshot verification and acceptance promotion. Direct Jev advisory retained_core_one_cold .98:gen-dec-1791036781-0xW0IL0VrtXnOJg9GakG; no fresh Astra review claimed. Mandatory-call whitelist:A08-mandatory-rpc-whitelist.json. Helper:A08-independent-cold.cjs.
