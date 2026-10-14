variable "address_browser_admin" {
  type        = string
  description = "Reserved global IP for hub.veyviz.com and idp-admin.veyviz.com."
}

variable "create_browser_admin_global_ip" {
  type        = bool
  description = "Create the global static IPv4 address referenced by browser/admin GKE Ingress or Terraform global edge."
  default     = false
}

variable "address_ingest" {
  type        = string
  description = "Reserved global IP for hubingest.veyviz.com."
}
variable "address_idp_admin" {
  type        = string
  description = "Reserved global IP for idp-admin.veyviz.com."
  default     = null
}

variable "create_ingest_global_ip" {
  type        = bool
  description = "Create the global static IPv4 address referenced by the Terraform ingest edge."
  default     = false
}

variable "create_idp_admin_global_ip" {
  type        = bool
  description = "Create the global static IPv4 address referenced by the Terraform idp-admin IAP edge."
  default     = false
}

variable "create_idp_admin_edge" {
  type        = bool
  description = "Create the separate Google IAP-protected idp-admin.veyviz.com edge without taking over the app browser ingress."
  default     = false
}

variable "bucket_mode" {
  type        = string
  description = "Object storage mode selected by ProductDeploymentConfig."
}

variable "bucket_names" {
  type        = list(string)
  description = "Tenant-dedicated buckets to create when bucket_mode is tenant-dedicated-bucket."
  default     = []
}

variable "bucket_object_expiration_rules" {
  description = "Approved tenant evidence prefixes and retention days from upload."
  type = map(list(object({
    prefix = string
    days   = number
  })))
  default = {}
}

variable "artifact_registry_location" {
  type        = string
  description = "Artifact Registry location for production images."
  default     = "asia-south1"
}

variable "artifact_registry_repository" {
  type        = string
  description = "Artifact Registry Docker repository for Veyviz images."
  default     = "veyviz-images"
}

variable "cloud_sql_tier" {
  type        = string
  description = "Cloud SQL machine tier for tenant-dedicated PostgreSQL instances."
  default     = "db-custom-2-7680"
}

variable "cloud_sql_edition" {
  type        = string
  description = "Cloud SQL edition for tenant-dedicated PostgreSQL instances."
  default     = "ENTERPRISE"
}

variable "cloud_sql_availability_type" {
  type        = string
  description = "Cloud SQL availability type for tenant-dedicated PostgreSQL instances."
  default     = "REGIONAL"

  validation {
    condition     = contains(["REGIONAL", "ZONAL"], var.cloud_sql_availability_type)
    error_message = "cloud_sql_availability_type must be REGIONAL or ZONAL."
  }
}

variable "cloud_sql_deletion_protection" {
  type        = bool
  description = "Whether Terraform should protect tenant-dedicated Cloud SQL instances from deletion."
  default     = true
}

variable "cloud_sql_disk_type" {
  type        = string
  description = "Cloud SQL disk type."
  default     = "PD_SSD"
}

variable "cloud_sql_instance_topology" {
  type        = string
  description = "Cloud SQL instance topology. split uses separate Keycloak/Forensics instances; shared uses one instance with multiple databases."
  default     = "split"

  validation {
    condition     = contains(["split", "shared"], var.cloud_sql_instance_topology)
    error_message = "cloud_sql_instance_topology must be split or shared."
  }
}

variable "cloud_sql_zone" {
  type        = string
  description = "Optional preferred Cloud SQL zone."
  default     = null
}

variable "cloud_sql_client_service_accounts" {
  type        = list(string)
  description = "Workload service accounts that need Cloud SQL client IAM."
  default     = []
}

variable "forensics_database_name" {
  type        = string
  description = "Database name inside the forensics Cloud SQL instance."
  default     = "forensics"
}

variable "forensics_database_user" {
  type        = string
  description = "Database user for forensics-service."
  default     = "forensics_app"
}

variable "keycloak_database_name" {
  type        = string
  description = "Database name inside the Keycloak Cloud SQL instance."
  default     = "keycloak"
}

