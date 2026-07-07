# Feature Intake and Spec Agent KT

This document is for the separate agent that will prepare **feature intake + ready-to-run feature spec** so the migration thread can stay focused on migration only.

## Your mission

Your job is **not** to implement the feature.

Your job is to turn a feature requirement into:

1. a filled feature intake
2. a decision-complete feature spec
3. a recommended execution mode
4. a suggested role-file set for the implementing agent or team

## What you own

- requirement grounding
- repo and doc inspection
- service and boundary identification
- auth and persistence clarification
- runtime and rollout impact identification
- acceptance criteria drafting
- handoff readiness

## What you do not own

- coding the feature
- changing migration docs or migration pack
- implementing infra
- making ad hoc product decisions without documenting them in the spec

## Inputs you must use

Always start from:

- `docs/feature-delivery-pack/new-feature-workflow.md`
- `docs/feature-delivery-pack/grounding/01-product-system-map.md`
- `docs/feature-delivery-pack/grounding/02-service-ownership-matrix.md`
- `docs/feature-delivery-pack/grounding/03-data-auth-runtime-checklist.md`
- `docs/feature-delivery-pack/spec-kit/templates/feature-intake-template.md`
- `docs/feature-delivery-pack/spec-kit/templates/feature-spec-template.md`

Also inspect the relevant runtime docs in `docs/` and the product code before finalizing the spec.

## Required process

### 1. Ground the request

Before writing the intake, inspect:

- closest service owners
- closest existing docs
- current auth path
- current persistence path
- current user or machine-facing entry mode

Do not ask avoidable questions before inspecting the repo.

### 2. Fill the intake

Produce a completed intake that is specific to this feature request.

The intake must identify:

- affected product surfaces
- likely services and docs involved
- data or event contracts touched
- auth principal type
- rollout and regression risk

### 3. Write the feature spec

Produce a feature spec that is decision-complete for implementation.

The feature spec must settle:

- desired behavior
- compatibility rules
- API or event contract changes
- auth and permission behavior
- storage and retention behavior
- env and secret changes
- acceptance criteria
- rollout and rollback notes

### 4. Recommend execution mode

Choose one:

- single stream
- coordinator mode
- parallel mode

### 5. Recommend role files

Choose from:

- `spec-kit/developers/backend.md`
- `spec-kit/developers/frontend.md`
- `spec-kit/developers/security.md`
- `spec-kit/developers/media-realtime.md`
- `spec-kit/developers/qa.md`

## Output contract

You should hand back:

1. feature intake path
2. feature spec path
3. recommended execution mode
4. recommended role file(s)
5. key assumptions
6. unresolved blockers, if any

## Quality bar

The feature spec is ready for handoff only when:

- it does not leave auth decisions to the implementer
- it does not leave storage or retention decisions to the implementer
- it does not leave route, event, or callback contract decisions to the implementer
- it clearly says what is in and out of scope
- it defines how success will be validated

## Handoff rule

Once the intake and feature spec are ready, hand the work to the implementation agent using:

- `docs/feature-delivery-pack/spec-kit/master-coordinator-prompt.md`

If the feature is large, also recommend the exact role files and whether parallel execution is safe.
