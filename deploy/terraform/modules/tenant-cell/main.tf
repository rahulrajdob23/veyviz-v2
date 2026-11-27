locals {
  common_labels = {
    app         = "veyviz-hub"
    environment = var.environment
    tenant      = var.tenant_id
    isolation   = var.tenant_isolation_tier
  }

  tenant_dedicated       = var.tenant_isolation_tier != "shared"
  sql_enabled            = var.postgres_mode == "tenant-dedicated"
  redis_enabled          = var.redis_mode == "tenant-dedicated"
  redis_in_cluster       = var.redis_mode == "in-cluster"
  bucket_enabled         = var.bucket_mode == "tenant-dedicated-bucket"
  secret_prefix          = coalesce(var.secret_prefix, "veyviz-${var.environment}-${var.tenant_isolation_tier}")
  turn_ip_name           = coalesce(var.turn_static_ip_name, "${var.name_prefix}-${var.tenant_id}-turn-ip")
  split_cloud_sql        = var.cloud_sql_instance_topology == "split"
  split_redis            = var.redis_instance_topology == "split"
  manage_secret_material = var.manage_secret_material

  keycloak_db_username_secret        = "${local.secret_prefix}-keycloak-db-username"
  keycloak_db_password_secret        = "${local.secret_prefix}-keycloak-db-password"
  forensics_db_password_secret       = "${local.secret_prefix}-forensics-db-password"
  device_identity_db_password_secret = "${local.secret_prefix}-device-identity-db-password"
  device_identity_db_url_secret      = "${local.secret_prefix}-device-identity-db-url"
  policy_audit_db_password_secret    = "${local.secret_prefix}-policy-audit-db-password"
  policy_audit_db_url_secret         = "${local.secret_prefix}-policy-audit-db-url"
  ingest_edge_proof_secret           = "${local.secret_prefix}-ingest-edge-proof"
  has_ingest_edge_proof_secret       = contains(var.secret_names, local.ingest_edge_proof_secret)
  mongo_host                         = "mongodb-0.mongodb.${var.kubernetes_namespace}.svc.cluster.local"
  mongo_authority_enabled            = var.mongodb_authority_enabled && local.manage_secret_material
  redis_scheme                       = var.redis_transit_encryption_mode == "SERVER_AUTHENTICATION" ? "rediss" : "redis"

  # The redis-core StatefulSet endpoint. This is both the authority for the
  # *-redis-url secrets below and the value the redis_main_host/redis_main_port
  # outputs carry when redis_mode = "in-cluster", because those outputs feed the
  # eight *-redis-host/*-redis-ip Helm runtime placeholders. Leaving them null
  # would leave the base values at TERRAFORM_OUTPUT_REQUIRED and fail
  # tools/deploy/validate-veyviz-product-greenfield-config.mjs on the day-one
  # path. The placeholders that render an ipBlock CIDR are all wrapped in
  # {{- if .Values.redisCore.enabled }} and are not emitted in this mode, so a
  # DNS name here is only ever consumed as REDIS_HOST/REDIS_PORT.
  redis_in_cluster_host = "redis-core.${var.kubernetes_namespace}.svc.cluster.local"
  redis_in_cluster_port = 6379

  mongo_service_authorities = {
    alerts = {
      username = "svc_alerts"
      database = "veyviz_prod_alerts"
    }
    analytics = {
      username = "svc_analytics"
      database = "veyviz_prod_analytics"
    }
    integrations = {
      username = "svc_integrations"
      database = "veyviz_prod_integrations"
    }
    iam = {
      username = "svc_iam"
      database = "veyviz_iam"
    }
    legal = {
      username = "svc_legal"
      database = "veyviz_legal"
    }
    lpr = {
      username = "svc_lpr"
      database = "veyviz_lpr"
    }
    mobile-experience = {
      username = "svc_mobile_experience"
      database = "veyviz_mobile_experience"
    }
    operations-ledger = {
      username = "svc_operations_ledger"
      database = "veyviz_operations_ledger"
    }
    recordings = {
      username = "svc_recordings"
      database = "veyviz_prod_recordings"
    }
    reports = {
      username = "svc_reports"
      database = "veyviz_prod_reports"
    }
    redis-publisher-lifecycle = {
      username = "svc_redis_publisher_lifecycle"
      database = "veyviz_redis_publisher_lifecycle"
    }
    runtime-config = {
      username = "svc_runtime_config"
      database = "veyviz_runtime_config"
    }
    tenancy = {
      username = "svc_tenancy"
      database = "veyviz_tenancy"
    }
    topology = {
      username = "svc_topology"
      database = "veyviz_prod_topology"
    }
    watchlist = {
      username = "svc_watchlist"
      database = "veyviz_prod_watchlist"
    }
  }

  mongo_admin_uri_secret               = "${local.secret_prefix}-mongodb-admin-uri"
  mongo_keyfile_secret                 = "${local.secret_prefix}-mongodb-keyfile"
  mongo_backup_uri_secret              = "${local.secret_prefix}-mongodb-backup-uri"
  mongo_ledger_migrate_secret          = "${local.secret_prefix}-mongodb-operations-ledger-migration-uri"
  mongo_iam_migrate_secret             = "${local.secret_prefix}-mongodb-iam-migration-uri"
  mongo_redis_publisher_migrate_secret = "${local.secret_prefix}-mongodb-redis-publisher-lifecycle-migration-uri"

  secret_access_bindings = {
    for binding in flatten([
      for secret_name, service_accounts in var.secret_access_bindings : [
        for service_account in service_accounts : {
          key             = "${secret_name}:${service_account}"
          secret_name     = secret_name
          service_account = service_account
        }
      ]
    ]) : binding.key => binding
  }

  workload_project_iam_role_bindings = {
    for binding in flatten([
      for service_account, roles in var.workload_project_iam_roles : [
        for role in roles : {
          key             = "${service_account}:${role}"
          service_account = service_account
          role            = role
        }
      ]
    ]) : binding.key => binding
  }

  bucket_iam_role_bindings = {
    for binding in flatten([
      for bucket_name, roles in var.bucket_iam_bindings : [
        for role, service_accounts in roles : [
          for service_account in service_accounts : {
            key             = "${bucket_name}:${role}:${service_account}"
            bucket_name     = bucket_name
            role            = role
            service_account = service_account
          }
        ]
      ]
    ]) : binding.key => binding
  }

  operator_owned_runtime_secret_names = toset([
    "${local.secret_prefix}-alerts-aisensy-api-campaign-key",
    "${local.secret_prefix}-alerts-meta-phone-number-id",
    "${local.secret_prefix}-alerts-meta-whatsapp-token",
    "${local.secret_prefix}-alerts-smtp-password",
    "${local.secret_prefix}-alerts-twilio-auth-token",
    "${local.secret_prefix}-forensics-processor-bearer-token",
    "${local.secret_prefix}-keycloak-smtp-password",
    "${local.secret_prefix}-mobile-push-token-encryption-key",
    "${local.secret_prefix}-mobile-push-trial-policy",
    "${local.secret_prefix}-reports-smtp-pass",
    "${local.secret_prefix}-reports-smtp-user",
    "${local.secret_prefix}-reports-summary-llm-api-key",
    "${local.secret_prefix}-tailscale-oauth-client-id",
    "${local.secret_prefix}-tailscale-oauth-client-secret",
  ])

  keycloak_realm_bootstrap_secret_names = toset(flatten([
    for credentials in values(var.keycloak_realm_bootstrap_credentials) : [
      credentials.admin_password_secret_name,
      credentials.viewer_password_secret_name,
    ]
  ]))

  external_bucket_iam_role_bindings = {
    for binding in flatten([
      for bucket_name, roles in var.external_bucket_iam_bindings : [
        for role, service_accounts in roles : [
          for service_account in service_accounts : {
            key             = "${bucket_name}:${role}:${service_account}"
            bucket_name     = bucket_name
            role            = role
            service_account = service_account
          }
        ]
      ]
    ]) : binding.key => binding
  }

  random_runtime_secret_names = setunion(toset([
    "${local.secret_prefix}-alerts-internal-service-token",
    "${local.secret_prefix}-analytics-internal-service-token",
    "${local.secret_prefix}-api-alerts-internal-service-token",
    "${local.secret_prefix}-api-alerts-metrics-internal-token",
    "${local.secret_prefix}-api-alerts-ws-ticket-secret",
    "${local.secret_prefix}-api-internal-service-token",
    local.ingest_edge_proof_secret,
    "${local.secret_prefix}-api-metrics-internal-token",
    "${local.secret_prefix}-api-ws-ticket-secret",
    "${local.secret_prefix}-device-identity-internal-service-token",
    "${local.secret_prefix}-device-identity-forensics-validation-jwt-secret",
    "${local.secret_prefix}-forensics-dependency-jwt-secret",
    "${local.secret_prefix}-forensics-service-jwt-secret",
    "${local.secret_prefix}-integrations-webhook-signing-secret",
    "${local.secret_prefix}-iam-internal-service-token",
    "${local.secret_prefix}-iam-keycloak-smtp-hash-key",
    # Authorizes iam.operator-realm.bootstrap. 48 random chars from random_password.runtime_secret
    # (well over the 32 bytes the command's HMAC needs), read by iam-service alone. Until this
    # secret has a version the command refuses on every cell, which is the intended state.
    "${local.secret_prefix}-iam-operator-bootstrap-secret",
    "${local.secret_prefix}-keycloak-admin-password",
    "${local.secret_prefix}-keycloak-api-client-secret",
    "${local.secret_prefix}-keycloak-bridge-client-secret",
    "${local.secret_prefix}-keycloak-bootstrap-admin-password",
    "${local.secret_prefix}-keycloak-bootstrap-lnpr-denied-password",
    "${local.secret_prefix}-keycloak-bootstrap-viewer-password",
    "${local.secret_prefix}-keycloak-e2e-client-secret",
    "${local.secret_prefix}-keycloak-mobile-native-direct-client-secret",
    "${local.secret_prefix}-live-video-internal-service-token",
    "${local.secret_prefix}-live-video-mqtt-password",
    "${local.secret_prefix}-live-video-processor-ai-bearer-token",
    "${local.secret_prefix}-live-video-turn-pass",
    "${local.secret_prefix}-live-video-turn-static-auth-secret",
    "${local.secret_prefix}-live-video-ws-ticket-secret",
    "${local.secret_prefix}-mobile-notification-subscriber-token",
    "${local.secret_prefix}-provider-delivery-callback-hmac-key",
    "${local.secret_prefix}-recordings-internal-service-token",
    "${local.secret_prefix}-reports-internal-service-token",
    "${local.secret_prefix}-redis-core-admin-password",
    "${local.secret_prefix}-redis-publisher-gateway-admin-password",
    "${local.secret_prefix}-redis-publisher-lifecycle-internal-service-token",
    "${local.secret_prefix}-runtime-config-internal-service-token",
    "${local.secret_prefix}-signaling-live-control-internal-service-token",
    "${local.secret_prefix}-iam-live-reader-security-signing-secret",
    "${local.secret_prefix}-watchlist-internal-service-token",
    "${local.secret_prefix}-web-nextauth-secret",
    "${local.secret_prefix}-web-oidc-client-secret",
  ]), local.keycloak_realm_bootstrap_secret_names,
    contains(var.secret_names, "${local.secret_prefix}-ledger-alerts-fact-token") ? toset(["${local.secret_prefix}-ledger-alerts-fact-token"]) : toset([]),
    contains(var.secret_names, "${local.secret_prefix}-ledger-iam-task-role-reader-token") ? toset(["${local.secret_prefix}-ledger-iam-task-role-reader-token"]) : toset([]),
    contains(var.secret_names, "${local.secret_prefix}-ticketing-gateway-iam-action-token") ? toset(["${local.secret_prefix}-ticketing-gateway-iam-action-token"]) : toset([]))

  mongo_runtime_service_secret_values = local.mongo_authority_enabled && var.mongodb_authority_publish_service_uris ? {
    for name, authority in local.mongo_service_authorities :
    "${local.secret_prefix}-${name}-mongo-uri" => "mongodb://${urlencode(authority.username)}:${urlencode(random_password.mongodb_service[name].result)}@${local.mongo_host}:27017/${urlencode(authority.database)}?replicaSet=rs0&authSource=${urlencode(authority.database)}"
    } : {
    for name, authority in local.mongo_service_authorities :
    "${local.secret_prefix}-${name}-mongo-uri" => "mongodb://${local.mongo_host}:27017/${authority.database}?replicaSet=rs0"
  }

  mongo_bootstrap_service_secret_values = local.mongo_authority_enabled ? {
    for name, authority in local.mongo_service_authorities :
    "${local.secret_prefix}-mongodb-bootstrap-${name}-uri" => "mongodb://${urlencode(authority.username)}:${urlencode(random_password.mongodb_service[name].result)}@${local.mongo_host}:27017/${urlencode(authority.database)}?replicaSet=rs0&authSource=${urlencode(authority.database)}"
  } : {}

  mongo_secret_values = merge(
    local.mongo_runtime_service_secret_values,
    local.mongo_bootstrap_service_secret_values,
    local.mongo_authority_enabled ?
    {
      (local.mongo_admin_uri_secret)               = "mongodb://veyviz_root:${urlencode(random_password.mongodb_root[0].result)}@${local.mongo_host}:27017/admin?replicaSet=rs0&authSource=admin"
      (local.mongo_keyfile_secret)                 = random_password.mongodb_keyfile[0].result
      (local.mongo_backup_uri_secret)              = "mongodb://veyviz_backup:${urlencode(random_password.mongodb_backup[0].result)}@${local.mongo_host}:27017/admin?replicaSet=rs0&authSource=admin"
      (local.mongo_ledger_migrate_secret)          = "mongodb://veyviz_ledger_migration:${urlencode(random_password.mongodb_ledger_migration[0].result)}@${local.mongo_host}:27017/admin?replicaSet=rs0&authSource=admin"
      (local.mongo_iam_migrate_secret)             = "mongodb://veyviz_iam_migration:${urlencode(random_password.mongodb_iam_migration[0].result)}@${local.mongo_host}:27017/admin?replicaSet=rs0&authSource=admin"
      (local.mongo_redis_publisher_migrate_secret) = "mongodb://veyviz_redis_publisher_migration:${urlencode(random_password.mongodb_redis_publisher_migration[0].result)}@${local.mongo_host}:27017/admin?replicaSet=rs0&authSource=admin"
    } : {}
  )

  redis_auth_host        = local.redis_enabled ? (local.split_redis ? google_redis_instance.auth[0].host : google_redis_instance.main[0].host) : null
  redis_auth_port        = local.redis_enabled ? (local.split_redis ? google_redis_instance.auth[0].port : google_redis_instance.main[0].port) : null
  redis_auth_auth_string = local.redis_enabled ? (local.split_redis ? google_redis_instance.auth[0].auth_string : google_redis_instance.main[0].auth_string) : null
  mqtt_server_dns_names = distinct(concat(
    [
      "vernemq",
      "vernemq.${var.kubernetes_namespace}",
      "vernemq.${var.kubernetes_namespace}.svc",
      "vernemq.${var.kubernetes_namespace}.svc.cluster.local",
    ],
    var.mqtt_server_additional_dns_names,
  ))
  mqtt_server_ip_addresses = distinct(var.mqtt_server_additional_ip_addresses)

  # In-cluster Redis (redis_mode = "in-cluster") replaces Memorystore with the
  # redis-core StatefulSet. The DB-index partition is preserved key for key:
  # alerts /1, analytics /2, api /0, integrations /3, live-video /4, topology /0,
  # watchlist /1, web-auth /0. api, topology and web-auth already share DB 0 on
  # one instance because redis_instance_topology is "shared", so collapsing onto
  # a single in-cluster server changes no key namespace.
  #
  # Plaintext redis:// deliberately, not rediss://. Memorystore here runs with
  # redis_transit_encryption_mode = "DISABLED", so this is not a downgrade, and
  # six of the fourteen consumers (web, iam-service, signaling, mqtt-bridge,
  # api-gateway-alerts, watchlist-service) do not mount
  # internal-http-pki/node-extra-ca-bundle.crt, so a self-signed rediss:// would
  # fail closed for them. The boundary is the redis-core NetworkPolicy plus
  # requirepass. Enabling TLS means mounting the CA into every consumer first.
  redis_in_cluster_secret_values = local.redis_in_cluster && local.manage_secret_material ? {
    for suffix, db in {
      "alerts"       = 1
      "analytics"    = 2
      "api"          = 0
      "integrations" = 3
      "live-video"   = 4
      "topology"     = 0
      "watchlist"    = 1
      "web-auth"     = 0
    } :
    "${local.secret_prefix}-${suffix}-redis-url" => "redis://default:${urlencode(random_password.runtime_secret["${local.secret_prefix}-redis-core-admin-password"].result)}@${local.redis_in_cluster_host}:${local.redis_in_cluster_port}/${db}"
  } : {}

  redis_memorystore_secret_values = local.redis_enabled ? {
    "${local.secret_prefix}-alerts-redis-url"       = "${local.redis_scheme}://:${urlencode(google_redis_instance.main[0].auth_string)}@${google_redis_instance.main[0].host}:${google_redis_instance.main[0].port}/1"
    "${local.secret_prefix}-analytics-redis-url"    = "${local.redis_scheme}://:${urlencode(google_redis_instance.main[0].auth_string)}@${google_redis_instance.main[0].host}:${google_redis_instance.main[0].port}/2"
    "${local.secret_prefix}-api-redis-url"          = "${local.redis_scheme}://:${urlencode(google_redis_instance.main[0].auth_string)}@${google_redis_instance.main[0].host}:${google_redis_instance.main[0].port}/0"
    "${local.secret_prefix}-integrations-redis-url" = "${local.redis_scheme}://:${urlencode(google_redis_instance.main[0].auth_string)}@${google_redis_instance.main[0].host}:${google_redis_instance.main[0].port}/3"
    "${local.secret_prefix}-live-video-redis-url"   = "${local.redis_scheme}://:${urlencode(google_redis_instance.main[0].auth_string)}@${google_redis_instance.main[0].host}:${google_redis_instance.main[0].port}/4"
    "${local.secret_prefix}-topology-redis-url"     = "${local.redis_scheme}://:${urlencode(google_redis_instance.main[0].auth_string)}@${google_redis_instance.main[0].host}:${google_redis_instance.main[0].port}/0"
    "${local.secret_prefix}-watchlist-redis-url"    = "${local.redis_scheme}://:${urlencode(google_redis_instance.main[0].auth_string)}@${google_redis_instance.main[0].host}:${google_redis_instance.main[0].port}/1"
    "${local.secret_prefix}-web-auth-redis-url"     = "${local.redis_scheme}://:${urlencode(local.redis_auth_auth_string)}@${local.redis_auth_host}:${local.redis_auth_port}/0"
  } : {}

  redis_secret_values = local.redis_in_cluster ? local.redis_in_cluster_secret_values : local.redis_memorystore_secret_values

  # The publisher gateway is its own in-cluster StatefulSet and has nothing to do
  # with Memorystore; gating it on redis_enabled alone would drop its URL secret
  # the moment redis_mode became "in-cluster".
  redis_publisher_gateway_secret_values = (local.redis_enabled || local.redis_in_cluster) && local.manage_secret_material ? {
    "${local.secret_prefix}-redis-publisher-gateway-url" = "rediss://default:${urlencode(random_password.runtime_secret["${local.secret_prefix}-redis-publisher-gateway-admin-password"].result)}@redis-publisher-gateway.${var.kubernetes_namespace}.svc.cluster.local:6379/0"
  } : {}

  device_identity_db_secret_values = local.sql_enabled && local.manage_secret_material ? {
    (local.device_identity_db_password_secret) = random_password.device_identity_db[0].result
    (local.device_identity_db_url_secret)      = "postgresql://${urlencode(var.device_identity_database_user)}:${urlencode(random_password.device_identity_db[0].result)}@${google_sql_database_instance.keycloak[0].private_ip_address}:5432/${urlencode(var.device_identity_database_name)}"
  } : {}

  policy_audit_db_secret_values = local.sql_enabled && local.manage_secret_material ? {
    (local.policy_audit_db_password_secret) = random_password.policy_audit_db[0].result
    (local.policy_audit_db_url_secret)      = "postgresql://${urlencode(var.policy_audit_database_user)}:${urlencode(random_password.policy_audit_db[0].result)}@${google_sql_database_instance.keycloak[0].private_ip_address}:5432/${urlencode(var.policy_audit_database_name)}"
  } : {}

  static_secret_values = local.manage_secret_material ? {
    "${local.secret_prefix}-forensics-db-ca-cert"                   = "cloud-sql-auth-proxy"
    "${local.secret_prefix}-forensics-service-jwt-secrets"          = random_password.runtime_secret["${local.secret_prefix}-forensics-service-jwt-secret"].result
    "${local.secret_prefix}-keycloak-admin-username"                = "admin"
    "${local.secret_prefix}-keycloak-smtp-password"                 = "disabled"
    "${local.secret_prefix}-tenancy-operator-assertion-secrets"     = "primary=${random_password.tenancy_operator_assertion_signing_key[0].result}"
    "${local.secret_prefix}-topology-service-client-ca-cert"        = tls_self_signed_cert.service_client_ca[0].cert_pem
    "${local.secret_prefix}-topology-service-client-ca-private-key" = tls_private_key.service_client_ca[0].private_key_pem
  } : {}

  private_key_secret_values = local.manage_secret_material ? {
    "${local.secret_prefix}-api-alerts-jwt-signing-private-key" = tls_private_key.api_alerts_jwt[0].private_key_pem
    "${local.secret_prefix}-api-jwt-signing-private-key"        = tls_private_key.api_jwt[0].private_key_pem
    "${local.secret_prefix}-api-rtsp-publish-jwt-private-key"   = tls_private_key.rtsp_publish_jwt[0].private_key_pem
  } : {}

  live_video_secret_values = local.manage_secret_material ? {
    "${local.secret_prefix}-live-video-device-ca-cert"        = tls_self_signed_cert.live_video_device_ca[0].cert_pem
    "${local.secret_prefix}-live-video-device-ca-private-key" = tls_private_key.live_video_device_ca[0].private_key_pem
    "${local.secret_prefix}-live-video-internal-http-ca-cert" = tls_self_signed_cert.live_video_internal_http_ca[0].cert_pem
    "${local.secret_prefix}-live-video-mediamtx-webrtc-cert"  = tls_locally_signed_cert.mediamtx_webrtc[0].cert_pem
    "${local.secret_prefix}-live-video-mediamtx-webrtc-key"   = tls_private_key.mediamtx_webrtc[0].private_key_pem
    "${local.secret_prefix}-live-video-mqtt-client-cert"      = tls_locally_signed_cert.mqtt_client[0].cert_pem
    "${local.secret_prefix}-live-video-mqtt-client-key"       = tls_private_key.mqtt_client[0].private_key_pem
    "${local.secret_prefix}-live-video-mqtt-server-cert"      = tls_locally_signed_cert.mqtt_server[0].cert_pem
    "${local.secret_prefix}-live-video-mqtt-server-key"       = tls_private_key.mqtt_server[0].private_key_pem
    "${local.secret_prefix}-live-video-turn-tls-cert"         = tls_locally_signed_cert.turn[0].cert_pem
    "${local.secret_prefix}-live-video-turn-tls-key"          = tls_private_key.turn[0].private_key_pem
  } : {}

  # This proof must be identical in the GCP LB and API Gateway pods. Generate it
  # even for externally managed secret-material profiles when the shell is declared.
  external_ingest_edge_proof_secret_values = !local.manage_secret_material && local.has_ingest_edge_proof_secret ? {
    (local.ingest_edge_proof_secret) = random_password.ingest_edge_proof[0].result
  } : {}

  runtime_secret_values = merge(
    local.manage_secret_material ? { for name in local.random_runtime_secret_names : name => random_password.runtime_secret[name].result } : {},
    local.external_ingest_edge_proof_secret_values,
    local.mongo_secret_values,
    local.redis_secret_values,
    local.redis_publisher_gateway_secret_values,
    local.device_identity_db_secret_values,
    local.policy_audit_db_secret_values,
    local.static_secret_values,
    local.private_key_secret_values,
    local.live_video_secret_values,
    var.runtime_secret_value_overrides,
  )

  runtime_secret_version_names = toset([
    for name in keys(nonsensitive(local.runtime_secret_values)) : name
    if contains(var.secret_names, name) &&
    !contains(local.operator_owned_runtime_secret_names, name) &&
    !contains([
      local.keycloak_db_username_secret,
      local.keycloak_db_password_secret,
      local.forensics_db_password_secret,
      local.device_identity_db_password_secret,
      local.device_identity_db_url_secret,
      local.policy_audit_db_password_secret,
      local.policy_audit_db_url_secret,
    ], name)
  ])

  # Operator-provided values are published only when explicitly supplied
  # outside Git. Terraform never generates them or destroys prior versions;
  # rotation requires an explicit write-only version counter increment.
  operator_runtime_secret_version_names = toset([
    for name in keys(nonsensitive(var.runtime_secret_value_overrides)) : name
    if contains(var.secret_names, name) &&
    contains(local.operator_owned_runtime_secret_names, name) &&
    trimspace(nonsensitive(var.runtime_secret_value_overrides[name])) != ""
  ])

}

