resource "google_compute_global_address" "browser_admin" {
  count = var.create_browser_admin_global_ip ? 1 : 0

  project      = var.gcp_project_id
  name         = var.address_browser_admin
  address_type = "EXTERNAL"
  ip_version   = "IPV4"
  description  = "Global static IPv4 address for the Veyviz browser/admin edge."

  depends_on = [module.foundation]
}

module "foundation" {
  count  = var.create_gke_foundation ? 1 : 0
  source = "../../modules/gke-foundation"

  artifact_registry_location               = var.artifact_registry_location
  artifact_registry_repository             = var.artifact_registry_repository
  cloud_build_release_service_account_id   = var.cloud_build_release_service_account_id
  cloud_build_release_source_bucket_name   = var.cloud_build_release_source_bucket_name
  cloud_build_release_evidence_bucket_name = var.cloud_build_release_evidence_bucket_name
  cluster_deletion_protection              = var.cluster_deletion_protection
  cluster_location                         = var.cluster_location
  enable_secret_manager_rotation           = var.enable_secret_manager_rotation
  cluster_name                             = var.cluster_name
  create_artifact_registry                 = var.create_artifact_registry
  create_cloud_nat                         = var.create_cloud_nat
  nat_endpoint_independent_mapping         = var.nat_endpoint_independent_mapping
  create_cluster                           = var.create_gke_cluster
  create_network                           = var.create_gke_network
  create_private_service_access            = var.create_private_service_access
  enable_private_nodes                     = var.enable_private_nodes
  enable_vertical_pod_autoscaling          = var.enable_vertical_pod_autoscaling
  environment                              = var.environment
  gcp_project_id                           = var.gcp_project_id
  release_signing_enabled                  = var.release_signing_enabled
  release_signing_key_ring_name            = var.release_signing_key_ring_name
  release_signing_key_name                 = var.release_signing_key_name
  release_signing_location                 = var.release_signing_location
  release_signing_key_algorithm            = var.release_signing_key_algorithm
  mongodb_snapshot_schedule_enabled        = var.mongodb_snapshot_schedule_enabled
  mongodb_snapshot_schedule_start_time     = var.mongodb_snapshot_schedule_start_time
  mongodb_snapshot_retention_days          = var.mongodb_snapshot_retention_days
  mongodb_snapshot_disk_names              = var.mongodb_snapshot_disk_names
  mongodb_snapshot_disk_zone               = var.mongodb_snapshot_disk_zone
  mongodb_backup_mode                      = var.mongodb_backup_mode
  mongodb_data_disk_enabled                = var.mongodb_data_disk_enabled
  mongodb_data_disk_name                   = var.mongodb_data_disk_name
  mongodb_data_disk_size_gb                = var.mongodb_data_disk_size_gb
  mongodb_data_disk_type                   = var.mongodb_data_disk_type
  mongodb_gke_backup_cron                  = var.mongodb_gke_backup_cron
  mongodb_gke_backup_retain_days           = var.mongodb_gke_backup_retain_days
  mongodb_gke_backup_delete_lock_days      = var.mongodb_gke_backup_delete_lock_days
  mongodb_gke_backup_namespaces            = var.mongodb_gke_backup_namespaces
  mongodb_backup_alert_enabled             = var.mongodb_backup_alert_enabled
  mongodb_backup_alert_grace_hours         = var.mongodb_backup_alert_grace_hours
  mongodb_backup_log_filter                = var.mongodb_backup_log_filter
  monitoring_notification_channel_ids      = var.monitoring_notification_channel_ids
  monitoring_notification_email            = var.monitoring_notification_email
  master_authorized_cidr_blocks            = var.master_authorized_cidr_blocks
  master_ipv4_cidr_block                   = var.master_ipv4_cidr_block
  network_name                             = var.network_name
  node_service_account_id                  = var.node_service_account_id
  node_pools                               = var.node_pools
  pods_secondary_range_name                = var.pods_secondary_range_name
  private_service_access_name              = var.private_service_access_name
  private_service_access_prefix_length     = var.private_service_access_prefix_length
  region                                   = var.region
  services_secondary_range_name            = var.services_secondary_range_name
  subnet_cidr                              = var.subnet_cidr
  subnet_name                              = var.subnet_name
  subnet_pods_cidr                         = var.subnet_pods_cidr
  subnet_services_cidr                     = var.subnet_services_cidr
  subnet_additional_secondary_ranges       = var.subnet_additional_secondary_ranges
}

