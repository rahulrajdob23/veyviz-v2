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
  description = "Cloud Build identity granted Cloud KMS signer/verifier on the release signing key."
  value       = var.release_signing_enabled ? local.cloud_build_signing_member : null
}
