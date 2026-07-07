output "foundation" {
  description = "Production GKE foundation resource outputs when enabled."
  value       = var.create_gke_foundation ? module.foundation[0] : null
}

output "release_signing_kms_key_ref" {
  description = "Cosign gcpkms:// key reference used by Cloud Build release signing."
  value       = var.create_gke_foundation ? module.foundation[0].release_signing_kms_key_ref : null
}

output "tenant_cell" {
  description = "Tenant cloud resource decisions and created resource names."
  value       = module.tenant_cell
  sensitive   = true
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
