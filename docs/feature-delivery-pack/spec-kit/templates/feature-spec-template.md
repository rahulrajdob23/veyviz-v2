# Feature Spec Template

## Title

Use a short, implementation-clear title.

## Summary

- current behavior
- desired behavior
- user/system outcome

## Product Truth Inputs

List the source docs, code areas, and tests used as grounding.

## Scope

### In scope

- only the work that must be implemented

### Out of scope

- explicit non-goals

## Implementation Changes

### Behavior

- exact behavior to add or change
- compatibility rules
- negative cases

### Interfaces and Contracts

- API routes
- DTO/schema changes
- websocket/event changes
- callback or stream contracts

### Auth and Permissions

- identity type
- authorization rules
- denied cases

### Data and Persistence

- collections/tables/streams/buckets
- indexes
- TTL/retention
- migration or backfill needs

### Runtime, Config, and Secrets

- env vars
- secrets
- startup/runtime dependencies
- deployment implications

## Acceptance Criteria

- complete, testable statements

## Test Plan

- unit
- integration
- e2e
- black-box if external
- regression coverage

## Rollout and Rollback

- rollout order
- operational validation
- rollback assumptions

## Assumptions

- any defaults chosen so implementers do not need to decide later