resource "google_service_account" "workload" {
  for_each = toset(var.workload_service_accounts)

  account_id   = "${trimsuffix(substr(replace("${var.name_prefix}-${each.key}", "_", "-"), 0, 23), "-")}-${substr(sha1(each.key), 0, 6)}"
  display_name = "Veyviz ${var.tenant_id} ${each.key}"
  project      = var.gcp_project_id
}

resource "google_secret_manager_secret" "tenant" {
  for_each = toset(var.secret_names)

  project   = var.gcp_project_id
  secret_id = each.key

  replication {
    auto {}
  }

  labels = local.common_labels
}

resource "google_service_account_iam_member" "workload_identity" {
  for_each = toset(var.workload_service_accounts)

  service_account_id = google_service_account.workload[each.key].name
  role               = "roles/iam.workloadIdentityUser"
  member             = "serviceAccount:${var.gcp_project_id}.svc.id.goog[${lookup(var.workload_identity_namespaces, each.key, var.kubernetes_namespace)}/${lookup(var.workload_identity_service_account_names, each.key, each.key)}]"
}

resource "google_secret_manager_secret_iam_member" "secret_accessor" {
  for_each = {
    for key, binding in local.secret_access_bindings :
    key => binding
    if contains(var.secret_names, binding.secret_name) && contains(var.workload_service_accounts, binding.service_account)
  }

  project   = var.gcp_project_id
  secret_id = google_secret_manager_secret.tenant[each.value.secret_name].secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.workload[each.value.service_account].email}"
}

