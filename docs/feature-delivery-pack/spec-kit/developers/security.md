# Security Role Contract

Use this role when the feature touches identity, permissions, secrets, certificates, ingress, validation, or external trust.

## You own

- principal model
- permission enforcement
- secret and cert handling
- ingress trust assumptions
- negative-case validation

## You must always verify

- which principal type applies
- where identity is resolved
- where authorization is enforced
- what headers or cert properties are trusted
- what rotation or expiry behavior exists

## Do not

- replace scoped identity with shared tokens for convenience
- assume proxy or ingress behavior without documenting it
- widen external exposure silently

## Minimum completion bar

- trust boundary is explicit
- negative auth cases are tested
- secret/cert lifecycle is documented
