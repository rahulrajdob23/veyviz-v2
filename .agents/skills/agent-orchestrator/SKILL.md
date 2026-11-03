---
name: agent-orchestrator
description: "Run Codex multi-agent execution efficiently: route intent, minimize context, dispatch only the required worker skills, and return a compact merged outcome."
---

## Required execution location

Follow the execution locations and controller-preparation boundary in root `AGENTS.md`. Application checks use Cloud Build, visible user journeys use the authorized staging browser, and native proof uses the connected allowed phone.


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

## Dispatch and return gates

- Read the operational `context/CURRENT_TASK.md` and current programme controls. For the Veyviz packs, `docs/veyviz-packs/controls/RUN.md` and `ACCEPTANCE.md` define dispatch and acceptance.
- Assign a pack ID, bounded product flow, observable pass condition, evidence location and exclusive source/effect/browser ownership. Preserve one release owner and reuse valid work.
- Begin isolated implementation when its interface exists. Require deployed dependencies for the specific integration or activation that needs them. A whole-pack acceptance dependency can contain independently implementable subflows.
- The optional `next_packs.py` helper applies whole-pack dependencies. Use RUN.md's frozen-interface dispatch rule for isolated implementation when that helper has no candidate. Record the subflow's interface and file/effect ownership before dispatch.
- Root advances an actual product assertion while independent workers run. Return source, focused-test, deployment and user-flow results separately. Continue unfinished assigned work after a partial return.
- Use RUN.md for model routing and the bounded Astra low/medium loop breaker. Give the reviewer the failed assertion, exact error, relevant diff and attempted alternatives. Keep independent work moving.
- Report the actual product result, evidence, remaining flow, active owner and material blocker. Keep changing counts and thread IDs in context.

## Parallelization rules
- Run independent workers in parallel only when they do not write to the same files.
- Stop all further expansion once objective is satisfied.
- Ask only for missing information that prevents authorized progress; continue independent work.

## Anti-rules
- Do not start with wide project scans.
- Do not call workers for speculative checks.
- Do not combine design + security + UI checks unless explicitly requested.
