# Veyviz Mobile v1 Open Questions

1. Is `agentId` the canonical floor id for every mobile tenant, or do we need a first-class floor model before release?
2. Who owns camera, zone, and site `criticality` and `displayOrder`: tenant admin, installer, or Veyviz operations?
3. Are user pins/favorites per user only, or should tenants have default pinned cameras by role/site?
4. Which role names map to mobile personas: guard, operator, manager, admin, viewer?
5. What is the privacy policy for LNPR plate masking by role and notification surface?
6. Should occupancy and operations analytics be enabled in mobile v1 or kept summary-only behind feature flags?
7. What is the production SLA for dashboard freshness and camera health freshness?
8. Which tenant should be the first internal canary tenant for `/api/mobile/v1`?

