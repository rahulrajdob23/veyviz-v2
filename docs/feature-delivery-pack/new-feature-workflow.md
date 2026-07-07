# New Feature Workflow

Use this workflow every time a new feature or microservice is added to the product.

## 1. Intake the request

Create a feature intake first using:

- `spec-kit/templates/feature-intake-template.md`

Write the completed intake into:

- `docs/feature-delivery-pack/feature-work/`

The intake should answer:

- what problem is being solved
- who the users or systems are
- what current behavior changes
- which services, docs, env vars, secrets, or data stores are affected
- what success looks like

Do not jump to implementation from a casual message or meeting summary.

## 2. Ground the feature in product reality

Read the relevant grounding docs in this pack plus the closest canonical docs in `docs/`.

At minimum, confirm:

- which service owns the feature
- whether it is browser, internal service, device, or external machine facing
- which auth model applies
- which data stores and event channels are touched
- which runtime invariants must not break

## 3. Write a feature spec

Create a feature spec from:

- `spec-kit/templates/feature-spec-template.md`

Write the completed feature spec into:

- `docs/feature-delivery-pack/feature-work/`

A good feature spec must be decision-complete on:

- behavior
- contracts
- auth and permissions
- data and retention
- env and secrets
- rollout and validation

## 4. Choose the execution mode

Use one of these:

- single stream
  - one bounded feature area, one team or one agent
- coordinator mode
  - one feature with multiple affected subsystems
- parallel mode
  - backend, frontend, security, and QA working in parallel from the same spec

## 5. Use the right role contracts

Attach one or more role files from `spec-kit/developers/`.

Examples:

- backend feature -> `backend.md`
- browser UX or BFF change -> `frontend.md`
- mTLS, IAM, or secrets -> `security.md`
- streaming, WebRTC, MQTT, Redis realtime, or MediaMTX -> `media-realtime.md`
- acceptance and regression -> `qa.md`

## 6. Implement from the spec, not from memory

Use:

- `spec-kit/master-coordinator-prompt.md`

or the prompt structure in:

- `spec-kit/how-to-run-feature-vibe-coding.md`

Require the implementer or agent to:

- inspect the repo first
- follow the spec
- create real artifacts
- validate acceptance criteria
- report blockers and next steps

## 7. Close the feature with evidence

Before calling the feature done, attach:

- implemented file list
- tests run
- acceptance criteria evidence
- rollout notes
- follow-up debt or deferred items

## Recommended output set for every serious feature

- feature intake
- feature spec
- implementation
- test evidence
- rollout note
- docs update if behavior changed

## Naming convention

Use one folder or one filename prefix per feature.

Recommended pattern:

- `docs/feature-delivery-pack/feature-work/<feature-slug>-intake.md`
- `docs/feature-delivery-pack/feature-work/<feature-slug>-spec.md`

Example:

- `docs/feature-delivery-pack/feature-work/external-billing-webhook-intake.md`
- `docs/feature-delivery-pack/feature-work/external-billing-webhook-spec.md`
