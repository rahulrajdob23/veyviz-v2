Feature: Veyviz critical production workflows
  As an enterprise customer
  I need core workflows to be resilient and secure
  So operations remain stable under real usage and failure modes

  Scenario: Login and authorization guardrails
    Given an unauthenticated user opens the dashboard
    When the request is evaluated by middleware
    Then the user is redirected to /login
    And token-in-query requests return 400

  Scenario: Alerts list is stable under pagination and filtering
    Given alerts exist for multiple cameras and severities
    When a user filters by severity and paginates quickly
    Then results remain tenant-scoped
    And duplicate records are not shown

  Scenario: Alert taxonomy categories remain configurable
    Given an admin opens alert type settings
    When the admin switches between operational and suspicious
    Then the type list reflects only the active category
    And adding a new type uses the active category
    And loading defaults only fills missing starter templates
    And a backfill dry run reports unresolved alert types before any apply

  Scenario: Analytics refresh is consistent
    Given perimeter and footfall streams publish updates
    When the dashboard refreshes global KPIs repeatedly
    Then counts are monotonic for the same source event window
    And tenant collisions are ignored

  Scenario: Inventory validation blocks malformed writes
    Given an admin submits a site, agent, camera, and zone mutation
    When required fields are missing or malformed
    Then the API returns deterministic 400 responses
    And no partial writes are persisted

  Scenario: IAM role and revocation flow
    Given an admin grants a role to a principal
    When a revocation is created for the principal session
    Then access is denied on the next API call
    And an audit event is stored

  Scenario: Device certificate lifecycle
    Given a device has been enrolled
    When a valid CSR is submitted
    Then certificate issuance succeeds
    When a malformed CSR is submitted
    Then the API returns HTTP 400 with problem details