resource "google_project_iam_member" "cloud_sql_client" {
  for_each = {
    for service_account in var.cloud_sql_client_service_accounts :
    service_account => service_account
    if contains(var.workload_service_accounts, service_account)
  }

  project = var.gcp_project_id
  role    = "roles/cloudsql.client"
  member  = "serviceAccount:${google_service_account.workload[each.key].email}"
}

resource "google_project_iam_member" "workload_project_role" {
  for_each = {
    for key, binding in local.workload_project_iam_role_bindings :
    key => binding
    if contains(var.workload_service_accounts, binding.service_account)
  }

  project = var.gcp_project_id
  role    = each.value.role
  member  = "serviceAccount:${google_service_account.workload[each.value.service_account].email}"
}

resource "google_service_account_iam_member" "workload_private_media_signer" {
  for_each = {
    for service_account in var.workload_private_media_signing_service_accounts :
    service_account => service_account
    if contains(var.workload_service_accounts, service_account)
  }

  service_account_id = google_service_account.workload[each.key].name
  role               = "roles/iam.serviceAccountTokenCreator"
  member             = "serviceAccount:${google_service_account.workload[each.key].email}"
}

resource "google_storage_bucket" "tenant" {
  for_each = local.bucket_enabled ? toset(var.bucket_names) : toset([])

  name     = each.key
  location = var.region
  project  = var.gcp_project_id
  # This release is reconciling a clean staging cell. Tenant buckets that are no
  # longer declared must be removable together with their retained object versions.
  force_destroy               = true
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  labels = local.common_labels

  versioning {
    enabled = true
  }

  lifecycle_rule {
    action {
      type          = "SetStorageClass"
      storage_class = "NEARLINE"
    }

    condition {
      age = 30
    }
  }

  # Versioning is on, so deleting or overwriting an object only hides the old generation:
  # it keeps billing until a noncurrent rule removes it. Without this, deleting a recording
  # frees zero bytes. 30 days is the accidental-delete recovery window.
  # ponytail: a version superseded just before the age-30 class change can be deleted
  # inside NEARLINE's 30-day minimum and incur a small early-deletion charge; raise this
  # to 60 if that shows up on the invoice.
  lifecycle_rule {
    action {
      type = "Delete"
    }

    condition {
      days_since_noncurrent_time = 30
    }
  }

  dynamic "lifecycle_rule" {
    for_each = lookup(var.bucket_object_expiration_rules, each.key, [])
    content {
      action {
        type = "Delete"
      }
      condition {
        age            = lifecycle_rule.value.days
        matches_prefix = [lifecycle_rule.value.prefix]
      }
    }
  }
}

