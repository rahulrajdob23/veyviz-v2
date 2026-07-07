# OWASP ASVS v5.0.0 Level 2 Manual Verification Playbook

Use this playbook for matrix rows that are not covered by automated checks. The editable source of truth for manual decisions is `docs/security/asvs/v5.0.0-L2/manual-overrides.json`; `matrix.json` is generated output.

## Evidence record format

- Create or update a JSON record next to `docs/security/asvs/v5.0.0-L2/evidence/manual-evidence-template.json`.
- Set `requirement_id` to the exact ASVS row, such as `V8.2.2`.
- Record the operator, timestamp, environment, steps executed, and result.
- Reference the evidence file from the matching `matrix.json` row.

## Suggested manual verification flow

1. Review the requirement text in the pinned ASVS source under `tools/security/asvs/pinned/v5.0.0/`.
2. Identify the relevant component in this product: `apps/web`, `services/api-gateway`, backend service, or edge config.
3. Run the smallest proof that answers the requirement: code review, config review, API call, browser flow, or log check.
4. Capture the result in a manual evidence JSON file and update the matching row in `manual-overrides.json`.
5. Regenerate the review artifacts with `pnpm run check:asvs:matrix -- --evidence=docs/security/asvs/v5.0.0-L2/evidence/automated-latest.json`.

## High-value manual chapters for this product

- `V1` / `V2`: input validation, injection prevention, and business-logic rules in service handlers.
- `V8`: data-level and field-level authorization, especially tenant isolation and object ownership.
- `V10`: Keycloak and NextAuth OAuth/OIDC flow behavior that is not directly covered by runtime smoke tests.
- `V14`: data protection, retention, and privacy handling across stored records and logs.
- `V16`: completeness of security logging inventory, retention, and log access controls.
- Alert taxonomy changes should be captured with both `V2` validation evidence and `V16` logging/audit evidence, especially for category mutations, `load-defaults`, and backfill runs.

## Manual completion rule

- Use `N/A` only when the requirement truly does not apply to the architecture and the row note explains why.
- If the control exists but has not been verified with project evidence, leave the row as `FAIL` until the evidence is captured.
