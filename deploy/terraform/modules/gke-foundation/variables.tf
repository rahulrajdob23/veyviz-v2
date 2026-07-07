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

variable "cloud_build_signing_service_account_email" {
  type        = string
  description = "Cloud Build service account email allowed to use the release signing key. Defaults to the project-number Cloud Build service account."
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
    disk_size_gb       = number
    disk_type          = optional(string, "pd-standard")
    initial_node_count = number
    labels             = map(string)
    machine_type       = string
    max_node_count     = number
    min_node_count     = number
    max_surge          = optional(number, null)
    max_unavailable    = optional(number, null)
    node_locations     = optional(list(string), null)
    taints = list(object({
      effect = string
      key    = string
      value  = string
    }))
  }))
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
