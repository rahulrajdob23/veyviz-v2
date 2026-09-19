variable "backend_destination_ranges" {
  type        = list(string)
  description = "Pod and service CIDR ranges that Google external HTTPS load balancer health/proxy ranges may reach."
}

variable "backend_max_rate_per_endpoint" {
  type        = number
  description = "Maximum request rate per Keycloak NEG endpoint."
  default     = 100
}

variable "backend_neg_name" {
  type        = string
  description = "Standalone GKE NEG name for the Keycloak service."
}

variable "backend_neg_zones" {
  type        = list(string)
  description = "Zones where the Keycloak standalone GKE NEG exists."
}

variable "create_global_ip" {
  type        = bool
  description = "Create the global static IPv4 address for idp-admin."
  default     = true
}

variable "domains" {
  type        = list(string)
  description = "Restricted Keycloak admin hostnames protected by IAP."
}

variable "environment" {
  type        = string
  description = "Deployment environment name."
}

variable "gcp_project_id" {
  type        = string
  description = "Google Cloud project ID."
}

variable "google_lb_source_ranges" {
  type        = list(string)
  description = "Google external HTTP(S) load balancer health/proxy source ranges."
  default     = ["35.191.0.0/16", "130.211.0.0/22"]
}

variable "iap_members" {
  type        = list(string)
  description = "IAM members allowed through IAP."
}

variable "iap_oauth2_client_id" {
  type        = string
  description = "Optional custom OAuth2 client ID for IAP. Empty uses Google-managed OAuth sentinel."
  default     = ""
}

variable "iap_oauth2_client_secret" {
  type        = string
  description = "Optional custom OAuth2 client secret for IAP. Empty uses Google-managed OAuth sentinel."
  default     = ""
  sensitive   = true
}

variable "ip_name_or_address" {
  type        = string
  description = "Global static IP name to create/look up, or a literal IPv4 address."
}

variable "keycloak_health_check_path" {
  type        = string
  description = "Keycloak public readiness path used by the global load balancer health check."
  default     = "/keycloak/realms/master"
}

variable "name_prefix" {
  type        = string
  description = "Resource name prefix."
}

variable "network" {
  type        = string
  description = "VPC network self link or name used by GKE backend NEGs."
}

variable "tenant_id" {
  type        = string
  description = "Tenant identifier."
}

variable "tenant_isolation_tier" {
  type        = string
  description = "Tenant isolation tier."
}
