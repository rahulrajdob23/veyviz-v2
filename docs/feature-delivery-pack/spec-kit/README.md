# Feature Spec-Kit

This spec-kit is the reusable execution layer for new product features.

Use it after the feature request has been grounded and converted into a spec.

## Contents

- `templates/feature-intake-template.md`
  - first-pass intake for a feature request
- `templates/feature-spec-template.md`
  - decision-complete implementation spec template
- `developers/`
  - role contracts for backend, frontend, security, media/realtime, and QA
- `master-coordinator-prompt.md`
  - one-thread coordinator prompt for feature implementation
- `how-to-run-feature-vibe-coding.md`
  - how a user should invoke agents against this pack

## Rule

Do not ask an agent to "build the feature" from a plain chat summary if the feature changes:

- auth
- persistence
- realtime behavior
- external integrations
- storage
- public routes

Write the intake and spec first.