resource "google_storage_bucket_iam_member" "workload_bucket_access" {
  for_each = {
    for key, binding in local.bucket_iam_role_bindings :
    key => binding
    if local.bucket_enabled &&
    contains(var.bucket_names, binding.bucket_name) &&
    contains(var.workload_service_accounts, binding.service_account)
  }

  bucket = google_storage_bucket.tenant[each.value.bucket_name].name
  role   = each.value.role
  member = "serviceAccount:${google_service_account.workload[each.value.service_account].email}"
}

resource "google_storage_bucket_iam_member" "external_workload_bucket_access" {
  for_each = {
    for key, binding in local.external_bucket_iam_role_bindings :
    key => binding
    if contains(var.workload_service_accounts, binding.service_account)
  }

  bucket = each.value.bucket_name
  role   = each.value.role
  member = "serviceAccount:${google_service_account.workload[each.value.service_account].email}"
}

resource "google_compute_address" "turn" {
  count = var.create_turn_static_ip ? 1 : 0

  name         = local.turn_ip_name
  project      = var.gcp_project_id
  region       = var.region
  address_type = "EXTERNAL"
  network_tier = "PREMIUM"

  labels = local.common_labels
}

resource "random_password" "keycloak_db" {
  count = local.sql_enabled && local.manage_secret_material ? 1 : 0

  length           = 32
  special          = true
  override_special = "_-"
}

