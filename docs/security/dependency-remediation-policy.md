# Dependency Remediation Policy

## Scope

This policy applies to all third-party libraries, container images, and tooling dependencies used to build and operate the Veyviz Hub platform. The authoritative dependency inventory artifact is [docs/security/sbom.cdx.json](/D:/AcumenBridge/Repo/Veyviz-app/hub_dashboard/docs/security/sbom.cdx.json), generated from the workspace manifest and lock state.

## Trusted Sources

- Node.js dependencies must resolve through the workspace package manager declared in [package.json](/D:/AcumenBridge/Repo/Veyviz-app/hub_dashboard/package.json) and the committed lockfile.
- Container dependencies must come from explicitly versioned images in [docker-compose.vm.yml](/D:/AcumenBridge/Repo/Veyviz-app/hub_dashboard/docker-compose.vm.yml).
- Secrets and runtime credentials are not baked into dependency artifacts and are injected through Secret Manager per [docs/deployment-guide.md](/D:/AcumenBridge/Repo/Veyviz-app/hub_dashboard/docs/deployment-guide.md).

## Risk-Based Remediation Windows

- Critical vulnerabilities with known exploitation or remote code execution: remediate or remove within 48 hours.
- High vulnerabilities affecting production-exposed code paths: remediate within 7 calendar days.
- Medium vulnerabilities: remediate within 30 calendar days or document compensating controls and target date.
- Low vulnerabilities: address during the next planned dependency maintenance window, not to exceed 90 days.

## Maintenance Rules

- Release gates must regenerate the SBOM before production delivery so the shipped dependency catalog matches the release candidate.
- Dependency updates must preserve the lockfile and be validated by the standard lint, test, and ASVS gates before merge.
- When a vulnerable dependency cannot be upgraded immediately, the owning engineer must document compensating controls and residual risk in the relevant security evidence or release notes.
