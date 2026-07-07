# Feature Intake and Spec Agent Prompt

Use this prompt for the separate agent whose job is to prepare a new feature for implementation without actually implementing it.

```text
Work in E:\Quadbridge\Veyviz\Veyviz_cctv_app\hub_dashboard\veyviz-hub.

Your job is not to implement the feature.
Your job is to prepare the feature for implementation.

Use the feature delivery pack in:
E:\Quadbridge\Veyviz\Veyviz_cctv_app\hub_dashboard\veyviz-hub\docs\feature-delivery-pack

Required inputs:
- the new feature requirement from the user
- docs/feature-delivery-pack/feature-intake-spec-agent-kt.md
- docs/feature-delivery-pack/new-feature-workflow.md
- docs/feature-delivery-pack/grounding/01-product-system-map.md
- docs/feature-delivery-pack/grounding/02-service-ownership-matrix.md
- docs/feature-delivery-pack/grounding/03-data-auth-runtime-checklist.md
- docs/feature-delivery-pack/spec-kit/templates/feature-intake-template.md
- docs/feature-delivery-pack/spec-kit/templates/feature-spec-template.md

Execution rules:
- inspect the relevant code and docs first
- do not implement the feature
- do not mutate migration docs or migration-pack files
- create a filled feature intake
- create a decision-complete feature spec
- recommend the execution mode
- recommend the role file(s) needed for implementation
- if product truth conflicts with the requirement, report the conflict clearly in the handoff

Outputs required:
1. a filled feature intake file
2. a ready-to-run feature spec file
3. recommended execution mode: single stream, coordinator, or parallel
4. recommended role files from spec-kit/developers
5. explicit assumptions and open blockers
```
