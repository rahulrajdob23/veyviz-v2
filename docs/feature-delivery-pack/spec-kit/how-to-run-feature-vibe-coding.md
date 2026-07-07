# How To Run Feature Vibe Coding

Use this guide when you want an agent to build a new feature safely.

## Required inputs

Always give the agent:

1. the filled feature intake
2. the feature spec
3. the relevant role file(s)
4. the product repo as runtime truth

## Minimum prompt pattern

```text
Work in E:\Quadbridge\Veyviz\Veyviz_cctv_app\hub_dashboard\veyviz-hub.

Use:
- the feature intake at <path>
- the feature spec at <path>
- the role contract at docs/feature-delivery-pack/spec-kit/developers/<role>.md
- the feature delivery pack under docs/feature-delivery-pack

Task:
Implement this feature end to end.

Execution rules:
- inspect the relevant code and docs first
- do not invent contracts outside the spec
- create real code, tests, and docs as needed
- validate against the feature acceptance criteria
- report blockers and remaining risks clearly
```

## Best practice

- use one feature spec per bounded feature
- if the feature spans backend, frontend, and security, either:
  - run one coordinator thread
  - or run parallel threads with the same spec and different role files

## Questions the user should ask after each run

- what exact part of the feature did you implement
- what acceptance criteria did you validate
- what still needs to be implemented
- what regression risk remains