locals {
  edge_resource_prefix      = startswith(var.tenant_id, "${var.name_prefix}-") ? var.tenant_id : "${var.name_prefix}-${var.tenant_id}"
  private_network_self_link = var.create_gke_foundation ? module.foundation[0].network_self_link : var.private_network
  legacy_ingest_mtls_trust_anchor_pem_certificates = [
    for trust_anchor_file in fileset("${path.module}/trust-anchors", "${var.tenant_id}-*.crt") :
    file("${path.module}/trust-anchors/${trust_anchor_file}")
  ]
  default_ingest_mtls_trust_anchor_pem_certificates = concat(
    compact([
      module.tenant_cell.service_client_ca_cert_pem,
      module.tenant_cell.live_video_device_ca_cert_pem,
    ]),
    local.legacy_ingest_mtls_trust_anchor_pem_certificates,
    var.edge_ingest_mtls_additional_trust_anchor_pem_certificates,
  )
}

# Read at the root, deliberately outside the global_edge module. A module-level
# depends_on defers every data source declared inside that module until apply,
# which makes the project number unknown at plan time and forces a spurious
# replacement of the ingest ServerTlsPolicy. Read here, it is always known.
data "google_project" "edge_host" {
  project_id = var.gcp_project_id
}

module "global_edge" {
  count      = var.create_global_edge ? 1 : 0
  depends_on = [google_compute_global_address.browser_admin]
  source     = "../../modules/global-edge"

  gcp_project_number = data.google_project.edge_host.number

  backend_destination_ranges                     = var.edge_backend_destination_ranges
  backend_max_rate_per_endpoint                  = var.edge_backend_max_rate_per_endpoint
  backend_neg_names                              = var.edge_backend_neg_names
  backend_neg_zones                              = var.edge_backend_neg_zones
  attach_legacy_browser_admin_certificate        = var.edge_attach_legacy_browser_admin_certificate
  browser_admin_attached_certificate_generations = var.edge_browser_admin_attached_certificate_generations
  browser_admin_certificate_generations          = var.edge_browser_admin_certificate_generations
  browser_admin_domains                          = var.edge_browser_admin_domains
  browser_admin_ip_name_or_address               = var.address_browser_admin
  browser_admin_rate_limit_count                 = var.edge_browser_admin_rate_limit_count
  browser_admin_rate_limit_interval_sec          = var.edge_browser_admin_rate_limit_interval_sec
  cloud_armor_enabled                            = var.edge_cloud_armor_enabled
  create_dns_managed_zone                        = var.edge_create_dns_managed_zone
  dns_managed_zone                               = var.edge_dns_managed_zone
  dns_managed_zone_dns_name                      = var.edge_dns_managed_zone_dns_name
  dns_ttl                                        = var.edge_dns_ttl
  enable_browser_admin_edge                      = var.edge_enable_browser_admin_edge
  enable_ingest_edge                             = var.edge_enable_ingest_edge
  environment                                    = var.environment
  gcp_project_id                                 = var.gcp_project_id
  hub_domains                                    = var.edge_hub_domains
  idp_admin_access_mode                          = var.edge_idp_admin_access_mode
  retain_legacy_browser_admin_certificate        = var.edge_retain_legacy_browser_admin_certificate
  idp_admin_allowed_cidrs                        = var.edge_idp_admin_allowed_cidrs
  idp_admin_domains                              = var.edge_idp_admin_domains
  idp_admin_iap_members                          = var.edge_idp_admin_iap_members
  idp_admin_iap_oauth2_client_id                 = var.edge_idp_admin_iap_oauth2_client_id
  idp_admin_iap_oauth2_client_secret             = var.edge_idp_admin_iap_oauth2_client_secret
  ingest_domain                                  = var.edge_ingest_domain
  ingest_edge_proof                              = module.tenant_cell.ingest_edge_proof
  ingest_ip_name_or_address                      = var.address_ingest
  create_ingest_global_ip                        = var.create_ingest_global_ip
  ingest_mtls_intermediate_pem_certificates      = var.edge_ingest_mtls_intermediate_pem_certificates
  ingest_mtls_trust_anchor_pem_certificates      = length(var.edge_ingest_mtls_trust_anchor_pem_certificates) > 0 ? var.edge_ingest_mtls_trust_anchor_pem_certificates : local.default_ingest_mtls_trust_anchor_pem_certificates
  ingest_rate_limit_count                        = var.edge_ingest_rate_limit_count
  ingest_rate_limit_interval_sec                 = var.edge_ingest_rate_limit_interval_sec
  mqtt_bridge_health_check_path                  = var.edge_mqtt_bridge_health_check_path
  name_prefix                                    = var.name_prefix
  network                                        = local.private_network_self_link
  signaling_health_check_path                    = var.edge_signaling_health_check_path
  signaling_health_check_protocol                = var.edge_signaling_health_check_protocol
  tenant_id                                      = var.tenant_id
  tenant_isolation_tier                          = var.tenant_isolation_tier
}


module "idp_admin_edge" {
  count  = var.create_idp_admin_edge ? 1 : 0
  source = "../../modules/idp-admin-iap-edge"

