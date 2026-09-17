# Contract Request Template

Copy to `../contract-requests/CR-NNN-<short-slug>.md`. **Only the Contract Steward modifies
shared contracts.** A lane may build against a local fixture while waiting, but may never
independently invent a competing wire shape — two lanes inventing the same field differently is
the failure this protocol exists to prevent.

```text
Request ID:            CR-NNN
Requesting lane:
Date:
Urgency:               blocking | next-pack | opportunistic

Required behavior:
  (what a customer or another service must be able to do — in product terms, not field terms)

Existing contract limitation:
  (the exact schema/type and file:line that cannot express it, and why)

Proposed shape:
  additive | breaking      <-- breaking needs an explicit reason; this repo is additive-then-require
  (the proposed fields, kinds and units — never a unitless number)

Consumer impact:
  (every lane and service that reads this contract, and what each has to do)

Example payload:
  (a valid example, and at least one INVALID example that must be refused)

Test required:
  (the contract test that proves the new shape, and the negative test that proves the
   forbidden substitution still fails)

Steward decision:        pending | accepted | modified | refused
Steward notes:
Landed in:               (branch / SHA)
```
