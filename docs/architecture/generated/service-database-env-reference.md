# Service Database Env Reference

This generated file is reference-only. It is not loaded into runtime and must not be copied into production as-is.

Runtime DB wiring remains unchanged until an approved runtime cutover phase. Tenant authorization remains required even when a service uses logical database isolation.

Logical users, cluster references and example credential paths are reference assumptions, not observed roles, clusters or mounts. Required env keys describe schema-only scaffolding, not current startup requirements. Catalog credential references are metadata, never secret values.

The permanent production default is `logical-db-per-service`. Dedicated domain or service clusters remain future configuration and Terraform knobs. `shared-dev-database` is development-only.

## Global Defaults

| Key                              | Reference value          | Notes                                                                     |
| -------------------------------- | ------------------------ | ------------------------------------------------------------------------- |
| `VEYVIZ_DATABASE_ISOLATION_MODE` | `logical-db-per-service` | Global default isolation mode; service-specific keys override this value. |
| `ALLOW_SHARED_DEV_DATABASE`      | `false`                  | Development-only escape hatch for shared-dev-database.                    |

## Services

### mobile-experience

Provider: `mongodb`

Logical database: `veyviz_mobile_experience`

Logical user: `veyviz_mobile_experience_app`

Cluster reference: `shared-managed-mongodb`

| Key                                         | Reference value                                               | Notes                                              |
| ------------------------------------------- | ------------------------------------------------------------- | -------------------------------------------------- |
| `MOBILE_EXPERIENCE_DATABASE_ISOLATION_MODE` | `logical-db-per-service`                                      | Service-specific isolation mode override.          |
| `MOBILE_EXPERIENCE_DATABASE_CLUSTER_REF`    | `shared-managed-mongodb`                                      | Operator-owned database cluster reference.         |
| `MOBILE_EXPERIENCE_MONGO_URI_FILE`          | `/var/run/secrets/veyviz/db/mobile-experience-mongo-uri`      | File path containing the service Mongo URI.        |
| `MOBILE_EXPERIENCE_MONGO_DB`                | `veyviz_mobile_experience`                                    | Service-owned Mongo database name.                 |
| `MOBILE_EXPERIENCE_MONGO_USER`              | `veyviz_mobile_experience_app`                                | Least-privilege Mongo user.                        |
| `MOBILE_EXPERIENCE_MONGO_PASSWORD_FILE`     | `/var/run/secrets/veyviz/db/mobile-experience-mongo-password` | File path containing the service Mongo credential. |

### alerts

Provider: `mongodb`

Logical database: `veyviz_alerts`

Logical user: `veyviz_alerts_app`

Cluster reference: `shared-managed-mongodb`

| Key                              | Reference value                                    | Notes                                              |
| -------------------------------- | -------------------------------------------------- | -------------------------------------------------- |
| `ALERTS_DATABASE_ISOLATION_MODE` | `logical-db-per-service`                           | Service-specific isolation mode override.          |
| `ALERTS_DATABASE_CLUSTER_REF`    | `shared-managed-mongodb`                           | Operator-owned database cluster reference.         |
| `ALERTS_MONGO_URI_FILE`          | `/var/run/secrets/veyviz/db/alerts-mongo-uri`      | File path containing the service Mongo URI.        |
| `ALERTS_MONGO_DB`                | `veyviz_alerts`                                    | Service-owned Mongo database name.                 |
| `ALERTS_MONGO_USER`              | `veyviz_alerts_app`                                | Least-privilege Mongo user.                        |
| `ALERTS_MONGO_PASSWORD_FILE`     | `/var/run/secrets/veyviz/db/alerts-mongo-password` | File path containing the service Mongo credential. |

### analytics

Provider: `mongodb`

Logical database: `veyviz_analytics`

Logical user: `veyviz_analytics_app`

Cluster reference: `shared-managed-mongodb`

