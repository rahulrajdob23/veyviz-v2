output "isolation_tier" {
  value = var.tenant_isolation_tier
}

output "resource_mode" {
  value = local.tenant_dedicated ? "tenant-dedicated" : "shared"
}

output "workload_service_accounts" {
  value = {
    for name, account in google_service_account.workload :
    name => account.email
  }
}

output "secret_names" {
  value = keys(google_secret_manager_secret.tenant)
}

output "secret_access_bindings" {
  value = keys(google_secret_manager_secret_iam_member.secret_accessor)
}

output "workload_identity_bindings" {
  value = keys(google_service_account_iam_member.workload_identity)
}

output "workload_private_media_signers" {
  value = keys(google_service_account_iam_member.workload_private_media_signer)
}

output "bucket_names" {
  value = keys(google_storage_bucket.tenant)
}

output "bucket_iam_bindings" {
  value = keys(google_storage_bucket_iam_member.workload_bucket_access)
}

output "redis_auth_name" {
  value = local.redis_enabled ? (local.split_redis ? google_redis_instance.auth[0].name : google_redis_instance.main[0].name) : null
}

output "redis_auth_host" {
  value = local.redis_enabled ? local.redis_auth_host : null
}

output "redis_auth_port" {
  value = local.redis_enabled ? local.redis_auth_port : null
}

output "redis_main_name" {
  value = local.redis_enabled ? google_redis_instance.main[0].name : null
}

output "redis_main_host" {
  value = local.redis_in_cluster ? local.redis_in_cluster_host : (local.redis_enabled ? google_redis_instance.main[0].host : null)
}

output "redis_main_port" {
  value = local.redis_in_cluster ? local.redis_in_cluster_port : (local.redis_enabled ? google_redis_instance.main[0].port : null)
}

output "keycloak_postgres_name" {
  value = local.sql_enabled ? google_sql_database_instance.keycloak[0].name : null
}

output "forensics_postgres_name" {
  value = local.sql_enabled ? (local.split_cloud_sql ? google_sql_database_instance.forensics[0].name : google_sql_database_instance.keycloak[0].name) : null
}

output "keycloak_postgres_connection_name" {
  value = local.sql_enabled ? google_sql_database_instance.keycloak[0].connection_name : null
}

output "keycloak_postgres_private_ip" {
  value = local.sql_enabled ? google_sql_database_instance.keycloak[0].private_ip_address : null
}

output "forensics_postgres_connection_name" {
  value = local.sql_enabled ? (local.split_cloud_sql ? google_sql_database_instance.forensics[0].connection_name : google_sql_database_instance.keycloak[0].connection_name) : null
}

output "forensics_postgres_private_ip" {
  value = local.sql_enabled ? (local.split_cloud_sql ? google_sql_database_instance.forensics[0].private_ip_address : google_sql_database_instance.keycloak[0].private_ip_address) : null
}

output "keycloak_database_name" {
  value = local.sql_enabled ? google_sql_database.keycloak[0].name : null
}

output "forensics_database_name" {
  value = local.sql_enabled ? google_sql_database.forensics[0].name : null
}

output "turn_static_ip_name" {
  value = var.create_turn_static_ip ? google_compute_address.turn[0].name : null
}

output "turn_static_ip_address" {
  value = var.create_turn_static_ip ? google_compute_address.turn[0].address : null
}

output "service_client_ca_cert_pem" {
  description = "Public service-client CA certificate used by topology-service and the machine ingest mTLS edge."
  value       = local.manage_secret_material ? tls_self_signed_cert.service_client_ca[0].cert_pem : null
}

output "live_video_device_ca_cert_pem" {
  description = "Public device connector CA certificate used by topology-service and the machine ingest mTLS edge."
  value       = local.manage_secret_material ? tls_self_signed_cert.live_video_device_ca[0].cert_pem : null
}

output "ingest_edge_proof" {
  description = "Shared proof value injected only by the Terraform-owned ingest edge before API Gateway trusts forwarded mTLS identity headers."
  value       = local.manage_secret_material ? random_password.runtime_secret[local.ingest_edge_proof_secret].result : try(random_password.ingest_edge_proof[0].result, null)
  sensitive   = true
}

output "mongodb_authority_secret_names" {
  description = "Secret Manager references used by Helm for Mongo auth. Names only; no secret payloads."
  value = var.mongodb_authority_enabled ? {
    admin_uri                       = local.mongo_admin_uri_secret
    keyfile                         = local.mongo_keyfile_secret
    backup_uri                      = local.mongo_backup_uri_secret
    operations_ledger_migration_uri = local.mongo_ledger_migrate_secret
    service_uris = {
      for name in keys(local.mongo_service_authorities) :
      name => "${local.secret_prefix}-${name}-mongo-uri"
    }
    bootstrap_service_uris = {
      for name in keys(local.mongo_service_authorities) :
      name => "${local.secret_prefix}-mongodb-bootstrap-${name}-uri"
    }
  } : null
}
