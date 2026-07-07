# Feature Delivery Pack

This pack is the reusable grounding layer for new feature delivery in Veyviz Hub.

Use it when a new feature, feature extension, or new microservice is requested and you want implementation work to start from product truth instead of from scratch.

This pack is for:

- feature planning
- agent-driven implementation
- parallel team execution
- acceptance and rollout preparation

This pack is not for:

- Kubernetes migration planning
- architecture rewrites without product requirements
- ad hoc coding without a feature spec

## Pack structure

- `new-feature-workflow.md`
  - exact process to follow for a future feature
- `feature-intake-spec-agent-kt.md`
  - knowledge-transfer document for the separate feature-planning agent
- `feature-work/`
  - standard location for filled feature intakes and approved feature specs
- `grounding/`
  - product-specific grounding docs
- `spec-kit/`
  - templates, prompts, and role contracts for feature execution

## Core rule

Before any agent implements a new feature, prepare:

1. a filled feature intake
2. a feature spec derived from the intake
3. the role file(s) for the affected workstream
4. acceptance criteria and rollout notes

## Product truth sources this pack assumes

Start from these repo docs before drafting a feature spec:

- `docs/README.md`
- `docs/product-architecture-diagrams.md`
- `docs/ai-service-hub-integration-manual.md`
- `docs/ai-hd-toggle-architecture.md`
- `docs/forensics-processor-integration-guide.md`
- `docs/security/application-technology-surface.md`
- `docs/testing/e2e-critical-workflows.feature`

## Recommended usage order

1. read `new-feature-workflow.md`
2. if a separate planning agent is used, give it `feature-intake-spec-agent-kt.md`
3. write the filled intake and feature spec into `feature-work/`
4. fill `spec-kit/templates/feature-intake-template.md`
5. create a feature spec from `spec-kit/templates/feature-spec-template.md`
6. pick the matching role contract from `spec-kit/developers/`
7. run the feature with `spec-kit/master-coordinator-prompt.md`

## Design goal

A feature implementation should become decision-complete before coding starts, so the implementer or agent does not need to invent contracts, auth rules, storage behavior, or rollout assumptions.
