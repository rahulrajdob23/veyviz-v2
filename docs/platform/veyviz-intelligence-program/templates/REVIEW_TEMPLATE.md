# Reviewer Prompt

```text
Review this lane as an adversarial production reviewer.

Do not merely inspect style. Attempt to disprove:
- tenant isolation;
- idempotency;
- transaction ordering;
- data authority;
- purge completeness;
- replay safety;
- missing-data semantics;
- physical-unit authority;
- incident episode correctness;
- notification consistency;
- LLM evidence support;
- performance isolation;
- failure recovery.

Read the locked contracts and scenario matrix.
Run tests independently.
Check that changed files stay inside lane ownership.
Check no valid test was weakened.
Check unrun claims are labelled UNRUN.
Return:
BLOCK
CHANGES_REQUIRED
APPROVE
with exact evidence and file/line references.
```