| Key                                 | Reference value                                       | Notes                                              |
| ----------------------------------- | ----------------------------------------------------- | -------------------------------------------------- |
| `ANALYTICS_DATABASE_ISOLATION_MODE` | `logical-db-per-service`                              | Service-specific isolation mode override.          |
| `ANALYTICS_DATABASE_CLUSTER_REF`    | `shared-managed-mongodb`                              | Operator-owned database cluster reference.         |
| `ANALYTICS_MONGO_URI_FILE`          | `/var/run/secrets/veyviz/db/analytics-mongo-uri`      | File path containing the service Mongo URI.        |
| `ANALYTICS_MONGO_DB`                | `veyviz_analytics`                                    | Service-owned Mongo database name.                 |
| `ANALYTICS_MONGO_USER`              | `veyviz_analytics_app`                                | Least-privilege Mongo user.                        |
| `ANALYTICS_MONGO_PASSWORD_FILE`     | `/var/run/secrets/veyviz/db/analytics-mongo-password` | File path containing the service Mongo credential. |

### lpr

Provider: `mongodb`

Logical database: `veyviz_lpr`

Logical user: `veyviz_lpr_app`

Cluster reference: `shared-managed-mongodb`

| Key                           | Reference value                                 | Notes                                              |
| ----------------------------- | ----------------------------------------------- | -------------------------------------------------- |
| `LPR_DATABASE_ISOLATION_MODE` | `logical-db-per-service`                        | Service-specific isolation mode override.          |
| `LPR_DATABASE_CLUSTER_REF`    | `shared-managed-mongodb`                        | Operator-owned database cluster reference.         |
| `LPR_MONGO_URI_FILE`          | `/var/run/secrets/veyviz/db/lpr-mongo-uri`      | File path containing the service Mongo URI.        |
| `LPR_MONGO_DB`                | `veyviz_lpr`                                    | Service-owned Mongo database name.                 |
| `LPR_MONGO_USER`              | `veyviz_lpr_app`                                | Least-privilege Mongo user.                        |
| `LPR_MONGO_PASSWORD_FILE`     | `/var/run/secrets/veyviz/db/lpr-mongo-password` | File path containing the service Mongo credential. |

### operations-ledger

Provider: `mongodb`

Logical database: `veyviz_operations_ledger`

Logical user: `veyviz_operations_ledger_app`

Cluster reference: `shared-managed-mongodb`

| Key                                         | Reference value                                               | Notes                                              |
| ------------------------------------------- | ------------------------------------------------------------- | -------------------------------------------------- |
| `OPERATIONS_LEDGER_DATABASE_ISOLATION_MODE` | `logical-db-per-service`                                      | Service-specific isolation mode override.          |
| `OPERATIONS_LEDGER_DATABASE_CLUSTER_REF`    | `shared-managed-mongodb`                                      | Operator-owned database cluster reference.         |
| `OPERATIONS_LEDGER_MONGO_URI_FILE`          | `/var/run/secrets/veyviz/db/operations-ledger-mongo-uri`      | File path containing the service Mongo URI.        |
| `OPERATIONS_LEDGER_MONGO_DB`                | `veyviz_operations_ledger`                                    | Service-owned Mongo database name.                 |
| `OPERATIONS_LEDGER_MONGO_USER`              | `veyviz_operations_ledger_app`                                | Least-privilege Mongo user.                        |
| `OPERATIONS_LEDGER_MONGO_PASSWORD_FILE`     | `/var/run/secrets/veyviz/db/operations-ledger-mongo-password` | File path containing the service Mongo credential. |

### topology

Provider: `mongodb`

Logical database: `veyviz_topology`

Logical user: `veyviz_topology_app`

Cluster reference: `shared-managed-mongodb`

