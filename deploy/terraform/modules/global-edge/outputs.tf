output "browser_admin_forwarding_rule" {
  description = "Browser/admin HTTPS forwarding rule name."
  value       = try(google_compute_global_forwarding_rule.browser_admin[0].name, null)
}

output "browser_admin_certificate_map" {
  description = "Browser/admin Certificate Manager certificate map name."
  value       = try(google_certificate_manager_certificate_map.browser_admin[0].name, null)
}

output "browser_admin_ip_address" {
  description = "Browser/admin global static IPv4 address."
  value       = local.browser_admin_ip_address
}

output "browser_admin_url_map" {
  description = "Browser/admin URL map name."
  value       = try(google_compute_url_map.browser_admin[0].name, null)
}

output "backend_services" {
  description = "Global edge backend service names by edge/backend key."
  value = {
    for key, backend in google_compute_backend_service.edge :
    key => backend.name
  }
}

output "dns_name_servers" {
  description = "Authoritative name servers when this module creates the public Cloud DNS zone."
  value       = try(google_dns_managed_zone.edge[0].name_servers, [])
}

output "ingest_forwarding_rule" {
  description = "Strict-mTLS ingest HTTPS forwarding rule name."
  value       = try(google_compute_global_forwarding_rule.ingest[0].name, null)
}

output "ingest_certificate_map" {
  description = "Ingest Certificate Manager certificate map name."
  value       = try(google_certificate_manager_certificate_map.ingest[0].name, null)
}

output "ingest_ip_address" {
  description = "Ingest global static IPv4 address."
  value       = local.ingest_ip_address
}

output "ingest_server_tls_policy" {
  description = "Network Security ServerTLSPolicy used by the ingest HTTPS proxy."
  value       = try(google_network_security_server_tls_policy.ingest[0].name, null)
}

output "ingest_trust_config" {
  description = "Certificate Manager TrustConfig used by the ingest ServerTLSPolicy."
  value       = try(google_certificate_manager_trust_config.ingest[0].name, null)
}