  backend_destination_ranges    = var.edge_backend_destination_ranges
  backend_max_rate_per_endpoint = var.edge_backend_max_rate_per_endpoint
  backend_neg_name              = lookup(var.edge_backend_neg_names, "keycloak", "veyviz-prod-keycloak")
  backend_neg_zones             = var.edge_backend_neg_zones
  create_global_ip              = var.create_idp_admin_global_ip
  domains                       = var.edge_idp_admin_domains
  environment                   = var.environment
  gcp_project_id                = var.gcp_project_id
  iap_members                   = var.edge_idp_admin_iap_members
  iap_oauth2_client_id          = var.edge_idp_admin_iap_oauth2_client_id
  iap_oauth2_client_secret      = var.edge_idp_admin_iap_oauth2_client_secret
  ip_name_or_address            = coalesce(var.address_idp_admin, var.address_browser_admin)
  name_prefix                   = var.name_prefix
  network                       = local.private_network_self_link
  tenant_id                     = var.tenant_id
  tenant_isolation_tier         = var.tenant_isolation_tier
}
module "tenant_cell" {
  source = "../../modules/tenant-cell"

  bucket_mode                                     = var.bucket_mode
  bucket_names                                    = var.bucket_names
  bucket_object_expiration_rules                  = var.bucket_object_expiration_rules
  cloud_sql_availability_type                     = var.cloud_sql_availability_type
  cloud_sql_deletion_protection                   = var.cloud_sql_deletion_protection
  cloud_sql_disk_type                             = var.cloud_sql_disk_type
  cloud_sql_edition                               = var.cloud_sql_edition
  cloud_sql_instance_topology                     = var.cloud_sql_instance_topology
  cloud_sql_tier                                  = var.cloud_sql_tier
  cloud_sql_zone                                  = var.cloud_sql_zone
  create_turn_static_ip                           = var.create_turn_static_ip
  environment                                     = var.environment
  forensics_database_name                         = var.forensics_database_name
  forensics_database_user                         = var.forensics_database_user
  gcp_project_id                                  = var.gcp_project_id
  keycloak_database_name                          = var.keycloak_database_name
  keycloak_database_user                          = var.keycloak_database_user
  kubernetes_namespace                            = var.kubernetes_namespace
  manage_secret_material                          = var.manage_secret_material
  mongodb_authority_enabled                       = var.mongodb_authority_enabled
  mongodb_authority_publish_service_uris          = var.mongodb_authority_publish_service_uris
  create_sql_users_with_external_passwords        = var.create_sql_users_with_external_passwords
  device_identity_database_password_wo            = var.device_identity_database_password_wo
  device_identity_database_password_wo_version    = var.device_identity_database_password_wo_version
  policy_audit_database_password_wo               = var.policy_audit_database_password_wo
  policy_audit_database_password_wo_version       = var.policy_audit_database_password_wo_version
  runtime_secret_value_overrides                  = var.runtime_secret_value_overrides
  runtime_secret_value_override_versions          = var.runtime_secret_value_override_versions
  mongo_mode                                      = var.mongo_mode
  mqtt_server_additional_dns_names                = var.mqtt_server_additional_dns_names
  mqtt_server_additional_ip_addresses             = var.mqtt_server_additional_ip_addresses
  name_prefix                                     = var.name_prefix
  postgres_mode                                   = var.postgres_mode
  private_network                                 = local.private_network_self_link
  redis_alternative_location_id                   = var.redis_alternative_location_id
  redis_authorized_network                        = var.redis_authorized_network != null ? var.redis_authorized_network : local.private_network_self_link
  redis_auth_memory_size_gb                       = var.redis_auth_memory_size_gb
  redis_instance_topology                         = var.redis_instance_topology
  redis_location_id                               = var.redis_location_id
  redis_main_memory_size_gb                       = var.redis_main_memory_size_gb
  redis_mode                                      = var.redis_mode
  redis_tier                                      = var.redis_tier
  redis_transit_encryption_mode                   = var.redis_transit_encryption_mode
  region                                          = var.region
  bucket_iam_bindings                             = var.bucket_iam_bindings
  external_bucket_iam_bindings                    = var.external_bucket_iam_bindings
  cloud_sql_client_service_accounts               = var.cloud_sql_client_service_accounts
  secret_access_bindings                          = var.secret_access_bindings
  secret_names                                    = var.secret_names
  secret_prefix                                   = var.secret_prefix
  keycloak_realm_bootstrap_credentials            = var.keycloak_realm_bootstrap_credentials
  tenant_id                                       = var.tenant_id
  tenant_isolation_tier                           = var.tenant_isolation_tier
  turn_static_ip_name                             = var.turn_static_ip_name
  workload_identity_namespaces                    = var.workload_identity_namespaces
  workload_identity_service_account_names         = var.workload_identity_service_account_names
  workload_private_media_signing_service_accounts = var.workload_private_media_signing_service_accounts
  workload_project_iam_roles                      = var.workload_project_iam_roles
  workload_service_accounts                       = var.workload_service_accounts

  depends_on = [module.foundation]
}
