# Reports DB Opt-In Non-Production Overlay

This overlay is for non-production validation only.

It is not production config. It is not referenced by the root Kustomize aggregate, production overlays, Helm, Terraform, or ArgoCD production paths.

It enables:

```text
REPORTS_DATABASE_CONFIG_OPT_IN=true
```

for reports-service-config and supplies reference service-specific reports DB keys.

Prerequisites before applying manually in a non-production environment:

- the reports service image includes Phase 3D;
- secret delivery creates `/run/secrets/veyviz/reports-mongo-uri`;
- secret delivery creates `/run/secrets/veyviz/reports-mongo-password`;
- the target DB and user are non-production;
- tenant authorization tests still pass;
- rollback is simply removing this overlay or unsetting `REPORTS_DATABASE_CONFIG_OPT_IN`.

Do not apply this overlay to production.