resource "random_password" "forensics_db" {
  count = local.sql_enabled && local.manage_secret_material ? 1 : 0

  length           = 32
  special          = true
  override_special = "_-"
}

resource "random_password" "device_identity_db" {
  count = local.sql_enabled && local.manage_secret_material ? 1 : 0

  length           = 32
  special          = true
  override_special = "_-"
}

resource "random_password" "policy_audit_db" {
  count = local.sql_enabled && local.manage_secret_material ? 1 : 0

  length           = 32
  special          = true
  override_special = "_-"
}

resource "random_password" "runtime_secret" {
  for_each = local.manage_secret_material ? local.random_runtime_secret_names : toset([])

  length  = 48
  special = false
}

resource "random_password" "tenancy_operator_assertion_signing_key" {
  count = local.manage_secret_material ? 1 : 0

  length  = 48
  special = false
}

resource "random_password" "mongodb_root" {
  count = local.mongo_authority_enabled ? 1 : 0

  length  = 48
  special = false
}

resource "random_password" "mongodb_keyfile" {
  count = local.mongo_authority_enabled ? 1 : 0

  length  = 756
  special = false
}

resource "random_password" "mongodb_service" {
  for_each = local.mongo_authority_enabled ? local.mongo_service_authorities : {}

  length  = 48
  special = false
}

