# D17 reviewed draft conflict — PREPARED, unexecuted

Runner: `reviewed-conflict-real-mongo.cjs`. Root owns builds and execution after source freeze:

```powershell
rtk proxy node artifacts/workflow-recovery-20261001/execution/drawing/reviewed-conflict-real-mongo.cjs
```

Uses the existing `../ai-sync/{runtime,publication}.cjs` actual-owner setup, compiled Topology and Analytics capability handler, and retained host Mongo replica set on loopback port51469. It creates a unique retained `workflow_d17_*` database. No dependency installation, Docker, PostgreSQL, Redis, deployment, external notification or index rebuild.

Sequence: actual canonical two-rule baseline → A/B owners on separate connections read the same saved draft → A saves and retains the reviewed timestamp → stale B save gets actual409 with unchanged rows → B reloads and saves unseen changes → A publishes its earlier reviewed token and gets actual409 → exact publication/canonical/projection/topology-outbox state remains unchanged → A/B store connections close → new owner/store connection reads B's exact saved draft and previous complete publication.

Preflight refuses missing/stale direct compiled owners, wrong replica-set identity, nonprimary or a nonempty unique database. Scenario deadline120seconds, owner operation deadline20seconds, Mongo selection8seconds/socket20seconds, exact snapshot queries10seconds, cleanup15seconds per handle/30seconds total. No source repair is embedded; any failed assertion stays failed. Root should use an outer process bound of180seconds and retain stdout/stderr.

Receipt: immutable unique `workflow_d17_<uuid>.json` plus latest `reviewed-conflict-real-mongo.json`, with stages, real owner409 refusals, tokens/IDs/counts and source/compiled/harness hashes. Database retained; no drop/cleanup mutation. Preparation is not a passing result.

Limits: synthetic camera/site, header-only PNG and empty resolved taxonomy input. No mapped taxonomy validation or taxonomy-disable race (D19). The capability-only actual Analytics TCP fixture remains live during the cold Topology/store read. No full process restart, browser/native two-session editing, unsaved UI-edit recovery, external worker application or complete D17-family acceptance.

Routing: Ponytail full and installed i-have-adhd guidance loaded; RTK callable0.43.0. Archex callable but cached retrieval refuses missing SPLADE rows; exact source/original matrix used without rebuilding. QMD scoped D17 keyword search found no indexed match; original acceptance row read directly. Headroom callable in discovery, not needed for bounded reads. Jev through configured OpenRouter model `~typesafe/jev-latest` advised owner-subset scope with probability0.99; this is not execution evidence. First evaluation used an invalid short model ID and returned400; corrected to the configured model.