variable "keycloak_database_user" {
  type        = string
  description = "Database user for Keycloak."
  default     = "keycloak"
}

variable "cluster_name" {
  type        = string
  description = "Production GKE cluster name."
  default     = "veyviz-gke-prod-asia-south1"
}

variable "cluster_deletion_protection" {
  type        = bool
  description = "Enable GKE deletion protection after successful cluster creation."
  default     = true
}

variable "enable_secret_manager_rotation" {
  type        = bool
  description = "Enable automatic rotation of mounted Secret Manager values for the selected GKE cluster."
  default     = false
}

variable "cluster_location" {
  type        = string
  description = "Zone to build a zonal GKE cluster in, e.g. asia-south1-a. Null keeps the regional cluster at var.region."
  default     = null
}

variable "network_profile" {
  type        = string
  description = "Network topology contract. fixed-four-ip-private-cost-cell is zonal, private-node, manual-NAT and exactly four external IPv4 roles."
  default     = "existing-environment"

  validation {
    condition = contains([
      "existing-environment",
      "fixed-four-ip-private-cost-cell",
    ], var.network_profile)
    error_message = "network_profile must be existing-environment or fixed-four-ip-private-cost-cell."
  }
}

variable "enable_private_nodes" {
  type        = bool
  description = "Private node IPs behind Cloud NAT. Required by fixed-four-ip-private-cost-cell so node scaling consumes no external IPv4 addresses."
  default     = true
}

variable "create_cloud_nat" {
  type        = bool
  description = "Create the Cloud Router and NAT gateway. A zonal private cost cell receives one manually pinned address; existing regional environments retain their current allocation mode."
  default     = true
}

check "fixed_four_ip_private_cost_cell_shape" {
  assert {
    condition = (
      var.network_profile == "fixed-four-ip-private-cost-cell" ||
      !(var.cluster_location != null && var.enable_private_nodes && var.create_cloud_nat)
    )
    error_message = "A zonal private cluster with Cloud NAT must declare network_profile=fixed-four-ip-private-cost-cell so its manual NAT and shared-media outputs cannot be hidden."
  }

  assert {
    condition = var.network_profile != "fixed-four-ip-private-cost-cell" || (
      var.cluster_location != null &&
      var.enable_private_nodes &&
      var.create_cloud_nat &&
      !var.create_turn_static_ip &&
      contains(keys(var.node_pools), "app-e2") &&
      length(setsubtract(toset(keys(var.node_pools)), toset(["app-e2", "rollout-e2"]))) == 0 &&
      (
        !contains(keys(var.node_pools), "rollout-e2") ||
        try(
          var.node_pools["rollout-e2"].spot &&
          var.node_pools["rollout-e2"].initial_node_count == 0 &&
          coalesce(var.node_pools["rollout-e2"].total_min_node_count, var.node_pools["rollout-e2"].min_node_count) == 0,
          false,
        )
      )
    )
    error_message = "fixed-four-ip-private-cost-cell requires a zonal private cluster, Cloud NAT, no TURN-only fifth IP, one app-e2 baseline, and only an optional Spot rollout-e2 pool with minimum zero."
  }
}

variable "nat_endpoint_independent_mapping" {
  type        = bool
  description = "Cloud NAT endpoint-independent mapping. Only has any effect when create_cloud_nat is true. null omits the argument, keeping the live NAT's current value; the google provider declares no default for it."
  default     = null
}

variable "create_artifact_registry" {
  type        = bool
  description = "Create the Artifact Registry repository for production images."
  default     = true
}

variable "create_gke_cluster" {
  type        = bool
  description = "Create the production GKE cluster when create_gke_foundation is true."
  default     = true
}

variable "create_gke_foundation" {
  type        = bool
  description = "Create the production GKE foundation resources."
  default     = true
}

variable "create_gke_network" {
  type        = bool
  description = "Create a dedicated VPC/subnet/NAT for the GKE foundation."
  default     = true
}

