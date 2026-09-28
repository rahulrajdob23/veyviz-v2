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

variable "enable_secret_manager_rotation" {
  type        = bool
  description = "Enable automatic rotation of mounted Secret Manager values for this cluster."
  default     = false
}

variable "cluster_location" {
  type        = string
  description = "Zone to build a zonal cluster in, e.g. asia-south1-a. Null keeps the regional cluster at var.region."
  default     = null
}

variable "enable_private_nodes" {
  type        = bool
  description = "Private node IPs behind Cloud NAT. A zonal private cluster with Cloud NAT selects the fixed-four-IP cost-cell resources; false emits no private_cluster_config."
  default     = true
}

variable "create_cloud_nat" {
  type        = bool
  description = "Create the Cloud Router and NAT gateway. Zonal private clusters use one reserved MANUAL_ONLY address; existing regional clusters retain AUTO_ONLY."
  default     = true
}

variable "nat_endpoint_independent_mapping" {
  type        = bool
  description = <<-EOT
    Cloud NAT endpoint-independent mapping. Without it Cloud NAT hands out a
    different external port per destination (symmetric NAT), so a pod's
    server-reflexive WebRTC candidate is useless to any peer and every session
    falls back to a TURN relay. With it, one internal endpoint keeps one external
    IP:port for every destination, which is the precondition for a direct path.

    The google provider declares enable_endpoint_independent_mapping as
    Optional + Computed (verified in the 6.50.0 provider schema), so there is NO
    provider-side default. null therefore omits the argument entirely and keeps
    whatever the live NAT already has, which is what every existing environment
    gets on the next apply. Mutually exclusive with Dynamic Port Allocation per
    the same provider schema; this module never sets that.
  EOT
  default     = null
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
    spot                 = optional(bool, false)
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

# MongoDB durability.
#
# MongoDB is a single-replica StatefulSet on one persistent disk holding every
# alert, camera, site, topology setting, recording, report, user and legal
# record. Pod restart re-attaches the same disk; disk or zone loss is total loss.
#
# Two mutually exclusive modes:
#
#   snapshot   (default, Option A) - Terraform creates the data disk by name
#                (mongodb_data_disk_enabled) and attaches a daily
#                google_compute_resource_policy snapshot schedule to it at create
#                time. The Helm chart adopts that disk through a static
#                PersistentVolume (mongodb.adoptDisk).
#   gke-backup (Option B)          - Backup for GKE backup plan instead. Requires
#                gkebackup.googleapis.com, which this module then enables.
#
# The CSI driver names a dynamically provisioned disk pvc-<uuid> at bind time and
# has no StorageClass parameter for resource policies, which is why a
# Terraform-owned named disk is the default rather than a StorageClass tweak.
# mongodb_snapshot_disk_names remains for the retrofit case only: an environment
# that already has a live CSI disk with data on it (veyviz-product) attaches the
# schedule to that disk by name and leaves mongodb_data_disk_enabled false.
variable "mongodb_backup_mode" {
  type        = string
  description = "Which MongoDB block-level backup mechanism to create: snapshot (Compute Engine scheduled disk snapshots) or gke-backup (Backup for GKE). Mutually exclusive."
  default     = "snapshot"

  validation {
    condition     = contains(["snapshot", "gke-backup"], var.mongodb_backup_mode)
    error_message = "mongodb_backup_mode must be snapshot or gke-backup."
  }
}

variable "mongodb_snapshot_schedule_enabled" {
  type        = bool
  description = "Create the daily snapshot-schedule resource policy for the MongoDB persistent disk."
  default     = false
}

variable "mongodb_snapshot_schedule_start_time" {
  type        = string
  description = "UTC start time for the daily MongoDB disk snapshot. Compute Engine only accepts 00:00, 04:00, 08:00, 12:00, 16:00 or 20:00 for a daily cycle. Defaults to 00:00 so it never overlaps the 20:17 UTC logical backup."
  default     = "00:00"

  validation {
    condition     = contains(["00:00", "04:00", "08:00", "12:00", "16:00", "20:00"], var.mongodb_snapshot_schedule_start_time)
    error_message = "mongodb_snapshot_schedule_start_time must be one of 00:00, 04:00, 08:00, 12:00, 16:00, 20:00."
  }
}

variable "mongodb_snapshot_retention_days" {
  type        = number
  description = "How many days scheduled MongoDB disk snapshots are kept."
  default     = 14
}

variable "mongodb_snapshot_disk_names" {
  type        = list(string)
  description = "Retrofit only: names of pre-existing CSI-created persistent disks (pvc-<uuid>) to attach the snapshot schedule to. Leave empty when mongodb_data_disk_enabled is true - the named disk is attached automatically."
  default     = []
}

variable "mongodb_snapshot_disk_zone" {
  type        = string
  description = "Zone the MongoDB persistent disk lives in. Defaults to cluster_location, which is correct for a zonal cluster. Required explicitly on a regional cluster, because a persistent disk is zonal."
  default     = null
}

variable "mongodb_data_disk_enabled" {
  type        = bool
  description = "Create the MongoDB data disk in Terraform with a deterministic name so the snapshot schedule can be attached at create time. Must be paired with mongodb.adoptDisk.enabled in the Helm values. NEVER enable for an environment that already has a live MongoDB disk with data - that is a snapshot-and-restore migration, not a flag."
  default     = false
}

variable "mongodb_data_disk_name" {
  type        = string
  description = "Override the MongoDB data disk name. Null derives <cluster_name>-mongodb-data."
  default     = null
}

variable "mongodb_data_disk_size_gb" {
  type        = number
  description = "Size of the Terraform-owned MongoDB data disk. Must be at least mongodb.storageSize in the Helm values."
  default     = 50
}

variable "mongodb_data_disk_type" {
  type        = string
  description = "Persistent disk type for the MongoDB data disk. pd-balanced is what the standard-rwo StorageClass provisions today."
  default     = "pd-balanced"
}

variable "mongodb_gke_backup_cron" {
  type        = string
  description = "Cron schedule for the Backup for GKE plan when mongodb_backup_mode = gke-backup."
  default     = "0 1 * * *"
}

variable "mongodb_gke_backup_retain_days" {
  type        = number
  description = "How many days Backup for GKE keeps each MongoDB backup."
  default     = 14
}

variable "mongodb_gke_backup_delete_lock_days" {
  type        = number
  description = "Minimum days a Backup for GKE backup cannot be deleted. 0 leaves backups deletable immediately."
  default     = 0
}

variable "mongodb_gke_backup_namespaces" {
  type        = list(string)
  description = "Namespaces the Backup for GKE plan covers. Empty backs up all namespaces."
  default     = []
}

variable "mongodb_backup_alert_enabled" {
  type        = bool
  description = "Create the log-based metric and alert policy that fire when MongoDB backups stop happening at all."
  default     = true
}

variable "mongodb_backup_alert_grace_hours" {
  type        = number
  description = "How long the 24h rolling backup count must stay below one before the alert fires. Added on top of the 24h window, so 6 means roughly 30 hours of silence."
  default     = 6
}

variable "mongodb_backup_log_filter" {
  type        = string
  description = "Override the Cloud Logging filter that counts successful MongoDB backups. Null derives one from mongodb_backup_mode. Override if the audit-log shape in a project does not match."
  default     = null
}

variable "monitoring_notification_channel_ids" {
  type        = list(string)
  description = "Pre-existing Cloud Monitoring notification channel IDs (projects/<p>/notificationChannels/<id>) the backup alert notifies, on top of monitoring_notification_email. Empty is fine when monitoring_notification_email is set."
  default     = []
}

# The address that actually gets woken up. This is the SYSTEM/infrastructure
# alert path - backups stopping, and whatever else Terraform alerts on later. It
# is not the product alert path: intrusion, crowd threshold and fire detection
# are delivered by the alerts service to per-tenant recipients and never touch
# this channel.
#
# Per environment on purpose, so production can name a different address from
# staging without either of them inheriting the other's.
variable "monitoring_notification_email" {
  type        = string
  description = "Email address that receives infrastructure alerts. Terraform creates the Cloud Monitoring email channel. Null creates no channel, which leaves monitoring_notification_channel_ids as the only way the alert can reach anyone."
  default     = null

  validation {
    condition = (
      var.monitoring_notification_email == null ||
      can(regex("^[^@[:space:]]+@[^@[:space:]]+\\.[^@[:space:]]+$", var.monitoring_notification_email))
    )
    error_message = "monitoring_notification_email must be an email address."
  }
}
