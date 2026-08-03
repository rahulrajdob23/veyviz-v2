output "artifact_registry_repository" {
  value = var.create_artifact_registry ? google_artifact_registry_repository.images[0].name : null
}

output "cluster_name" {
  value = var.create_cluster ? google_container_cluster.this[0].name : null
}

output "network_name" {
  value = local.network_name
}

output "network_self_link" {
  value = local.network_self_link
}

output "node_service_account" {
  value = var.create_cluster ? google_service_account.node[0].email : null
}

output "private_service_access_range" {
  value = var.create_private_service_access ? google_compute_global_address.private_service_access[0].name : null
}

output "subnet_self_link" {
  value = var.create_network ? google_compute_subnetwork.gke[0].self_link : var.subnet_name
}

output "release_signing_kms_key_ref" {
  description = "Cosign gcpkms:// key reference used by Cloud Build release signing."
  value = var.release_signing_enabled ? format(
    "gcpkms://projects/%s/locations/%s/keyRings/%s/cryptoKeys/%s",
    var.gcp_project_id,
    local.release_signing_location,
    google_kms_key_ring.release_signing[0].name,
    google_kms_crypto_key.release_signing[0].name,
  ) : null
}

output "release_signing_cloud_build_member" {
  description = "Terraform-owned release build identity granted Cloud KMS signer/verifier on the release signing key."
  value       = var.release_signing_enabled ? local.cloud_build_release_member : null
}

output "cloud_build_release_service_account_email" {
  description = "Email of the Terraform-owned custom service account used for every release build and signing submission."
  value       = google_service_account.release_build.email
}

output "cloud_build_release_service_account_resource" {
  description = "Fully qualified custom service account resource used by Cloud Build submissions and build configs."
  value       = google_service_account.release_build.name
}

output "cloud_build_release_source_staging_dir" {
  description = "Terraform-owned GCS prefix used to stage source for release builds."
  value       = "gs://${google_storage_bucket.release_build_source.name}/source"
}
output "mongodb_snapshot_policy_name" {
  description = "Snapshot-schedule resource policy. Attached automatically to the Terraform-owned data disk; for a retrofitted CSI disk use gcloud compute disks add-resource-policies <pvc-disk> --zone <zone> --resource-policies <this>."
  value       = local.mongodb_snapshot_enabled ? google_compute_resource_policy.mongodb_snapshot[0].name : null
}

output "mongodb_snapshot_attached_disks" {
  description = "Disks the MongoDB snapshot schedule actually covers. Empty means the schedule exists but protects nothing."
  value = sort(distinct(concat(
    keys(google_compute_disk_resource_policy_attachment.mongodb_snapshot),
    local.mongodb_snapshot_enabled && var.mongodb_data_disk_enabled ? [local.mongodb_data_disk_name] : [],
  )))
}

# Paste these three into mongodb.adoptDisk in the environment's Helm values.
output "mongodb_data_disk_name" {
  description = "Name of the Terraform-owned MongoDB data disk. Null when mongodb_data_disk_enabled is false."
  value       = var.mongodb_data_disk_enabled ? google_compute_disk.mongodb_data[0].name : null
}

output "mongodb_data_disk_zone" {
  description = "Zone of the Terraform-owned MongoDB data disk."
  value       = var.mongodb_data_disk_enabled ? google_compute_disk.mongodb_data[0].zone : null
}

output "mongodb_backup_plan_name" {
  description = "Backup for GKE plan protecting MongoDB. Null unless mongodb_backup_mode = gke-backup."
  value       = local.mongodb_gke_backup_mode ? google_gke_backup_backup_plan.mongodb[0].name : null
}

output "mongodb_backup_alert_policy_name" {
  description = "Alert policy that fires when MongoDB backups stop. Null when disabled."
  value       = length(google_monitoring_alert_policy.mongodb_backup_stalled) > 0 ? google_monitoring_alert_policy.mongodb_backup_stalled[0].name : null
}

output "monitoring_notification_channel_names" {
  description = "Every channel the infrastructure alerts notify. An empty list on a created alert policy means it wakes nobody."
  value       = local.monitoring_notification_channels
}

output "cloud_build_release_evidence_bucket" {
  description = "Terraform-owned versioned bucket that retains release SBOM, provenance, and vulnerability evidence."
  value       = google_storage_bucket.release_evidence.name
}
