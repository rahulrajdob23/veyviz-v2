variable "backend_destination_ranges" {
  type        = list(string)
  description = "Pod and service CIDR ranges that Google external HTTPS load balancer health/proxy ranges may reach."
}

variable "backend_max_rate_per_endpoint" {
  type        = number
  description = "Maximum request rate per NEG endpoint for edge backend services."
  default     = 100
}

variable "backend_neg_names" {
  type        = map(string)
  description = "Standalone GKE NEG names keyed by service: web, keycloak, api-core, api-alerts, signaling, mqtt-bridge."
  default     = {}
}

variable "backend_neg_zones" {
  type        = list(string)
  description = "Zones where standalone GKE NEGs are expected to exist."
}

variable "backend_ports" {
  type        = list(number)
  description = "Backend ports allowed from Google load balancer health/proxy ranges."
  default     = [3000, 3001, 4000, 5000, 8080]
}

variable "backend_timeout_sec" {
  type        = number
  description = "Timeout for global HTTPS backend services."
  default     = 30
}

variable "enable_browser_admin_edge" {
  type        = bool
  description = "Create the browser/admin HTTPS edge resources. Disable when another ingress already owns app/admin hostnames."
  default     = true
}

variable "enable_ingest_edge" {
  type        = bool
  description = "Create the strict-mTLS machine ingest HTTPS edge resources."
  default     = true
}

variable "browser_admin_domains" {
  type        = list(string)
  description = "Hostnames served by the browser/admin edge certificate."
  default     = ["hub.veyviz.com", "idp-admin.veyviz.com"]
}

variable "browser_admin_certificate_generations" {
  type        = set(string)
  description = "Additional managed certificate generations attached during DNS cutover or certificate rotation. Add a generation, wait for it to become ACTIVE, then remove the superseded generation in a later apply."
  default     = []

  validation {
    condition = alltrue([
      for generation in var.browser_admin_certificate_generations :
      can(regex("^[a-z0-9][a-z0-9-]{0,15}$", generation))
    ])
    error_message = "Browser/admin certificate generations must be 1-16 lowercase alphanumeric or hyphen characters and start with an alphanumeric character."
  }
}

variable "browser_admin_attached_certificate_generations" {
  type        = set(string)
  description = "Managed certificate generations currently attached to the browser/admin certificate map. Null attaches every managed generation; an explicit set supports detach-before-delete retirement."
  default     = null
  nullable    = true

  validation {
    condition = var.browser_admin_attached_certificate_generations == null || alltrue([
      for generation in var.browser_admin_attached_certificate_generations :
      can(regex("^[a-z0-9][a-z0-9-]{0,15}$", generation))
    ])
    error_message = "Attached browser/admin certificate generations must be 1-16 lowercase alphanumeric or hyphen characters and start with an alphanumeric character."
  }
}

variable "retain_legacy_browser_admin_certificate" {
  type        = bool
  description = "Keep the original unsuffixed browser/admin certificate attached during a cutover. Disable only after a replacement generation is ACTIVE."
  default     = true
}

variable "attach_legacy_browser_admin_certificate" {
  type        = bool
  description = "Attach the retained unsuffixed browser/admin certificate to the certificate map. Null follows retain_legacy_browser_admin_certificate; false supports detach-before-delete retirement."
  default     = null
  nullable    = true
}

variable "browser_admin_ip_name_or_address" {
  type        = string
  description = "Existing global static IP name or literal IPv4 address for hub.veyviz.com and idp-admin.veyviz.com."
}

variable "cloud_armor_enabled" {
  type        = bool
  description = "Create and attach Cloud Armor security policies for browser/admin and ingest edges. Keep true for standard production; set false only when project quota blocks SECURITY_POLICIES."
  default     = true
}

variable "browser_admin_rate_limit_count" {
  type        = number
  description = "Cloud Armor browser/admin request count per rate limit interval per client IP."
  default     = 600
}

variable "browser_admin_rate_limit_interval_sec" {
  type        = number
  description = "Cloud Armor browser/admin rate limit interval in seconds."
  default     = 60
}

variable "create_dns_managed_zone" {
  type        = bool
  description = "Create the public Cloud DNS zone instead of using an existing managed zone."
  default     = false
}

variable "dns_managed_zone" {
  type        = string
  description = "Optional Cloud DNS managed zone name for A records. Leave null when authoritative DNS is outside GCP."
  default     = null
}

variable "dns_managed_zone_dns_name" {
  type        = string
  description = "Authoritative DNS suffix, with trailing dot, when create_dns_managed_zone is true."
  default     = null
}

variable "dns_ttl" {
  type        = number
  description = "TTL for optional Cloud DNS A records."
  default     = 300
}

variable "environment" {
  type        = string
  description = "Deployment environment name."
}

variable "gcp_project_id" {
  type        = string
  description = "Google Cloud project ID."
}

