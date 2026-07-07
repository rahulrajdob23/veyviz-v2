# Decisions

## Current Defaults
- Root `AGENTS.md` is the canonical shared rules file consumed by Codex.
- `AGENTS.human.md` is the human-edited source of truth for stable shared guidance.
- `CLAUDE.md` and `GEMINI.md` stay thin wrappers that import `AGENTS.md`.
- Changing task state lives in `context/`, not in `AGENTS.md`.

## V1 Handoff Scope
- The initial handoff pack is intentionally minimal:
  - `context/PROJECT.md`
  - `context/CURRENT_TASK.md`
  - `context/RUNBOOK.md`
  - `context/DECISIONS.md`
- `PLANS.md`, `SESSION.json`, and helper handoff shell scripts are out of scope for v1.

## Caveman Decisions
- Caveman stays external to the repo for compression.
- The repo commits Caveman session hooks and repo-local Codex auto-start config.
- Caveman auto-start is part of the default repo behavior and can make Codex responses more terse.
- On Windows, this may still require manual `$caveman` activation because Caveman documents Codex hooks as currently disabled there.

## Deployment Defaults To Preserve
- Default GCP project: `veyviz-phase-3`
- Default GCP zone: `asia-south1-b`
- Default GCP VM: `veyviz-hub-vm-b`
