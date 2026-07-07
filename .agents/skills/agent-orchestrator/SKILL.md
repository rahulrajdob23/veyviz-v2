---
name: agent-orchestrator
description: "Run Codex multi-agent execution efficiently: route intent, minimize context, dispatch only the required worker skills, and return a compact merged outcome."
---

# agent-orchestrator

## Skill name
agent-orchestrator

## Purpose
Run Codex multi-agent execution efficiently: route intent, minimize context, dispatch only the required worker skills, and return a compact merged outcome.

## When to trigger
- Any request that involves more than one domain, is ambiguous, or is high risk.
- Any time the user says: "multi-agent", "sub-agent", "orchestrate", "parallel", or asks for an execution plan.
- Never bypass for simple single-file edits unless user explicitly requested routing.

## Core workflow
1. Classify request using `query-scope-router`.
2. Apply `context-minimizer` to set strict read bounds.
3. Select worker skills in minimal sequence.
4. Dispatch independent workers in parallel where safe.
5. Merge worker outputs into one decision with risks and next step.

## Worker selection
- `playwright`: browser flow verification and UI E2E checks.
- `screenshot`: OS-level captures.
- `figma`, `figma-implement-design`: design token/spec implementation.
- `security-best-practices`: security-focused review or hardening.
- `jupyter-notebook`: notebook generation/editing.
- `skill-creator` / `skill-installer`: only for skill process tasks.

## Mandatory output contract
- `Intent`
- `Scope`
- `Coordinator decision`
- `Worker sequence`
- `Files read`
- `Files changed` (if any)
- `Confidence`
- `Risks`
- `Next action`

## Parallelization rules
- Run independent workers in parallel only when they do not write to the same files.
- Stop all further expansion once objective is satisfied.
- Ask one clarifying question only when confidence is not high.

## Anti-rules
- Do not start with wide project scans.
- Do not call workers for speculative checks.
- Do not combine design + security + UI checks unless explicitly requested.