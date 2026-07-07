output "forwarding_rule" {
  description = "IdP admin HTTPS forwarding rule name."
  value       = google_compute_global_forwarding_rule.idp_admin.name
}

output "certificate_map" {
  description = "IdP admin Certificate Manager certificate map name."
  value       = google_certificate_manager_certificate_map.idp_admin.name
}

output "ip_address" {
  description = "IdP admin global static IPv4 address."
  value       = local.ip_address
}

output "url_map" {
  description = "IdP admin URL map name."
  value       = google_compute_url_map.idp_admin.name
}

output "backend_service" {
  description = "IAP-protected Keycloak backend service name."
  value       = google_compute_backend_service.keycloak_iap.name
}