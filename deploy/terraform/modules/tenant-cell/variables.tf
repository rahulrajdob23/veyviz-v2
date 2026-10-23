variable "bucket_mode" {
  type = string
}

variable "bucket_names" {
  type    = list(string)
  default = []
}

variable "bucket_object_expiration_rules" {
  description = "Approved object-prefix expiration measured from upload; object holds remain authoritative."
  type = map(list(object({
    prefix = string
    days   = number
  })))
  default = {}
  validation {
    condition = alltrue(flatten([
      for rules in values(var.bucket_object_expiration_rules) : [
        for rule in rules : startswith(rule.prefix, "tenants/") && endswith(rule.prefix, "/") && rule.days >= 1 && floor(rule.days) == rule.days
      ]
    ]))
    error_message = "Expiration requires a tenant object prefix and positive whole days."
  }
}

variable "cloud_sql_tier" {
  type    = string
  default = "db-custom-2-7680"
}

variable "cloud_sql_edition" {
  type    = string
  default = "ENTERPRISE"
}

variable "cloud_sql_availability_type" {
  type    = string
  default = "REGIONAL"

  validation {
    condition     = contains(["REGIONAL", "ZONAL"], var.cloud_sql_availability_type)
    error_message = "cloud_sql_availability_type must be REGIONAL or ZONAL."
  }
}

variable "cloud_sql_deletion_protection" {
  type    = bool
  default = true
}

variable "cloud_sql_disk_type" {
  type    = string
  default = "PD_SSD"
}

variable "cloud_sql_instance_topology" {
  type    = string
  default = "split"

  validation {
    condition     = contains(["split", "shared"], var.cloud_sql_instance_topology)
    error_message = "cloud_sql_instance_topology must be split or shared."
  }
}

variable "cloud_sql_zone" {
  type    = string
  default = null
}

variable "create_turn_static_ip" {
  type    = bool
  default = true
}

variable "forensics_database_name" {
  type    = string
  default = "forensics"
}

variable "forensics_database_user" {
  type    = string
  default = "forensics_app"
}

variable "device_identity_database_name" {
  type    = string
  default = "veyviz_device_identity"
}

variable "device_identity_database_user" {
  type    = string
  default = "veyviz_device_identity_app"
}

variable "policy_audit_database_name" {
  type    = string
  default = "veyviz_policy_audit"
}

variable "policy_audit_database_user" {
  type    = string
  default = "veyviz_policy_audit_app"
}

variable "keycloak_database_name" {
  type    = string
  default = "keycloak"
}

variable "keycloak_database_user" {
  type    = string
  default = "keycloak"
}

variable "environment" {
  type = string
}

variable "gcp_project_id" {
  type = string
}

variable "kubernetes_namespace" {
  type = string
}

variable "mqtt_server_additional_dns_names" {
  type        = list(string)
  description = "Additional DNS subjectAltName entries for the VerneMQ server certificate, such as private Tailscale ingress hostnames used by external connectors."
  default     = []

  validation {
    condition = alltrue([
      for name in var.mqtt_server_additional_dns_names :
      length(name) > 0 &&
      length(name) <= 253 &&
      trimspace(name) == name &&
      can(regex("^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$", name))
    ])
    error_message = "mqtt_server_additional_dns_names must contain non-empty DNS names up to 253 characters using only letters, numbers, dots, and hyphens."
  }
}

variable "mqtt_server_additional_ip_addresses" {
  type        = list(string)
  description = "Additional IP subjectAltName entries for the VerneMQ server certificate when connectors intentionally verify the broker by IP address."
  default     = []

  validation {
    condition = alltrue([
      for address in var.mqtt_server_additional_ip_addresses :
      trimspace(address) == address &&
      (can(cidrhost("${address}/32", 0)) || can(cidrhost("${address}/128", 0)))
    ])
    error_message = "mqtt_server_additional_ip_addresses must contain valid IPv4 or IPv6 addresses."
  }
}

variable "mongo_mode" {
  type = string
}

variable "name_prefix" {
  type = string
}

variable "postgres_mode" {
  type = string

  validation {
    condition     = contains(["tenant-dedicated", "shared", "external"], var.postgres_mode)
    error_message = "postgres_mode must be tenant-dedicated, shared, or external."
  }
}

variable "private_network" {
  type    = string
  default = null
}

variable "redis_authorized_network" {
  type    = string
  default = null
}

variable "redis_mode" {
  type = string

  # in-cluster creates no google_redis_instance at all and points every
  # *-redis-url secret at the redis-core StatefulSet
  # (deploy/helm/veyviz-hub/templates/redis-core.yaml). Switching between
  # in-cluster and tenant-dedicated is the rollback: it is one variable and the
  # secret values follow.
  validation {
    condition     = contains(["tenant-dedicated", "in-cluster", "shared", "external"], var.redis_mode)
    error_message = "redis_mode must be tenant-dedicated, in-cluster, shared, or external."
  }
}

variable "redis_instance_topology" {
  type    = string
  default = "split"

  validation {
    condition     = contains(["split", "shared"], var.redis_instance_topology)
    error_message = "redis_instance_topology must be split or shared."
  }
}

variable "redis_tier" {
  type    = string
  default = "STANDARD_HA"

  validation {
    condition     = contains(["BASIC", "STANDARD_HA"], var.redis_tier)
    error_message = "redis_tier must be BASIC or STANDARD_HA."
  }
}

