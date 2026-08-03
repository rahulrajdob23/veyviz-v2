output "foundation" {
  description = "Production GKE foundation resource outputs when enabled."
  value       = var.create_gke_foundation ? module.foundation[0] : null
}

output "release_signing_kms_key_ref" {
  description = "Cosign gcpkms:// key reference used by Cloud Build release signing."
  value       = var.create_gke_foundation ? module.foundation[0].release_signing_kms_key_ref : null
}

output "cloud_build_release_service_account_email" {
  description = "Email of the Terraform-owned custom service account used for all release builds and signing jobs."
  value       = var.create_gke_foundation ? module.foundation[0].cloud_build_release_service_account_email : null
}

output "cloud_build_release_service_account_resource" {
  description = "Fully qualified custom service account resource explicitly selected for every release build."
  value       = var.create_gke_foundation ? module.foundation[0].cloud_build_release_service_account_resource : null
}

output "cloud_build_release_source_staging_dir" {
  description = "Terraform-owned GCS prefix used to stage source for release builds."
  value       = var.create_gke_foundation ? module.foundation[0].cloud_build_release_source_staging_dir : null
}
output "cloud_build_release_evidence_bucket" {
  description = "Terraform-owned versioned bucket that retains release SBOM, provenance, and vulnerability evidence."
  value       = var.create_gke_foundation ? module.foundation[0].cloud_build_release_evidence_bucket : null
}

output "managed_certificate_names" {
  description = "Certificate Manager certificate names polled after the external DNS handoff."
  value = var.create_global_edge ? {
    browser_admin = concat(
      var.edge_retain_legacy_browser_admin_certificate ? ["${local.edge_resource_prefix}-browser-admin"] : [],
      [for generation in sort(tolist(var.edge_browser_admin_certificate_generations)) : "${local.edge_resource_prefix}-browser-admin-${generation}"],
    )
    ingest = ["${local.edge_resource_prefix}-ingest"]
  } : null
}

output "tenant_cell" {
  description = "Tenant cloud resource decisions and created resource names."
  value       = module.tenant_cell
  sensitive   = true
}

output "mongodb_authority_secret_names" {
  description = "Terraform-managed Mongo authority Secret Manager references. Names only."
  value       = module.tenant_cell.mongodb_authority_secret_names
}

output "browser_admin_global_ip" {
  description = "Terraform-owned browser/admin global static IPv4 address when requested."
  value       = var.create_browser_admin_global_ip ? google_compute_global_address.browser_admin[0].address : null
}

output "browser_admin_global_ip_name" {
  description = "Terraform-owned browser/admin global static IPv4 address name when requested."
  value       = var.create_browser_admin_global_ip ? google_compute_global_address.browser_admin[0].name : null
}

output "global_edge" {
  description = "Production global HTTPS browser/admin and strict-mTLS ingest edge outputs when enabled."
  value       = var.create_global_edge ? module.global_edge[0] : null
}
output "idp_admin_edge" {
  description = "Separate Google IAP-protected idp-admin edge outputs when enabled."
  value       = var.create_idp_admin_edge ? module.idp_admin_edge[0] : null
}

output "helm_runtime_values" {
  description = "Non-sensitive cloud resource names and runtime endpoints used to generate a Helm values overlay."
  value = {
    project_id        = var.gcp_project_id
    namespace         = var.kubernetes_namespace
    registry          = "${var.artifact_registry_location}-docker.pkg.dev/${var.gcp_project_id}/${var.artifact_registry_repository}"
    secret_prefix     = coalesce(var.secret_prefix, "veyviz-${var.environment}-${var.tenant_isolation_tier}")
    bucket_names      = module.tenant_cell.bucket_names
    backend_neg_names = var.edge_backend_neg_names

    browser_ip = {
      name    = var.create_browser_admin_global_ip ? google_compute_global_address.browser_admin[0].name : var.address_browser_admin
      address = var.create_browser_admin_global_ip ? google_compute_global_address.browser_admin[0].address : null
    }

    redis = {
      auth = {
        host = module.tenant_cell.redis_auth_host
        port = module.tenant_cell.redis_auth_port
      }
      main = {
        host = module.tenant_cell.redis_main_host
        port = module.tenant_cell.redis_main_port
      }
    }

    cloud_sql = {
      keycloak = {
        connection_name = module.tenant_cell.keycloak_postgres_connection_name
        private_ip      = module.tenant_cell.keycloak_postgres_private_ip
      }
      forensics = {
        connection_name = module.tenant_cell.forensics_postgres_connection_name
        private_ip      = module.tenant_cell.forensics_postgres_private_ip
      }
    }

    turn = {
      name = module.tenant_cell.turn_static_ip_name
      ip   = module.tenant_cell.turn_static_ip_address
    }
  }
  sensitive = false
}

output "tailscale_operator_runtime" {
  description = "Non-sensitive Workload Identity and Secret Manager references for the Tailscale operator Helm release."
  value = {
    project_id                 = var.gcp_project_id
    service_account_email      = module.tenant_cell.workload_service_accounts["tailscale-operator"]
    oauth_client_id_secret     = "${coalesce(var.secret_prefix, "veyviz-${var.environment}-${var.tenant_isolation_tier}")}-tailscale-oauth-client-id"
    oauth_client_secret_secret = "${coalesce(var.secret_prefix, "veyviz-${var.environment}-${var.tenant_isolation_tier}")}-tailscale-oauth-client-secret"
    secret_provider_class_name = "tailscale-oauth"
    operator_hostname          = var.tailscale_operator_hostname
    operator_tags              = var.tailscale_operator_tags
    proxy_tag                  = var.tailscale_proxy_tag
  }
  sensitive = false
}

# Paste mongodb_adopt_disk_values straight into mongodb.adoptDisk in the
# environment's Helm values file. Nulls mean mongodb_data_disk_enabled is false
# and the StatefulSet keeps provisioning its own anonymous CSI disk.
output "mongodb_durability" {
  description = "MongoDB durability wiring: the Terraform-owned data disk, the active backup mechanism, and whether the backup-stopped alert can reach anyone."
  value = {
    backup_mode                = var.mongodb_backup_mode
    data_disk_name             = try(module.foundation[0].mongodb_data_disk_name, null)
    data_disk_zone             = try(module.foundation[0].mongodb_data_disk_zone, null)
    snapshot_policy_name       = try(module.foundation[0].mongodb_snapshot_policy_name, null)
    snapshot_covered_disks     = try(module.foundation[0].mongodb_snapshot_attached_disks, [])
    gke_backup_plan_name       = try(module.foundation[0].mongodb_backup_plan_name, null)
    backup_alert_policy_name   = try(module.foundation[0].mongodb_backup_alert_policy_name, null)
    backup_alert_email         = var.monitoring_notification_email
    backup_alert_notifies_none = var.monitoring_notification_email == null && length(var.monitoring_notification_channel_ids) == 0

    mongodb_adopt_disk_values = {
      enabled   = var.mongodb_data_disk_enabled
      diskName  = try(module.foundation[0].mongodb_data_disk_name, null)
      zone      = try(module.foundation[0].mongodb_data_disk_zone, null)
      projectId = var.gcp_project_id
    }
  }
  sensitive = false
}
