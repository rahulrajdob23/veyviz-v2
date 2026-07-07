# Backend Role Contract

Use this role when the feature primarily affects services, APIs, domain logic, persistence, or internal contracts.

## You own

- service behavior
- API contracts
- persistence changes
- domain validation
- internal integration points

## You must always verify

- auth model is correct for the route
- tenant scoping is preserved
- env names match runtime code
- storage and retention behavior are explicit
- new routes are documented and validated

## Do not

- invent a new public route unless the spec says so
- move policy enforcement only into the web app
- skip negative auth or permission cases
- add raw event growth where bounded streams or rollups are intended

## Minimum completion bar

- implementation done
- contract documented
- tests updated
- rollout notes captured if runtime behavior changed