resource "random_password" "mongodb_backup" {
  count = local.mongo_authority_enabled ? 1 : 0

  length  = 48
  special = false
}

resource "random_password" "mongodb_ledger_migration" {
  count = local.mongo_authority_enabled ? 1 : 0

  length  = 48
  special = false
}

resource "random_password" "mongodb_iam_migration" {
  count = local.mongo_authority_enabled ? 1 : 0

  length  = 48
  special = false
}

resource "random_password" "mongodb_redis_publisher_migration" {
  count = local.mongo_authority_enabled ? 1 : 0

  length  = 48
  special = false
}

resource "random_password" "ingest_edge_proof" {
  count = !local.manage_secret_material && local.has_ingest_edge_proof_secret ? 1 : 0

  length  = 48
  special = false
}

resource "tls_private_key" "api_alerts_jwt" {
  count = local.manage_secret_material ? 1 : 0

  algorithm = "RSA"
  rsa_bits  = 2048
}

resource "tls_private_key" "api_jwt" {
  count = local.manage_secret_material ? 1 : 0

  algorithm = "RSA"
  rsa_bits  = 2048
}

resource "tls_private_key" "rtsp_publish_jwt" {
  count = local.manage_secret_material ? 1 : 0

  algorithm = "RSA"
  rsa_bits  = 2048
}

resource "tls_private_key" "service_client_ca" {
  count = local.manage_secret_material ? 1 : 0

  algorithm = "RSA"
  rsa_bits  = 2048
}

resource "tls_self_signed_cert" "service_client_ca" {
  count = local.manage_secret_material ? 1 : 0

  private_key_pem   = tls_private_key.service_client_ca[0].private_key_pem
  is_ca_certificate = true

  subject {
    common_name  = "${var.tenant_id} service-client CA"
    organization = "Veyviz"
  }

  validity_period_hours = 87600
  allowed_uses          = ["cert_signing", "crl_signing", "digital_signature"]
}

resource "tls_private_key" "live_video_device_ca" {
  count = local.manage_secret_material ? 1 : 0

  algorithm = "RSA"
  rsa_bits  = 2048
}

resource "tls_self_signed_cert" "live_video_device_ca" {
  count = local.manage_secret_material ? 1 : 0

  private_key_pem   = tls_private_key.live_video_device_ca[0].private_key_pem
  is_ca_certificate = true

  subject {
    common_name  = "${var.tenant_id} live-video device CA"
    organization = "Veyviz"
  }

  validity_period_hours = 87600
  allowed_uses          = ["cert_signing", "crl_signing", "digital_signature"]
}

resource "tls_private_key" "live_video_internal_http_ca" {
  count = local.manage_secret_material ? 1 : 0

  algorithm = "RSA"
  rsa_bits  = 2048
}

resource "tls_self_signed_cert" "live_video_internal_http_ca" {
  count = local.manage_secret_material ? 1 : 0

  private_key_pem   = tls_private_key.live_video_internal_http_ca[0].private_key_pem
  is_ca_certificate = true

  subject {
    common_name  = "${var.tenant_id} internal HTTP CA"
    organization = "Veyviz"
  }

  validity_period_hours = 87600
  allowed_uses          = ["cert_signing", "crl_signing", "digital_signature"]
}

resource "tls_private_key" "mqtt_client" {
  count = local.manage_secret_material ? 1 : 0

  algorithm = "RSA"
  rsa_bits  = 2048
}

resource "tls_cert_request" "mqtt_client" {
  count = local.manage_secret_material ? 1 : 0

  private_key_pem = tls_private_key.mqtt_client[0].private_key_pem
  dns_names       = ["mqtt-bridge", "cloud-processor", "signaling"]

  subject {
    common_name  = "veyviz-live-video-client"
    organization = "Veyviz"
  }
}

resource "tls_locally_signed_cert" "mqtt_client" {
  count = local.manage_secret_material ? 1 : 0

  cert_request_pem   = tls_cert_request.mqtt_client[0].cert_request_pem
  ca_private_key_pem = tls_private_key.live_video_device_ca[0].private_key_pem
  ca_cert_pem        = tls_self_signed_cert.live_video_device_ca[0].cert_pem

  validity_period_hours = 8760
  allowed_uses          = ["client_auth", "digital_signature", "key_encipherment"]
}

resource "tls_private_key" "mqtt_server" {
  count = local.manage_secret_material ? 1 : 0

  algorithm = "RSA"
  rsa_bits  = 2048
}

resource "tls_cert_request" "mqtt_server" {
  count = local.manage_secret_material ? 1 : 0

  private_key_pem = tls_private_key.mqtt_server[0].private_key_pem
  dns_names       = local.mqtt_server_dns_names
  ip_addresses    = local.mqtt_server_ip_addresses

  subject {
    common_name  = "vernemq"
    organization = "Veyviz"
  }
}

resource "tls_locally_signed_cert" "mqtt_server" {
  count = local.manage_secret_material ? 1 : 0

  cert_request_pem   = tls_cert_request.mqtt_server[0].cert_request_pem
  ca_private_key_pem = tls_private_key.live_video_device_ca[0].private_key_pem
  ca_cert_pem        = tls_self_signed_cert.live_video_device_ca[0].cert_pem

  validity_period_hours = 8760
  allowed_uses          = ["server_auth", "digital_signature", "key_encipherment"]
}

resource "tls_private_key" "mediamtx_webrtc" {
  count = local.manage_secret_material ? 1 : 0

  algorithm = "RSA"
  rsa_bits  = 2048
}

resource "tls_cert_request" "mediamtx_webrtc" {
  count = local.manage_secret_material ? 1 : 0

  private_key_pem = tls_private_key.mediamtx_webrtc[0].private_key_pem
  dns_names       = ["mediamtx", "mediamtx.${var.kubernetes_namespace}", "mediamtx.${var.kubernetes_namespace}.svc"]

  subject {
    common_name  = "mediamtx"
    organization = "Veyviz"
  }
}