| Key                                | Reference value                                      | Notes                                              |
| ---------------------------------- | ---------------------------------------------------- | -------------------------------------------------- |
| `TOPOLOGY_DATABASE_ISOLATION_MODE` | `logical-db-per-service`                             | Service-specific isolation mode override.          |
| `TOPOLOGY_DATABASE_CLUSTER_REF`    | `shared-managed-mongodb`                             | Operator-owned database cluster reference.         |
| `TOPOLOGY_MONGO_URI_FILE`          | `/var/run/secrets/veyviz/db/topology-mongo-uri`      | File path containing the service Mongo URI.        |
| `TOPOLOGY_MONGO_DB`                | `veyviz_topology`                                    | Service-owned Mongo database name.                 |
| `TOPOLOGY_MONGO_USER`              | `veyviz_topology_app`                                | Least-privilege Mongo user.                        |
| `TOPOLOGY_MONGO_PASSWORD_FILE`     | `/var/run/secrets/veyviz/db/topology-mongo-password` | File path containing the service Mongo credential. |

### device-identity

Provider: `postgresql`

Logical database: `veyviz_device_identity`

Logical user: `veyviz_device_identity_app`

Cluster reference: `shared-managed-postgresql`

| Key                                       | Reference value                                          | Notes                                                   |
| ----------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------- |
| `DEVICE_IDENTITY_DATABASE_ISOLATION_MODE` | `logical-db-per-service`                                 | Service-specific isolation mode override.               |
| `DEVICE_IDENTITY_DATABASE_CLUSTER_REF`    | `shared-managed-postgresql`                              | Operator-owned database cluster reference.              |
| `DEVICE_IDENTITY_DB_URL_FILE`             | `/var/run/secrets/veyviz/db/device-identity-db-url`      | File path containing the service PostgreSQL URL.        |
| `DEVICE_IDENTITY_DB_NAME`                 | `veyviz_device_identity`                                 | Service-owned PostgreSQL database name.                 |
| `DEVICE_IDENTITY_DB_USER`                 | `veyviz_device_identity_app`                             | Least-privilege PostgreSQL user.                        |
| `DEVICE_IDENTITY_DB_PASSWORD_FILE`        | `/var/run/secrets/veyviz/db/device-identity-db-password` | File path containing the service PostgreSQL credential. |

### runtime-config

Provider: `mongodb`

Logical database: `veyviz_runtime_config`

Logical user: `veyviz_runtime_config_app`

Cluster reference: `shared-managed-mongodb`

| Key                                      | Reference value                                            | Notes                                              |
| ---------------------------------------- | ---------------------------------------------------------- | -------------------------------------------------- |
| `RUNTIME_CONFIG_DATABASE_ISOLATION_MODE` | `logical-db-per-service`                                   | Service-specific isolation mode override.          |
| `RUNTIME_CONFIG_DATABASE_CLUSTER_REF`    | `shared-managed-mongodb`                                   | Operator-owned database cluster reference.         |
| `RUNTIME_CONFIG_MONGO_URI_FILE`          | `/var/run/secrets/veyviz/db/runtime-config-mongo-uri`      | File path containing the service Mongo URI.        |
| `RUNTIME_CONFIG_MONGO_DB`                | `veyviz_runtime_config`                                    | Service-owned Mongo database name.                 |
| `RUNTIME_CONFIG_MONGO_USER`              | `veyviz_runtime_config_app`                                | Least-privilege Mongo user.                        |
| `RUNTIME_CONFIG_MONGO_PASSWORD_FILE`     | `/var/run/secrets/veyviz/db/runtime-config-mongo-password` | File path containing the service Mongo credential. |

### watchlist

Provider: `mongodb`

Logical database: `veyviz_watchlist`

Logical user: `veyviz_watchlist_app`

Cluster reference: `shared-managed-mongodb`

