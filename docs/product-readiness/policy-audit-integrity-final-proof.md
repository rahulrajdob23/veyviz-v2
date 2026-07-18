# Policy Audit Integrity Final Proof

## Result

BLOCKED

The Policy Audit owner is deployed on Helm revision 354 with verified internal
TLS. IAM now uses the mounted internal CA, and the Keycloak bootstrap hook
completed through that secure owner path.

The verifier was changed from one unbounded query to 500-row keyset batches.
It completed against both production tenant authorities without taking the
service offline and returned aggregate data only.

## Live Result

| Tenant               | Entries checked | Invalid entries | Result  |
| -------------------- | --------------: | --------------: | ------- |
| kgf-studio           |       2,143,328 |       2,143,278 | INVALID |
| pukalakkatt-builders |         587,854 |         587,835 | INVALID |

Synthetic focused tests prove that current code detects a modified audit entry.
The live result proves that historical pre-production rows cannot be accepted
as an intact chain.

## Required Closure

The operator has approved excluding/resetting pre-production audit rows. That
decision must be implemented as a Product-owned, audited chain-epoch/reset
workflow. Direct database repair is prohibited. After the epoch is established,
fresh KGF and Pukalakkatt current-path events must verify as valid.

No secret, audit payload, or raw recipient was printed. No direct database or
Kubernetes mutation was used.
