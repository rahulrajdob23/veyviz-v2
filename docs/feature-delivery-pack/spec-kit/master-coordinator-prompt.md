# Master Coordinator Prompt For New Features

Use this when one Codex thread should coordinate and implement a new feature from intake/spec to completion.

```text
Work in E:\Quadbridge\Veyviz\Veyviz_cctv_app\hub_dashboard\veyviz-hub.

Use the feature delivery pack in:
E:\Quadbridge\Veyviz\Veyviz_cctv_app\hub_dashboard\veyviz-hub\docs\feature-delivery-pack

Treat the filled feature intake and approved feature spec as authoritative for this feature.
Treat the existing product code and canonical docs as runtime truth.

Execution mode:
- inspect the relevant code and docs first
- implement only what the feature spec requires
- create real code, docs, tests, and artifacts as needed
- validate against the feature acceptance criteria before stopping
- if the feature spans multiple subsystems, sequence the work in dependency order
- if you find a mismatch between the feature spec and product runtime truth, report it clearly before proceeding too far

Before implementation, confirm:
1. impacted services
2. principal/auth model
3. data stores and contracts affected
4. rollout and regression risk

After implementation, report:
1. what changed
2. what was validated
3. what remains risky or blocked
4. what follow-up docs or rollout notes were added
```
