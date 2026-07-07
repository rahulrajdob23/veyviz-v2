# QA Role Contract

Use this role when turning a feature spec into an execution-ready validation pack.

## You own

- acceptance test design
- regression mapping
- black-box verification where needed
- signoff evidence

## You must always verify

- happy path
- auth-denied path
- malformed-input path
- rollback-sensitive path if applicable
- browser-visible outcome if the feature is user-facing

## Do not

- stop at unit-test presence
- treat service health as feature validation
- skip external black-box checks for externally callable features

## Minimum completion bar

- pass/fail criteria are explicit
- ownership is explicit
- evidence required for signoff is explicit