| Key                                 | Reference value                                       | Notes                                              |
| ----------------------------------- | ----------------------------------------------------- | -------------------------------------------------- |
| `WATCHLIST_DATABASE_ISOLATION_MODE` | `logical-db-per-service`                              | Service-specific isolation mode override.          |
| `WATCHLIST_DATABASE_CLUSTER_REF`    | `shared-managed-mongodb`                              | Operator-owned database cluster reference.         |
| `WATCHLIST_MONGO_URI_FILE`          | `/var/run/secrets/veyviz/db/watchlist-mongo-uri`      | File path containing the service Mongo URI.        |
| `WATCHLIST_MONGO_DB`                | `veyviz_watchlist`                                    | Service-owned Mongo database name.                 |
| `WATCHLIST_MONGO_USER`              | `veyviz_watchlist_app`                                | Least-privilege Mongo user.                        |
| `WATCHLIST_MONGO_PASSWORD_FILE`     | `/var/run/secrets/veyviz/db/watchlist-mongo-password` | File path containing the service Mongo credential. |

### recordings

Provider: `mongodb`

Logical database: `veyviz_recordings`

Logical user: `veyviz_recordings_app`

Cluster reference: `shared-managed-mongodb`

| Key                                  | Reference value                                        | Notes                                              |
| ------------------------------------ | ------------------------------------------------------ | -------------------------------------------------- |
| `RECORDINGS_DATABASE_ISOLATION_MODE` | `logical-db-per-service`                               | Service-specific isolation mode override.          |
| `RECORDINGS_DATABASE_CLUSTER_REF`    | `shared-managed-mongodb`                               | Operator-owned database cluster reference.         |
| `RECORDINGS_MONGO_URI_FILE`          | `/var/run/secrets/veyviz/db/recordings-mongo-uri`      | File path containing the service Mongo URI.        |
| `RECORDINGS_MONGO_DB`                | `veyviz_recordings`                                    | Service-owned Mongo database name.                 |
| `RECORDINGS_MONGO_USER`              | `veyviz_recordings_app`                                | Least-privilege Mongo user.                        |
| `RECORDINGS_MONGO_PASSWORD_FILE`     | `/var/run/secrets/veyviz/db/recordings-mongo-password` | File path containing the service Mongo credential. |

### reports

Provider: `mongodb`

Logical database: `veyviz_reports`

Logical user: `veyviz_reports_app`

Cluster reference: `shared-managed-mongodb`

| Key                               | Reference value                                     | Notes                                              |
| --------------------------------- | --------------------------------------------------- | -------------------------------------------------- |
| `REPORTS_DATABASE_ISOLATION_MODE` | `logical-db-per-service`                            | Service-specific isolation mode override.          |
| `REPORTS_DATABASE_CLUSTER_REF`    | `shared-managed-mongodb`                            | Operator-owned database cluster reference.         |
| `REPORTS_MONGO_URI_FILE`          | `/var/run/secrets/veyviz/db/reports-mongo-uri`      | File path containing the service Mongo URI.        |
| `REPORTS_MONGO_DB`                | `veyviz_reports`                                    | Service-owned Mongo database name.                 |
| `REPORTS_MONGO_USER`              | `veyviz_reports_app`                                | Least-privilege Mongo user.                        |
| `REPORTS_MONGO_PASSWORD_FILE`     | `/var/run/secrets/veyviz/db/reports-mongo-password` | File path containing the service Mongo credential. |

### forensics

Provider: `postgresql`

Logical database: `forensics`

Logical user: `forensics`

Cluster reference: `forensics-postgresql`

| Key                                 | Reference value                                    | Notes                                                   |
| ----------------------------------- | -------------------------------------------------- | ------------------------------------------------------- |
| `FORENSICS_DATABASE_ISOLATION_MODE` | `logical-db-per-service`                           | Service-specific isolation mode override.               |
| `FORENSICS_DATABASE_CLUSTER_REF`    | `forensics-postgresql`                             | Operator-owned database cluster reference.              |
| `FORENSICS_DB_URL_FILE`             | `/var/run/secrets/veyviz/db/forensics-db-url`      | File path containing the service PostgreSQL URL.        |
| `FORENSICS_DB_NAME`                 | `forensics`                                        | Service-owned PostgreSQL database name.                 |
| `FORENSICS_DB_USER`                 | `forensics`                                        | Least-privilege PostgreSQL user.                        |
| `FORENSICS_DB_PASSWORD_FILE`        | `/var/run/secrets/veyviz/db/forensics-db-password` | File path containing the service PostgreSQL credential. |