variable "gcp_project_number" {
  type        = string
  description = "Google Cloud project number, supplied by the caller so it is known at plan time. Null falls back to this module's own deferred data source."
  default     = null
}

variable "google_lb_source_ranges" {
  type        = list(string)
  description = "Google external HTTP(S) load balancer health/proxy source ranges."
  default     = ["35.191.0.0/16", "130.211.0.0/22"]
}

variable "hub_domains" {
  type        = list(string)
  description = "Hub hostnames that route to the browser URL map."
  default     = ["hub.veyviz.com"]
}

variable "idp_admin_allowed_cidrs" {
  type        = list(string)
  description = "CIDR allowlist for idp-admin.veyviz.com. Empty means idp-admin is denied at Cloud Armor."
  default     = []
}

variable "idp_admin_access_mode" {
  type        = string
  description = "How idp-admin.veyviz.com is exposed. deny keeps it blocked, iap protects it with Google IAP, cloud-armor uses Cloud Armor allowlist policy."
  default     = "deny"

  validation {
    condition     = contains(["deny", "iap", "cloud-armor"], var.idp_admin_access_mode)
    error_message = "idp_admin_access_mode must be one of: deny, iap, cloud-armor."
  }
}

variable "idp_admin_domains" {
  type        = list(string)
  description = "Restricted Keycloak admin hostnames."
  default     = ["idp-admin.veyviz.com"]
}

variable "idp_admin_iap_members" {
  type        = list(string)
  description = "IAM members allowed to access idp-admin through IAP, for example user:alice@example.com or group:gke-operators@example.com."
  default     = []
}

variable "idp_admin_iap_oauth2_client_id" {
  type        = string
  description = "Optional custom OAuth2 client ID for idp-admin IAP. Leave empty to use the Google-managed OAuth client; projects outside a Google Cloud organization must provide a custom client."
  default     = ""
}

variable "idp_admin_iap_oauth2_client_secret" {
  type        = string
  description = "Optional custom OAuth2 client secret for idp-admin IAP. Leave empty to use the Google-managed OAuth client; projects outside a Google Cloud organization must provide a custom client."
  default     = ""
  sensitive   = true
}

variable "ingest_domain" {
  type        = string
  description = "Strict-mTLS machine ingest hostname."
  default     = "hubingest.veyviz.com"
}

variable "ingest_ip_name_or_address" {
  type        = string
  description = "Existing global static IP name or literal IPv4 address for hubingest.veyviz.com."
}

variable "ingest_edge_proof" {
  type        = string
  description = "Secret proof header value injected by the ingest load balancer and checked by API Gateway before trusting forwarded client certificate headers."
  default     = ""
  sensitive   = true
}

variable "create_ingest_global_ip" {
  type        = bool
  description = "Create the global static IPv4 address for ingest instead of looking up an existing address."
  default     = false
}

variable "ingest_mtls_intermediate_pem_certificates" {
  type        = list(string)
  description = "Optional intermediate CA PEM certificates for the ingest TrustConfig."
  default     = []
  sensitive   = true
}

variable "ingest_mtls_trust_anchor_pem_certificates" {
  type        = list(string)
  description = "Root trust anchor PEM certificates for strict frontend mTLS on ingest. Populate before apply."
  default     = []
  sensitive   = true
}

variable "ingest_rate_limit_count" {
  type        = number
  description = "Cloud Armor ingest request count per rate limit interval per client IP."
  default     = 1200
}

variable "ingest_rate_limit_interval_sec" {
  type        = number
  description = "Cloud Armor ingest rate limit interval in seconds."
  default     = 60
}

variable "mqtt_bridge_health_check_path" {
  type        = string
  description = "HTTP health check path for mqtt-bridge."
  default     = "/healthz"
}

variable "name_prefix" {
  type        = string
  description = "Resource name prefix."
}

variable "network" {
  type        = string
  description = "VPC network self link or name used by GKE backend NEGs."
}

variable "signaling_health_check_path" {
  type        = string
  description = "HTTP health check path for signaling when signaling_health_check_protocol is HTTP."
  default     = "/healthz"
}

variable "signaling_health_check_protocol" {
  type        = string
  description = "Health check protocol for signaling. Use HTTP for /healthz or TCP when the HTTP endpoint is unavailable."
  default     = "HTTP"

  validation {
    condition     = contains(["HTTP", "TCP"], var.signaling_health_check_protocol)
    error_message = "signaling_health_check_protocol must be HTTP or TCP."
  }
}

variable "tenant_id" {
  type        = string
  description = "Tenant identifier."
}

variable "tenant_isolation_tier" {
  type        = string
  description = "Tenant isolation tier."
}

variable "browser_tenant_header_name" {
  type        = string
  description = "Tenant header injected by the browser/admin edge for first-request tenant resolution."
  default     = "x-veyviz-tenant"
}
