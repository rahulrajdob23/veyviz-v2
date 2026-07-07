# QA Network And Firewall Hardening Plan

## Status

| Field                 | Value                               |
| --------------------- | ----------------------------------- |
| Phase                 | 3K-H-PLAN                           |
| Project               | `veyviz-qa`                         |
| Project number        | `283484529137`                      |
| Active account        | `quadbridgeltd@gmail.com`           |
| Active project        | `veyviz-qa`                         |
| State                 | plan-only                           |
| Recommended direction | dedicated custom-mode QA VPC        |
| Future GKE dependency | wait for this network plan approval |

Phase 3K-H-PLAN is plan-only.

No network resource was created.

No firewall rule was changed.

No GKE cluster was created.

No deploy/apply occurred.

No production config changed.

No service source changed.

No external contract changed.

Tenant authorization remains unchanged.

No NATS or service mesh was added.

## Current QA Network State

| Area             | Current state                                                          |
| ---------------- | ---------------------------------------------------------------------- |
| Project          | `veyviz-qa`                                                            |
| Network          | `default`                                                              |
| Mode             | auto-mode VPC                                                          |
| Routing          | regional                                                               |
| Reserved address | none                                                                   |
| GKE clusters     | none                                                                   |
| kubectl context  | `gke_surveillance-demo-490508_asia-south1_veyviz-gke-prod-asia-south1` |

Current firewall rules:

| Rule                     | Source range   | Allowed traffic                    |
| ------------------------ | -------------- | ---------------------------------- |
| `default-allow-icmp`     | `0.0.0.0/0`    | ICMP                               |
| `default-allow-internal` | `10.128.0.0/9` | TCP `0-65535`, UDP `0-65535`, ICMP |
| `default-allow-rdp`      | `0.0.0.0/0`    | TCP `3389`                         |
| `default-allow-ssh`      | `0.0.0.0/0`    | TCP `22`                           |

Routes are the default network route set: one default internet route and local routes for the auto-created default subnet ranges.

## Risk Assessment

The default auto-mode VPC is not preferred for production-like QA.

broad SSH/RDP/ICMP ingress is a risk.

`default-allow-internal` permits broad internal traffic within the default VPC range.

GKE should not be created until network posture is approved.

No workload should be exposed on this network without firewall review.

The current kubectl context points at a prod-like GKE context, so any future QA apply window must deliberately select a QA context after a QA cluster exists.

## Recommended Target

Use a dedicated custom-mode QA VPC before production-like validation.

| Target item             | Recommendation                                     |
| ----------------------- | -------------------------------------------------- |
| VPC                     | dedicated custom-mode QA VPC                       |
| Region                  | `asia-south1`                                      |
| Subnet                  | `veyviz-qa-gke-subnet`                             |
| Primary subnet CIDR     | to be assigned after collision check               |
| Pods secondary CIDR     | to be assigned after collision check               |
| Services secondary CIDR | to be assigned after collision check               |
| Public SSH/RDP          | not allowed                                        |
| Public load balancer    | not before ingress plan approval                   |
| Workload posture        | private workload posture preferred where practical |

Option comparison:

| Option                                                                  | Direction                        | Use boundary                                                                                                        |
| ----------------------------------------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Option A: temporarily keep default auto-mode VPC with strict guardrails | Not preferred; escape hatch only | Explicit non-production smoke or render work, no public app exposure, no long-lived cluster, no external AI ingress |
| Option B: create a dedicated custom-mode QA VPC later                   | Preferred                        | Required before production-like QA validation and before any durable QA GKE foundation                              |

## Temporary Default VPC Option

The default VPC may be used only as a temporary non-production escape hatch if the operator approves it for isolated render or smoke work.

Temporary default VPC use must obey all of these limits:

- no public app exposure;
- no production-like QA validation;
- no long-lived cluster;
- no external AI ingress;
- no reliance on broad SSH/RDP rules.

## Future Mutation Plan

| Future action                                 | Status       |
| --------------------------------------------- | ------------ |
| create dedicated custom-mode QA VPC           | NOT EXECUTED |
| create QA subnet in `asia-south1`             | NOT EXECUTED |
| create pod/service secondary ranges           | NOT EXECUTED |
| remove or ignore broad default firewall rules | NOT EXECUTED |
| create narrow firewall rules                  | NOT EXECUTED |
| reserve address                               | NOT EXECUTED |
| create Cloud NAT/router if required           | NOT EXECUTED |
| create GKE cluster                            | NOT EXECUTED |
| `gcloud compute networks create`              | NOT EXECUTED |
| `gcloud compute firewall-rules create`        | NOT EXECUTED |
| `gcloud compute firewall-rules delete`        | NOT EXECUTED |
| `gcloud compute addresses create`             | NOT EXECUTED |
| `gcloud compute routers create`               | NOT EXECUTED |
| `gcloud container clusters create`            | NOT EXECUTED |
| `kubectl apply`                               | NOT EXECUTED |
| `helm upgrade`                                | NOT EXECUTED |
| `terraform apply`                             | NOT EXECUTED |

## GKE Dependency

QA GKE cluster creation must wait until this network plan is approved.

The next GKE plan should use this network decision as an input and must not assume that the current default VPC is acceptable for production-like validation.

## Phase 3K-I-PLAN Follow-Up

Phase 3K-I-PLAN consumes this network plan as a dependency for the QA GKE Autopilot cluster plan. It does not override the dedicated custom-mode QA VPC recommendation and does not approve cluster creation on the default auto-mode VPC.

## Phase 3K-J Follow-Up

Phase 3K-J created or verified only the dedicated custom-mode QA VPC `veyviz-qa-vpc` and subnet `veyviz-qa-gke-subnet`. It did not create firewall rules, modify default firewall rules, create reserved addresses, create Cloud Router/NAT resources, or create GKE.

## Tenant And External Contract Boundary

No external AI/service-client/mTLS/Redis contract changes.

No tenant/cell/service-client/connector/camera/agent/zone/site semantic changes.

DB isolation does not replace tenant authorization.

External AI and connector clients must continue to use the documented Hub-issued service-client or connector identity model, advertised endpoint bundles, tenant-bound mTLS certificates, and private Redis/RTSP paths where applicable. This phase changes no public route, Redis stream name, mTLS route, service-client bootstrap flow, connector bootstrap flow, camera identity, agent identity, zone identity, or site identity.