variable "runtime_secret_value_overrides" {
  type        = map(string)
  description = "Sensitive operator-supplied Secret Manager runtime secret values keyed by full secret name. Use for provider credentials such as SMTP/Twilio without committing values to tfvars."
  default     = {}
  sensitive   = true
}

variable "runtime_secret_value_override_versions" {
  type        = map(number)
  description = "Operator-controlled write-only version numbers for runtime secret overrides. Increment only the secret being rotated."
  default     = {}

  validation {
    condition = alltrue([
      for version in values(var.runtime_secret_value_override_versions) :
      version >= 1 && floor(version) == version
    ])
    error_message = "Runtime secret override versions must be positive integers."
  }
}

variable "redis_auth_memory_size_gb" {
  type    = number
  default = 1
}

variable "redis_main_memory_size_gb" {
  type    = number
  default = 4
}

variable "redis_location_id" {
  type    = string
  default = null
}

variable "redis_alternative_location_id" {
  type    = string
  default = null
}

variable "redis_transit_encryption_mode" {
  type    = string
  default = "DISABLED"
}

variable "region" {
  type = string
}

variable "secret_names" {
  type = list(string)
}

variable "secret_prefix" {
  type        = string
  description = "Prefix used for Terraform-managed Secret Manager version names. Defaults to the legacy veyviz-<environment>-<tier> prefix."
  default     = null
}

variable "secret_access_bindings" {
  type    = map(list(string))
  default = {}
}

variable "keycloak_realm_bootstrap_credentials" {
  type = map(object({
    admin_password_secret_name  = string
    viewer_password_secret_name = string
  }))
  description = "Terraform-generated, per-realm Keycloak bootstrap credential Secret Manager names. Each realm must use distinct admin and viewer secrets declared in secret_names."
  default     = {}

  validation {
    condition = alltrue([
      for realm, credentials in var.keycloak_realm_bootstrap_credentials :
      can(regex("^[a-z0-9][a-z0-9-]{0,62}$", realm)) &&
      can(regex("^[a-zA-Z0-9_-]+$", credentials.admin_password_secret_name)) &&
      can(regex("^[a-zA-Z0-9_-]+$", credentials.viewer_password_secret_name)) &&
      credentials.admin_password_secret_name != credentials.viewer_password_secret_name
    ])
    error_message = "Each Keycloak bootstrap realm must use a valid realm id and two distinct Secret Manager secret names."
  }
}

variable "bucket_iam_bindings" {
  type        = map(map(list(string)))
  description = "Bucket IAM role bindings for workload Google service accounts, keyed by bucket name, then IAM role."
  default     = {}
}

variable "external_bucket_iam_bindings" {
  type        = map(map(list(string)))
  description = "IAM role bindings for approved existing buckets that are not created by this tenant module, keyed by bucket name, then IAM role."
  default     = {}
}

variable "manage_secret_material" {
  type        = bool
  description = "When true, Terraform creates Secret Manager versions, generated passwords, and generated private-key/certificate material. Existing production-candidate cells should set this false unless an explicit rotation is approved."
  default     = true
}

variable "mongodb_authority_enabled" {
  type        = bool
  description = "Generate Mongo root/keyfile, operational identities, and one readWrite URI per Mongo-owned service. Rollout enforcement is controlled separately by Helm."
  default     = false
}

variable "mongodb_authority_publish_service_uris" {
  type        = bool
  description = "Promote generated authenticated Mongo URIs into the live per-service Secret Manager versions. Keep false during bootstrap user reconciliation, then set true before Helm auth enforcement."
  default     = false
}

variable "create_sql_users_with_external_passwords" {
  type        = bool
  description = "When true, Terraform creates DB users from write-only externally supplied passwords instead of generated password resources."
  default     = false
}

variable "device_identity_database_password_wo" {
  type        = string
  description = "Write-only device-identity DB password supplied from an external secret source."
  default     = null
  sensitive   = true
}

variable "device_identity_database_password_wo_version" {
  type        = number
  description = "Monotonic version for the write-only device-identity DB password."
  default     = null
}

variable "policy_audit_database_password_wo" {
  type        = string
  description = "Write-only policy-audit DB password supplied from an external secret source."
  default     = null
  sensitive   = true
}

variable "policy_audit_database_password_wo_version" {
  type        = number
  description = "Monotonic version for the write-only policy-audit DB password."
  default     = null
}

variable "cloud_sql_client_service_accounts" {
  type    = list(string)
  default = []
}

variable "tenant_id" {
  type = string
}

variable "tenant_isolation_tier" {
  type = string
}

variable "turn_static_ip_name" {
  type    = string
  default = null
}

variable "workload_service_accounts" {
  type = list(string)
}

variable "workload_identity_namespaces" {
  type    = map(string)
  default = {}
}

variable "workload_identity_service_account_names" {
  type        = map(string)
  description = "Optional per-workload Kubernetes service account name overrides for Workload Identity members."
  default     = {}
}

variable "workload_private_media_signing_service_accounts" {
  type        = list(string)
  description = "Workload service account names allowed to sign private media URLs with their own Google service account identity."
  default     = []
}

variable "workload_project_iam_roles" {
  type        = map(list(string))
  description = "Project-level IAM roles granted to workload Google service accounts, keyed by workload service account name."
  default     = {}
}
