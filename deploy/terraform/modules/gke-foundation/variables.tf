variable "artifact_registry_location" {
  type = string
}

variable "artifact_registry_repository" {
  type = string
}

variable "cluster_name" {
  type = string
}

variable "cluster_deletion_protection" {
  type    = bool
  default = true
}

variable "cluster_location" {
  type        = string
  description = "Zone to build a zonal cluster in, e.g. asia-south1-a. Null keeps the regional cluster at var.region."
  default     = null
}

variable "enable_private_nodes" {
  type        = bool
  description = "Private node IPs behind Cloud NAT. False emits no private_cluster_config at all, so nodes get public IPs and no NAT egress path is required."
  default     = true
}

variable "create_cloud_nat" {
  type        = bool
  description = "Create the Cloud Router and NAT gateway. Only takes effect when create_network is true. Set false alongside enable_private_nodes = false; public nodes egress directly and the NAT gateway is otherwise billed for nothing."
  default     = true
}

variable "create_artifact_registry" {
  type    = bool
  default = true
}

variable "create_cluster" {
  type    = bool
  default = true
}

variable "create_network" {
  type    = bool
  default = true
}

variable "create_private_service_access" {
  type    = bool
  default = true
}

variable "enable_vertical_pod_autoscaling" {
  type        = bool
  description = "Enable the GKE Vertical Pod Autoscaling add-on so Helm can manage VerticalPodAutoscaler resources."
  default     = false
}

variable "release_signing_enabled" {
  type        = bool
  description = "Create the Cloud KMS asymmetric signing key and IAM used by Cloud Build cosign release signing."
  default     = false
}

variable "release_signing_key_ring_name" {
  type        = string
  description = "Cloud KMS key ring name for release image signing."
  default     = "veyviz-release-signing"
}

variable "release_signing_key_name" {
  type        = string
  description = "Cloud KMS asymmetric signing key name for cosign release image signing."
  default     = "cosign-release-signing"
}

variable "release_signing_location" {
  type        = string
  description = "Cloud KMS location for release signing. Defaults to the deployment region."
  default     = null
}

variable "release_signing_key_algorithm" {
  type        = string
  description = "Cloud KMS asymmetric signing algorithm for cosign."
  default     = "EC_SIGN_P256_SHA256"

  validation {
    condition = contains([
      "EC_SIGN_P256_SHA256",
      "EC_SIGN_P384_SHA384",
      "RSA_SIGN_PKCS1_2048_SHA256",
      "RSA_SIGN_PKCS1_3072_SHA256",
      "RSA_SIGN_PKCS1_4096_SHA256",
      "RSA_SIGN_PSS_2048_SHA256",
      "RSA_SIGN_PSS_3072_SHA256",
      "RSA_SIGN_PSS_4096_SHA256",
    ], var.release_signing_key_algorithm)
    error_message = "release_signing_key_algorithm must be a Cloud KMS asymmetric signing algorithm supported by cosign."
  }
}

variable "cloud_build_release_service_account_id" {
  type        = string
  description = "Account ID for the Terraform-owned custom service account used by all release build and signing jobs."
  default     = null
}

variable "cloud_build_release_source_bucket_name" {
  type        = string
  description = "Globally unique bucket name for release source archives consumed by the custom Cloud Build service account."
  default     = null
}
variable "cloud_build_release_evidence_bucket_name" {
  type        = string
  description = "Globally unique versioned bucket name for retained release SBOM, provenance, and vulnerability evidence."
  default     = null
}

variable "environment" {
  type = string
}

variable "gcp_project_id" {
  type = string
}

variable "master_authorized_cidr_blocks" {
  type = list(object({
    cidr_block   = string
    display_name = string
  }))
  default = []
}

variable "master_ipv4_cidr_block" {
  type    = string
  default = "172.16.0.0/28"
}

variable "network_name" {
  type = string
}

variable "node_pools" {
  type = map(object({
    disk_size_gb         = number
    disk_type            = optional(string, "pd-standard")
    initial_node_count   = number
    labels               = map(string)
    location_policy      = optional(string, null)
    machine_type         = string
    max_node_count       = optional(number, null)
    min_node_count       = optional(number, null)
    max_surge            = optional(number, null)
    max_unavailable      = optional(number, null)
    node_locations       = optional(list(string), null)
    total_max_node_count = optional(number, null)
    total_min_node_count = optional(number, null)
    taints = list(object({
      effect = string
      key    = string
      value  = string
    }))
  }))

  validation {
    condition = alltrue([
      for pool in values(var.node_pools) :
      (
        pool.total_min_node_count != null &&
        pool.total_max_node_count != null &&
        pool.min_node_count == null &&
        pool.max_node_count == null
        ) || (
        pool.total_min_node_count == null &&
        pool.total_max_node_count == null &&
        pool.min_node_count != null &&
        pool.max_node_count != null
      )
    ])
    error_message = "Each node pool must use either total_min/total_max_node_count or per-location min/max_node_count, never both."
  }
}

variable "node_service_account_id" {
  type        = string
  description = "Optional existing GKE node service account ID. Defaults to a cluster-name-derived account for new environments."
  default     = null
}

variable "pods_secondary_range_name" {
  type    = string
  default = "pods"
}

variable "private_service_access_prefix_length" {
  type    = number
  default = 16
}

variable "private_service_access_name" {
  type        = string
  description = "Optional existing private service access address name for adoption."
  default     = null
}

variable "region" {
  type = string
}

variable "services_secondary_range_name" {
  type    = string
  default = "services"
}

variable "subnet_cidr" {
  type = string
}

variable "subnet_name" {
  type = string
}

variable "subnet_pods_cidr" {
  type = string
}

variable "subnet_services_cidr" {
  type = string
}

variable "subnet_additional_secondary_ranges" {
  type = list(object({
    range_name              = string
    ip_cidr_range           = string
    reserved_internal_range = optional(string)
  }))
  description = "Additional pre-existing subnet secondary ranges to preserve when adopting an existing GKE subnet."
  default     = []
}