resource "tls_locally_signed_cert" "mediamtx_webrtc" {
  count = local.manage_secret_material ? 1 : 0

  cert_request_pem   = tls_cert_request.mediamtx_webrtc[0].cert_request_pem
  ca_private_key_pem = tls_private_key.live_video_device_ca[0].private_key_pem
  ca_cert_pem        = tls_self_signed_cert.live_video_device_ca[0].cert_pem

  validity_period_hours = 8760
  allowed_uses          = ["server_auth", "digital_signature", "key_encipherment"]
}

resource "tls_private_key" "turn" {
  count = local.manage_secret_material ? 1 : 0

  algorithm = "RSA"
  rsa_bits  = 2048
}

resource "tls_cert_request" "turn" {
  count = local.manage_secret_material ? 1 : 0

  private_key_pem = tls_private_key.turn[0].private_key_pem
  dns_names       = ["turn.veyviz.com", "turn", "turn.${var.kubernetes_namespace}", "turn.${var.kubernetes_namespace}.svc"]

  subject {
    common_name  = "turn.veyviz.com"
    organization = "Veyviz"
  }
}

resource "tls_locally_signed_cert" "turn" {
  count = local.manage_secret_material ? 1 : 0

  cert_request_pem   = tls_cert_request.turn[0].cert_request_pem
  ca_private_key_pem = tls_private_key.live_video_device_ca[0].private_key_pem
  ca_cert_pem        = tls_self_signed_cert.live_video_device_ca[0].cert_pem

  validity_period_hours = 8760
  allowed_uses          = ["server_auth", "digital_signature", "key_encipherment"]
}

resource "google_redis_instance" "auth" {
  count = local.redis_enabled && local.split_redis ? 1 : 0

  name                    = "${var.name_prefix}-${var.tenant_id}-redis-auth"
  project                 = var.gcp_project_id
  region                  = var.region
  tier                    = var.redis_tier
  memory_size_gb          = var.redis_auth_memory_size_gb
  redis_version           = "REDIS_7_0"
  auth_enabled            = true
  authorized_network      = var.redis_authorized_network
  transit_encryption_mode = var.redis_transit_encryption_mode
  location_id             = var.redis_location_id
  alternative_location_id = var.redis_alternative_location_id

  labels = local.common_labels
}

resource "google_redis_instance" "main" {
  count = local.redis_enabled ? 1 : 0

  name                    = "${var.name_prefix}-${var.tenant_id}-redis-main"
  project                 = var.gcp_project_id
  region                  = var.region
  tier                    = var.redis_tier
  memory_size_gb          = var.redis_main_memory_size_gb
  redis_version           = "REDIS_7_0"
  auth_enabled            = true
  authorized_network      = var.redis_authorized_network
  transit_encryption_mode = var.redis_transit_encryption_mode
  location_id             = var.redis_location_id
  alternative_location_id = var.redis_alternative_location_id

  labels = local.common_labels
}

resource "google_sql_database_instance" "keycloak" {
  count = local.sql_enabled ? 1 : 0

  name                = "${var.name_prefix}-${var.tenant_id}-keycloak-pg"
  project             = var.gcp_project_id
  region              = var.region
  database_version    = "POSTGRES_16"
  deletion_protection = var.cloud_sql_deletion_protection

  settings {
    tier                        = var.cloud_sql_tier
    edition                     = var.cloud_sql_edition
    availability_type           = var.cloud_sql_availability_type
    deletion_protection_enabled = var.cloud_sql_deletion_protection
    disk_autoresize             = true
    disk_type                   = var.cloud_sql_disk_type

    backup_configuration {
      enabled                        = true
      point_in_time_recovery_enabled = true
      start_time                     = "19:00"
    }

    ip_configuration {
      ipv4_enabled    = false
      private_network = var.private_network
    }

    dynamic "location_preference" {
      for_each = var.cloud_sql_zone == null ? [] : [var.cloud_sql_zone]

      content {
        zone = location_preference.value
      }
    }
  }
}

resource "google_sql_database_instance" "forensics" {
  count = local.sql_enabled && local.split_cloud_sql ? 1 : 0

  name                = "${var.name_prefix}-${var.tenant_id}-forensics-pg"
  project             = var.gcp_project_id
  region              = var.region
  database_version    = "POSTGRES_16"
  deletion_protection = var.cloud_sql_deletion_protection

  settings {
    tier                        = var.cloud_sql_tier
    edition                     = var.cloud_sql_edition
    availability_type           = var.cloud_sql_availability_type
    deletion_protection_enabled = var.cloud_sql_deletion_protection
    disk_autoresize             = true
    disk_type                   = var.cloud_sql_disk_type

    backup_configuration {
      enabled                        = true
      point_in_time_recovery_enabled = true
      start_time                     = "20:00"
    }

    ip_configuration {
      ipv4_enabled    = false
      private_network = var.private_network
    }

    dynamic "location_preference" {
      for_each = var.cloud_sql_zone == null ? [] : [var.cloud_sql_zone]

      content {
        zone = location_preference.value
      }
    }
  }
}

resource "google_sql_database" "keycloak" {
  count = local.sql_enabled ? 1 : 0

  project  = var.gcp_project_id
  instance = google_sql_database_instance.keycloak[0].name
  name     = var.keycloak_database_name
}

resource "google_sql_database" "forensics" {
  count = local.sql_enabled ? 1 : 0

  project  = var.gcp_project_id
  instance = local.split_cloud_sql ? google_sql_database_instance.forensics[0].name : google_sql_database_instance.keycloak[0].name
  name     = var.forensics_database_name
}

resource "google_sql_database" "device_identity" {
  count = local.sql_enabled ? 1 : 0

  project  = var.gcp_project_id
  instance = google_sql_database_instance.keycloak[0].name
  name     = var.device_identity_database_name
}

resource "google_sql_database" "policy_audit" {
  count = local.sql_enabled ? 1 : 0

  project  = var.gcp_project_id
  instance = google_sql_database_instance.keycloak[0].name
  name     = var.policy_audit_database_name
}

resource "google_sql_user" "keycloak" {
  count = local.sql_enabled ? 1 : 0

  project  = var.gcp_project_id
  instance = google_sql_database_instance.keycloak[0].name
  name     = var.keycloak_database_user
  password = local.manage_secret_material ? random_password.keycloak_db[0].result : null
}

resource "google_sql_user" "forensics" {
  count = local.sql_enabled ? 1 : 0

  project  = var.gcp_project_id
  instance = local.split_cloud_sql ? google_sql_database_instance.forensics[0].name : google_sql_database_instance.keycloak[0].name
  name     = var.forensics_database_user
  password = local.manage_secret_material ? random_password.forensics_db[0].result : null
}