### legal

Provider: `mongodb`

Logical database: `veyviz_legal`

Logical user: `veyviz_legal_app`

Cluster reference: `shared-managed-mongodb`

| Key                             | Reference value                                   | Notes                                              |
| ------------------------------- | ------------------------------------------------- | -------------------------------------------------- |
| `LEGAL_DATABASE_ISOLATION_MODE` | `logical-db-per-service`                          | Service-specific isolation mode override.          |
| `LEGAL_DATABASE_CLUSTER_REF`    | `shared-managed-mongodb`                          | Operator-owned database cluster reference.         |
| `LEGAL_MONGO_URI_FILE`          | `/var/run/secrets/veyviz/db/legal-mongo-uri`      | File path containing the service Mongo URI.        |
| `LEGAL_MONGO_DB`                | `veyviz_legal`                                    | Service-owned Mongo database name.                 |
| `LEGAL_MONGO_USER`              | `veyviz_legal_app`                                | Least-privilege Mongo user.                        |
| `LEGAL_MONGO_PASSWORD_FILE`     | `/var/run/secrets/veyviz/db/legal-mongo-password` | File path containing the service Mongo credential. |

### policy-audit

Provider: `postgresql`

Logical database: `veyviz_policy_audit`

Logical user: `veyviz_policy_audit_app`

Cluster reference: `shared-managed-postgresql`

| Key                                    | Reference value                                       | Notes                                                   |
| -------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------- |
| `POLICY_AUDIT_DATABASE_ISOLATION_MODE` | `logical-db-per-service`                              | Service-specific isolation mode override.               |
| `POLICY_AUDIT_DATABASE_CLUSTER_REF`    | `shared-managed-postgresql`                           | Operator-owned database cluster reference.              |
| `POLICY_AUDIT_DB_URL_FILE`             | `/var/run/secrets/veyviz/db/policy-audit-db-url`      | File path containing the service PostgreSQL URL.        |
| `POLICY_AUDIT_DB_NAME`                 | `veyviz_policy_audit`                                 | Service-owned PostgreSQL database name.                 |
| `POLICY_AUDIT_DB_USER`                 | `veyviz_policy_audit_app`                             | Least-privilege PostgreSQL user.                        |
| `POLICY_AUDIT_DB_PASSWORD_FILE`        | `/var/run/secrets/veyviz/db/policy-audit-db-password` | File path containing the service PostgreSQL credential. |

### tenancy

Provider: `mongodb`

Logical database: `veyviz_tenancy`

Logical user: `veyviz_tenancy_app`

Cluster reference: `shared-managed-mongodb`

| Key                               | Reference value                                     | Notes                                              |
| --------------------------------- | --------------------------------------------------- | -------------------------------------------------- |
| `TENANCY_DATABASE_ISOLATION_MODE` | `logical-db-per-service`                            | Service-specific isolation mode override.          |
| `TENANCY_DATABASE_CLUSTER_REF`    | `shared-managed-mongodb`                            | Operator-owned database cluster reference.         |
| `TENANCY_MONGO_URI_FILE`          | `/var/run/secrets/veyviz/db/tenancy-mongo-uri`      | File path containing the service Mongo URI.        |
| `TENANCY_MONGO_DB`                | `veyviz_tenancy`                                    | Service-owned Mongo database name.                 |
| `TENANCY_MONGO_USER`              | `veyviz_tenancy_app`                                | Least-privilege Mongo user.                        |
| `TENANCY_MONGO_PASSWORD_FILE`     | `/var/run/secrets/veyviz/db/tenancy-mongo-password` | File path containing the service Mongo credential. |