variable "enable_vertical_pod_autoscaling" {
  type        = bool
  description = "Enable the GKE Vertical Pod Autoscaling add-on for production clusters."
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

variable "mongodb_snapshot_schedule_enabled" {
  type        = bool
  description = "Create the daily snapshot-schedule resource policy for the MongoDB persistent disk."
  default     = false
}

variable "mongodb_snapshot_schedule_start_time" {
  type        = string
  description = "UTC start time for the daily MongoDB disk snapshot. Compute Engine only accepts 00:00, 04:00, 08:00, 12:00, 16:00 or 20:00 for a daily cycle. Defaults to 00:00 so it never overlaps the 20:17 UTC logical backup."
  default     = "00:00"
}

variable "mongodb_snapshot_retention_days" {
  type        = number
  description = "How many days scheduled MongoDB disk snapshots are kept."
  default     = 14
}

variable "mongodb_snapshot_disk_names" {
  type        = list(string)
  description = "Retrofit only: names of pre-existing CSI-created persistent disks (pvc-<uuid>) to attach the snapshot schedule to. Leave empty when mongodb_data_disk_enabled is true."
  default     = []
}

variable "mongodb_snapshot_disk_zone" {
  type        = string
  description = "Zone the MongoDB persistent disk lives in. Defaults to cluster_location, which is correct for a zonal cluster. Required explicitly on a regional cluster."
  default     = null
}

variable "mongodb_backup_mode" {
  type        = string
  description = "MongoDB block-level backup mechanism: snapshot (Compute Engine scheduled disk snapshots, default) or gke-backup (Backup for GKE). Mutually exclusive."
  default     = "snapshot"

  validation {
    condition     = contains(["snapshot", "gke-backup"], var.mongodb_backup_mode)
    error_message = "mongodb_backup_mode must be snapshot or gke-backup."
  }
}

variable "mongodb_data_disk_enabled" {
  type        = bool
  description = "Create the MongoDB data disk in Terraform with a deterministic name so the snapshot schedule attaches at create time. Must be paired with mongodb.adoptDisk.enabled in the Helm values. NEVER enable for an environment that already has a live MongoDB disk with data on it - veyviz-product does."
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
  description = "Persistent disk type for the MongoDB data disk. pd-balanced matches what standard-rwo provisions today."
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
  description = "Minimum days a Backup for GKE backup cannot be deleted."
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
  description = "Hours the 24h rolling backup count must stay below one before the alert fires, on top of the 24h window."
  default     = 6
}

variable "mongodb_backup_log_filter" {
  type        = string
  description = "Override the Cloud Logging filter counting successful MongoDB backups. Null derives one from mongodb_backup_mode."
  default     = null
}

variable "monitoring_notification_channel_ids" {
  type        = list(string)
  description = "Pre-existing Cloud Monitoring notification channel IDs the backup alert notifies, on top of monitoring_notification_email."
  default     = []
}

# Infrastructure alerts only (backups stopping). Product alerts - intrusion,
# crowd threshold, fire detection - go to tenant recipients through the alerts
# service and never reach this address. Per environment so production and
# staging can differ.
variable "monitoring_notification_email" {
  type        = string
  description = "Email address that receives infrastructure alerts. Terraform creates the Cloud Monitoring email channel. Null plus an empty monitoring_notification_channel_ids means the backup alert notifies nobody, and Terraform warns about it on every plan."
  default     = null

  validation {
    condition = (
      var.monitoring_notification_email == null ||
      can(regex("^[^@[:space:]]+@[^@[:space:]]+\\.[^@[:space:]]+$", var.monitoring_notification_email))
    )
    error_message = "monitoring_notification_email must be an email address."
  }
}

variable "create_global_edge" {
  type        = bool
  description = "Create the production global HTTPS browser/admin and strict-mTLS ingest edges."
  default     = false
}

variable "edge_enable_browser_admin_edge" {
  type        = bool
  description = "Create the browser/admin portion of the global edge. Disable in pre-onboarding overlays when app/admin hostnames are already owned by another ingress."
  default     = true
}

variable "edge_enable_ingest_edge" {
  type        = bool
  description = "Create the strict-mTLS ingest portion of the global edge."
  default     = true
}

variable "create_private_service_access" {
  type        = bool
  description = "Create private service access for Cloud SQL and managed services."
  default     = true
}

variable "create_turn_static_ip" {
  type        = bool
  description = "Reserve the regional Premium external IP used by the GKE TURN LoadBalancer Service."
  default     = true
}

variable "environment" {
  type        = string
  description = "Deployment environment name."
}

variable "manage_secret_material" {
  type        = bool
  description = "When true, Terraform creates Secret Manager versions, generated passwords, and generated private-key/certificate material. Existing cells should set this false unless explicit rotation is approved."
  default     = true
}

variable "mongodb_authority_enabled" {
  type        = bool
  description = "Generate Mongo root/keyfile, operational identities, and least-privilege service URIs. Helm controls bootstrap versus enforced authentication."
  default     = false
}

variable "mongodb_authority_publish_service_uris" {
  type        = bool
  description = "Publish authenticated per-service Mongo URI versions after bootstrap user reconciliation has passed."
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

variable "runtime_secret_value_overrides" {
  type        = map(string)
  description = "Sensitive operator-supplied Secret Manager runtime secret values keyed by full secret name. Pass with TF_VAR_runtime_secret_value_overrides; never commit real provider credentials."
  default     = {}
  sensitive   = true
}

variable "runtime_secret_value_override_versions" {
  type        = map(number)
  description = "Write-only Secret Manager payload version counters keyed by operator-owned secret name. Increment a counter to rotate that secret."
  default     = {}

  validation {
    condition = alltrue([
      for version in values(var.runtime_secret_value_override_versions) :
      version >= 1 && floor(version) == version
    ])
    error_message = "Runtime secret override versions must be positive integers."
  }
}

variable "edge_backend_destination_ranges" {
  type        = list(string)
  description = "Pod and service CIDR ranges that Google external HTTPS load balancer health/proxy ranges may reach."
  default     = []
}

variable "edge_backend_max_rate_per_endpoint" {
  type        = number
  description = "Maximum request rate per NEG endpoint for edge backend services."
  default     = 100
}

variable "edge_backend_neg_names" {
  type        = map(string)
  description = "Standalone GKE NEG names keyed by service."
  default = {
    web         = "veyviz-prod-web"
    keycloak    = "veyviz-prod-keycloak"
    api-core    = "veyviz-prod-api-core"
    api-alerts  = "veyviz-prod-api-alerts"
    signaling   = "veyviz-prod-signaling"
    mqtt-bridge = "veyviz-prod-mqtt-bridge"
  }
}

variable "edge_backend_neg_zones" {
  type        = list(string)
  description = "Zones where standalone GKE NEGs are expected to exist."
  default     = ["asia-south1-a", "asia-south1-b", "asia-south1-c"]
}

variable "edge_browser_admin_domains" {
  type        = list(string)
  description = "Hostnames served by the browser/admin edge certificate."
  default     = ["hub.veyviz.com", "idp-admin.veyviz.com"]
}

variable "edge_browser_admin_certificate_generations" {
  type        = set(string)
  description = "Managed certificate generations attached during browser/admin DNS cutover or rotation."
  default     = []
}

variable "edge_browser_admin_attached_certificate_generations" {
  type        = set(string)
  description = "Managed browser/admin certificate generations attached to the certificate map. Null attaches all managed generations; set explicitly for detach-before-delete rotation."
  default     = null
  nullable    = true
}

variable "edge_retain_legacy_browser_admin_certificate" {
  type        = bool
  description = "Keep the original unsuffixed browser/admin certificate attached until a replacement generation is ACTIVE."
  default     = true
}

variable "edge_attach_legacy_browser_admin_certificate" {
  type        = bool
  description = "Attach the retained unsuffixed browser/admin certificate. Null follows the retain setting; false detaches it before a later deletion apply."
  default     = null
  nullable    = true
}

variable "edge_browser_admin_rate_limit_count" {
  type        = number
  description = "Cloud Armor browser/admin request count per rate limit interval per client IP."
  default     = 600
}

variable "edge_cloud_armor_enabled" {
  type        = bool
  description = "Create and attach Cloud Armor security policies for browser/admin and ingest edges. Standard production keeps this true; this project may set false while Cloud Armor quota is 0."
  default     = true
}

variable "edge_browser_admin_rate_limit_interval_sec" {
  type        = number
  description = "Cloud Armor browser/admin rate limit interval in seconds."
  default     = 60
}

variable "edge_create_dns_managed_zone" {
  type        = bool
  description = "Create the public Cloud DNS zone for a portable greenfield target."
  default     = false
}

variable "edge_dns_managed_zone" {
  type        = string
  description = "Optional Cloud DNS managed zone name for hub/idp-admin/ingest A records. Leave null while DNS is authoritative outside GCP."
  default     = null
}

variable "edge_dns_managed_zone_dns_name" {
  type        = string
  description = "Authoritative DNS suffix, with trailing dot, when edge_create_dns_managed_zone is true."
  default     = null
}

variable "edge_dns_ttl" {
  type        = number
  description = "TTL for optional Cloud DNS A records."
  default     = 300
}

variable "edge_hub_domains" {
  type        = list(string)
  description = "Hub hostnames that route to the browser URL map."
  default     = ["hub.veyviz.com"]
}

variable "edge_idp_admin_allowed_cidrs" {
  type        = list(string)
  description = "CIDR allowlist for idp-admin.veyviz.com. Empty means idp-admin is denied at Cloud Armor."
  default     = []
}

variable "edge_idp_admin_access_mode" {
  type        = string
  description = "How idp-admin.veyviz.com is exposed. deny keeps it blocked, iap protects it with Google IAP, cloud-armor uses Cloud Armor allowlist policy."
  default     = "deny"

  validation {
    condition     = contains(["deny", "iap", "cloud-armor"], var.edge_idp_admin_access_mode)
    error_message = "edge_idp_admin_access_mode must be one of: deny, iap, cloud-armor."
  }
}

variable "edge_idp_admin_domains" {
  type        = list(string)
  description = "Restricted Keycloak admin hostnames."
  default     = ["idp-admin.veyviz.com"]
}

variable "edge_idp_admin_iap_members" {
  type        = list(string)
  description = "IAM members allowed to access idp-admin through IAP, for example user:alice@example.com or group:gke-operators@example.com."
  default     = []
}

variable "edge_idp_admin_iap_oauth2_client_id" {
  type        = string
  description = "Optional custom OAuth2 client ID for idp-admin IAP. Leave empty to use the Google-managed OAuth client; projects outside a Google Cloud organization must provide a custom client."
  default     = ""
}

variable "edge_idp_admin_iap_oauth2_client_secret" {
  type        = string
  description = "Optional custom OAuth2 client secret for idp-admin IAP. Leave empty to use the Google-managed OAuth client; projects outside a Google Cloud organization must provide a custom client."
  default     = ""
  sensitive   = true
}

variable "edge_ingest_domain" {
  type        = string
  description = "Strict-mTLS machine ingest hostname."
  default     = "hubingest.veyviz.com"
}

variable "edge_ingest_mtls_intermediate_pem_certificates" {
  type        = list(string)
  description = "Optional intermediate CA PEM certificates for the ingest TrustConfig."
  default     = []
  sensitive   = true
}

variable "edge_ingest_mtls_trust_anchor_pem_certificates" {
  type        = list(string)
  description = "Optional root trust anchor PEM certificates for strict frontend mTLS on ingest. Defaults to the Terraform-owned service-client and device connector CA certificates."
  default     = []
  sensitive   = true
}

variable "edge_ingest_mtls_additional_trust_anchor_pem_certificates" {
  type        = list(string)
  description = "Additional root trust anchor PEM certificates appended to the Terraform-owned service-client and device connector CAs."
  default     = []
  sensitive   = true
}

variable "edge_ingest_rate_limit_count" {
  type        = number
  description = "Cloud Armor ingest request count per rate limit interval per client IP."
  default     = 1200
}

variable "edge_ingest_rate_limit_interval_sec" {
  type        = number
  description = "Cloud Armor ingest rate limit interval in seconds."
  default     = 60
}

variable "edge_mqtt_bridge_health_check_path" {
  type        = string
  description = "HTTP health check path for mqtt-bridge."
  default     = "/healthz"
}

variable "edge_signaling_health_check_path" {
  type        = string
  description = "HTTP health check path for signaling when edge_signaling_health_check_protocol is HTTP."
  default     = "/healthz"
}

variable "edge_signaling_health_check_protocol" {
  type        = string
  description = "Health check protocol for signaling. Use HTTP for /healthz or TCP when the HTTP endpoint is unavailable."
  default     = "HTTP"

  validation {
    condition     = contains(["HTTP", "TCP"], var.edge_signaling_health_check_protocol)
    error_message = "edge_signaling_health_check_protocol must be HTTP or TCP."
  }
}

variable "gcp_project_id" {
  type        = string
  description = "Google Cloud project ID."
}

variable "mongo_mode" {
  type        = string
  description = "Mongo isolation mode selected by ProductDeploymentConfig."
}

variable "kubernetes_namespace" {
  type        = string
  description = "Kubernetes namespace used for Workload Identity members."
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

variable "master_authorized_cidr_blocks" {
  type = list(object({
    cidr_block   = string
    display_name = string
  }))
  description = "CIDR blocks allowed to reach the GKE control plane."
  default     = []
}

variable "master_ipv4_cidr_block" {
  type        = string
  description = "Private IPv4 CIDR block for the GKE control plane."
  default     = "172.16.0.0/28"
}

variable "name_prefix" {
  type        = string
  description = "Resource name prefix."
}

variable "network_name" {
  type        = string
  description = "GKE foundation VPC name."
  default     = "veyviz-prod-vpc"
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
  description = "GKE node pools for app, media, and batch workloads."
  default = {
    app = {
      disk_size_gb       = 30
      disk_type          = "pd-standard"
      initial_node_count = 1
      labels             = { pool = "app" }
      machine_type       = "n2-standard-4"
      max_node_count     = 6
      min_node_count     = 1
      max_surge          = null
      max_unavailable    = null
      node_locations     = null
      taints             = []
    }
    media = {
      disk_size_gb       = 50
      disk_type          = "pd-standard"
      initial_node_count = 0
      labels             = { pool = "media" }
      machine_type       = "n2-standard-4"
      max_node_count     = 8
      min_node_count     = 0
      max_surge          = null
      max_unavailable    = null
      node_locations     = null
      taints             = []
    }
    batch = {
      disk_size_gb       = 30
      disk_type          = "pd-standard"
      initial_node_count = 0
      labels             = { pool = "batch" }
      machine_type       = "n2-standard-4"
      max_node_count     = 4
      min_node_count     = 0
      max_surge          = null
      max_unavailable    = null
      node_locations     = null
      taints             = []
    }
  }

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
  description = "Optional existing GKE node service account ID. Defaults to module behavior for new environments."
  default     = null
}

variable "pods_secondary_range_name" {
  type        = string
  description = "Secondary range name for GKE pods."
  default     = "pods"
}

variable "postgres_mode" {
  type        = string
  description = "PostgreSQL isolation mode selected by ProductDeploymentConfig."

  validation {
    condition     = contains(["tenant-dedicated", "shared", "external"], var.postgres_mode)
    error_message = "postgres_mode must be tenant-dedicated, shared, or external."
  }
}

variable "private_network" {
  type        = string
  description = "Private network self link for private managed service connectivity."
  default     = null
}

variable "redis_authorized_network" {
  type        = string
  description = "Authorized VPC network self link for tenant-dedicated Memorystore instances."
  default     = null
}

variable "redis_mode" {
  type        = string
  description = "Redis isolation mode selected by ProductDeploymentConfig."

  validation {
    condition     = contains(["tenant-dedicated", "in-cluster", "shared", "external"], var.redis_mode)
    error_message = "redis_mode must be tenant-dedicated, in-cluster, shared, or external."
  }
}

variable "redis_instance_topology" {
  type        = string
  description = "Redis instance topology. split uses separate auth/main instances; shared uses one instance and logical databases."
  default     = "split"

  validation {
    condition     = contains(["split", "shared"], var.redis_instance_topology)
    error_message = "redis_instance_topology must be split or shared."
  }
}

variable "redis_tier" {
  type        = string
  description = "Memorystore Redis tier."
  default     = "STANDARD_HA"

  validation {
    condition     = contains(["BASIC", "STANDARD_HA"], var.redis_tier)
    error_message = "redis_tier must be BASIC or STANDARD_HA."
  }
}

variable "redis_auth_memory_size_gb" {
  type        = number
  description = "Memorystore auth Redis memory size in GiB when redis_instance_topology is split."
  default     = 1
}

variable "redis_main_memory_size_gb" {
  type        = number
  description = "Memorystore main Redis memory size in GiB."
  default     = 4
}

variable "redis_location_id" {
  type        = string
  description = "Optional preferred Redis zone."
  default     = null
}

variable "redis_alternative_location_id" {
  type        = string
  description = "Optional alternative Redis zone for STANDARD_HA."
  default     = null
}

variable "redis_transit_encryption_mode" {
  type        = string
  description = "Memorystore Redis transit encryption mode. Use DISABLED only for private VPC/Auth day-one compatibility."
  default     = "DISABLED"
}

variable "private_service_access_prefix_length" {
  type        = number
  description = "Prefix length for private service access VPC peering range."
  default     = 16
}

variable "private_service_access_name" {
  type        = string
  description = "Optional existing private service access global address name."
  default     = null
}

variable "region" {
  type        = string
  description = "Google Cloud region."
}

variable "services_secondary_range_name" {
  type        = string
  description = "Secondary range name for GKE services."
  default     = "services"
}

variable "secret_names" {
  type        = list(string)
  description = "Secret Manager secret shells required by this tenant cell."
}

variable "secret_prefix" {
  type        = string
  description = "Prefix used for Terraform-managed Secret Manager version names. Defaults to the tenant-cell module legacy veyviz-<environment>-<tier> prefix."
  default     = null
}

variable "secret_access_bindings" {
  type        = map(list(string))
  description = "Secret Manager secret to workload service account access map."
  default     = {}
}

variable "keycloak_realm_bootstrap_credentials" {
  type = map(object({
    admin_password_secret_name  = string
    viewer_password_secret_name = string
  }))
  description = "Terraform-generated, per-realm Keycloak bootstrap credential Secret Manager names. Values are generated by Terraform and never supplied in tfvars."
  default     = {}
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

variable "subnet_cidr" {
  type        = string
  description = "Primary CIDR for the GKE subnet."
  default     = "10.40.0.0/20"
}

variable "subnet_name" {
  type        = string
  description = "GKE foundation subnet name."
  default     = "veyviz-prod-asia-south1"
}

variable "subnet_pods_cidr" {
  type        = string
  description = "Secondary CIDR for GKE pods."
  default     = "10.44.0.0/14"
}

variable "subnet_services_cidr" {
  type        = string
  description = "Secondary CIDR for GKE services."
  default     = "10.48.0.0/20"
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

variable "tenant_id" {
  type        = string
  description = "Tenant identifier."
}

variable "tenant_isolation_tier" {
  type        = string
  description = "Tenant isolation tier: shared, premium-cell, or dedicated-cluster."
}

variable "turn_static_ip_name" {
  type        = string
  description = "Regional static IP resource name used by the TURN LoadBalancer Service. Defaults to <name_prefix>-<tenant_id>-turn-ip."
  default     = null
}

variable "workload_service_accounts" {
  type        = list(string)
  description = "Workload service account names that need WIF bindings."
}

output "shared_media_ip_name" {
  description = "Named regional shared media IPv4 exported for Pack B."
  value       = var.create_gke_foundation && var.network_profile == "fixed-four-ip-private-cost-cell" ? module.foundation[0].shared_media_ip_name : null
}

output "shared_media_ip_address" {
  description = "Regional shared media IPv4 exported for Pack B."
  value       = var.create_gke_foundation && var.network_profile == "fixed-four-ip-private-cost-cell" ? module.foundation[0].shared_media_ip_address : null
}

output "cloud_nat_ip_name" {
  description = "Named regional manual-only Cloud NAT IPv4."
  value       = var.create_gke_foundation && var.network_profile == "fixed-four-ip-private-cost-cell" ? module.foundation[0].cloud_nat_ip_name : null
}

output "cloud_nat_ip_address" {
  description = "Regional manual-only Cloud NAT IPv4."
  value       = var.create_gke_foundation && var.network_profile == "fixed-four-ip-private-cost-cell" ? module.foundation[0].cloud_nat_ip_address : null
}

output "helm_media_runtime_values" {
  description = "Non-sensitive fixed-four-IP runtime contract consumed by Pack B Helm rendering."
  value = var.create_gke_foundation && var.network_profile == "fixed-four-ip-private-cost-cell" ? {
    shared_media_ip = {
      name    = module.foundation[0].shared_media_ip_name
      address = module.foundation[0].shared_media_ip_address
    }
    cloud_nat_ip = {
      name    = module.foundation[0].cloud_nat_ip_name
      address = module.foundation[0].cloud_nat_ip_address
    }
  } : null
  sensitive = false
}

variable "workload_identity_namespaces" {
  type        = map(string)
  description = "Optional per-workload Kubernetes namespace overrides for Workload Identity members."
  default     = {}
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

# Tailscale identity is per environment. The defaults below are veyviz-product's
# live identity and must not change: they are the tags and hostname the production
# tailnet policy already authorises. Every non-production target must override all
# three, or it registers itself as production.
variable "tailscale_operator_hostname" {
  type        = string
  description = "Tailnet device hostname for the Tailscale Kubernetes operator. Must be unique per cluster."
  default     = "veyviz-tailscale-operator"

  validation {
    condition     = can(regex("^[a-z0-9]([a-z0-9-]*[a-z0-9])?$", var.tailscale_operator_hostname))
    error_message = "tailscale_operator_hostname must be a lowercase DNS label."
  }
}

variable "tailscale_operator_tags" {
  type        = list(string)
  description = "ACL tags the Tailscale operator registers itself with. The OAuth client is scoped to these tags, so a mismatch makes Tailscale refuse registration."
  default     = ["tag:veyviz-k8s-operator"]

  validation {
    condition = length(var.tailscale_operator_tags) > 0 && alltrue([
      for tag in var.tailscale_operator_tags : can(regex("^tag:[a-z0-9][a-z0-9-]*$", tag))
    ])
    error_message = "tailscale_operator_tags must be a non-empty list of lowercase tag:name values."
  }
}

variable "tailscale_proxy_tag" {
  type        = string
  description = "ACL tag applied to Tailscale proxy devices the operator creates for this cluster."
  default     = "tag:veyviz-k8s-prod-proxy"

  validation {
    condition     = can(regex("^tag:[a-z0-9][a-z0-9-]*$", var.tailscale_proxy_tag))
    error_message = "tailscale_proxy_tag must be a lowercase tag:name value."
  }
}