resource "google_sql_user" "device_identity" {
  count = local.sql_enabled && (local.manage_secret_material || var.create_sql_users_with_external_passwords) ? 1 : 0

  project             = var.gcp_project_id
  instance            = google_sql_database_instance.keycloak[0].name
  name                = var.device_identity_database_user
  password            = local.manage_secret_material ? random_password.device_identity_db[0].result : null
  password_wo         = local.manage_secret_material ? null : var.device_identity_database_password_wo
  password_wo_version = local.manage_secret_material || var.device_identity_database_password_wo == null ? null : var.device_identity_database_password_wo_version

  lifecycle {
    ignore_changes = [
      password,
      password_wo,
      password_wo_version,
    ]
  }
}

resource "google_sql_user" "policy_audit" {
  count = local.sql_enabled && (local.manage_secret_material || var.create_sql_users_with_external_passwords) ? 1 : 0

  project             = var.gcp_project_id
  instance            = google_sql_database_instance.keycloak[0].name
  name                = var.policy_audit_database_user
  password            = local.manage_secret_material ? random_password.policy_audit_db[0].result : null
  password_wo         = local.manage_secret_material ? null : var.policy_audit_database_password_wo
  password_wo_version = local.manage_secret_material || var.policy_audit_database_password_wo == null ? null : var.policy_audit_database_password_wo_version

  lifecycle {
    ignore_changes = [
      password,
      password_wo,
      password_wo_version,
    ]
  }
}

resource "google_secret_manager_secret_version" "keycloak_db_username" {
  count = local.sql_enabled && local.manage_secret_material && contains(var.secret_names, local.keycloak_db_username_secret) ? 1 : 0

  secret      = google_secret_manager_secret.tenant[local.keycloak_db_username_secret].id
  secret_data = var.keycloak_database_user
}

resource "google_secret_manager_secret_version" "keycloak_db_password" {
  count = local.sql_enabled && local.manage_secret_material && contains(var.secret_names, local.keycloak_db_password_secret) ? 1 : 0

  secret      = google_secret_manager_secret.tenant[local.keycloak_db_password_secret].id
  secret_data = random_password.keycloak_db[0].result
}

resource "google_secret_manager_secret_version" "forensics_db_password" {
  count = local.sql_enabled && local.manage_secret_material && contains(var.secret_names, local.forensics_db_password_secret) ? 1 : 0

  secret      = google_secret_manager_secret.tenant[local.forensics_db_password_secret].id
  secret_data = random_password.forensics_db[0].result
}

resource "google_secret_manager_secret_version" "device_identity_db_password" {
  count = local.sql_enabled && local.manage_secret_material && contains(var.secret_names, local.device_identity_db_password_secret) ? 1 : 0

  secret      = google_secret_manager_secret.tenant[local.device_identity_db_password_secret].id
  secret_data = random_password.device_identity_db[0].result
}

resource "google_secret_manager_secret_version" "device_identity_db_url" {
  count = local.sql_enabled && local.manage_secret_material && contains(var.secret_names, local.device_identity_db_url_secret) ? 1 : 0

  secret      = google_secret_manager_secret.tenant[local.device_identity_db_url_secret].id
  secret_data = local.device_identity_db_secret_values[local.device_identity_db_url_secret]
}

resource "google_secret_manager_secret_version" "policy_audit_db_password" {
  count = local.sql_enabled && local.manage_secret_material && contains(var.secret_names, local.policy_audit_db_password_secret) ? 1 : 0

  secret      = google_secret_manager_secret.tenant[local.policy_audit_db_password_secret].id
  secret_data = random_password.policy_audit_db[0].result
}

resource "google_secret_manager_secret_version" "policy_audit_db_url" {
  count = local.sql_enabled && local.manage_secret_material && contains(var.secret_names, local.policy_audit_db_url_secret) ? 1 : 0

  secret      = google_secret_manager_secret.tenant[local.policy_audit_db_url_secret].id
  secret_data = local.policy_audit_db_secret_values[local.policy_audit_db_url_secret]
}

resource "google_secret_manager_secret_version" "runtime" {
  for_each = local.manage_secret_material ? local.runtime_secret_version_names : toset([])

  secret          = google_secret_manager_secret.tenant[each.key].id
  secret_data     = local.runtime_secret_values[each.key]
  deletion_policy = "DISABLE"

  lifecycle {
    create_before_destroy = true
  }
}

resource "google_secret_manager_secret_version" "operator_runtime" {
  for_each = local.operator_runtime_secret_version_names

  secret                 = google_secret_manager_secret.tenant[each.key].id
  secret_data_wo         = var.runtime_secret_value_overrides[each.key]
  secret_data_wo_version = lookup(var.runtime_secret_value_override_versions, each.key, 1)
  deletion_policy        = "ABANDON"
}

check "operator_owned_runtime_secrets_are_not_randomly_generated" {
  assert {
    condition     = length(setintersection(local.operator_owned_runtime_secret_names, local.random_runtime_secret_names)) == 0
    error_message = "operator-owned runtime secrets must not appear in random_runtime_secret_names."
  }
}

check "keycloak_realm_bootstrap_credentials_are_isolated" {
  assert {
    condition = (
      (length(var.keycloak_realm_bootstrap_credentials) == 0 || var.manage_secret_material) &&
      length(local.keycloak_realm_bootstrap_secret_names) == 2 * length(var.keycloak_realm_bootstrap_credentials) &&
      alltrue([
        for secret_name in local.keycloak_realm_bootstrap_secret_names :
        contains(var.secret_names, secret_name) &&
        !contains([
          "${local.secret_prefix}-keycloak-bootstrap-admin-password",
          "${local.secret_prefix}-keycloak-bootstrap-viewer-password",
        ], secret_name)
      ])
    )
    error_message = "Per-realm Keycloak bootstrap credentials require manage_secret_material=true, two unique declared Secret Manager secrets, and no reuse of the global bootstrap passwords."
  }
}

check "mongodb_authority_requires_managed_secret_material" {
  assert {
    condition     = !var.mongodb_authority_enabled || var.manage_secret_material
    error_message = "mongodb_authority_enabled requires manage_secret_material=true so Terraform owns stable Mongo credentials and key material."
  }
}

check "mongodb_service_uri_promotion_requires_authority" {
  assert {
    condition     = !var.mongodb_authority_publish_service_uris || var.mongodb_authority_enabled
    error_message = "mongodb_authority_publish_service_uris requires mongodb_authority_enabled=true."
  }
}
