locals {
  common_labels = {
    app         = "veyviz-hub"
    environment = var.environment
  }

  network_self_link                        = var.create_network ? google_compute_network.this[0].self_link : data.google_compute_network.existing[0].self_link
  network_name                             = var.create_network ? google_compute_network.this[0].name : data.google_compute_network.existing[0].name
  node_service_account_id                  = coalesce(var.node_service_account_id, substr("${var.cluster_name}-node", 0, 30))
  private_service_access_name              = coalesce(var.private_service_access_name, "${var.cluster_name}-private-services")
  release_signing_location                 = coalesce(var.release_signing_location, var.region)
  cloud_build_release_service_account_id   = coalesce(var.cloud_build_release_service_account_id, substr("${var.cluster_name}-release-build", 0, 30))
  cloud_build_release_source_bucket_name   = coalesce(var.cloud_build_release_source_bucket_name, "${var.gcp_project_id}-cloudbuild-release-source")
  cloud_build_release_evidence_bucket_name = coalesce(var.cloud_build_release_evidence_bucket_name, "${var.gcp_project_id}-release-evidence")
  cloud_build_release_member               = "serviceAccount:${google_service_account.release_build.email}"
  cloud_build_service_agent_member         = "serviceAccount:service-${data.google_project.current.number}@gcp-sa-cloudbuild.iam.gserviceaccount.com"

  required_services = toset([
    "artifactregistry.googleapis.com",
    "certificatemanager.googleapis.com",
    "cloudbuild.googleapis.com",
    "cloudkms.googleapis.com",
    "containeranalysis.googleapis.com",
    "compute.googleapis.com",
    "container.googleapis.com",
    "iam.googleapis.com",
    "logging.googleapis.com",
    "monitoring.googleapis.com",
    "redis.googleapis.com",
    "secretmanager.googleapis.com",
    "servicenetworking.googleapis.com",
    "sqladmin.googleapis.com",
    "storage.googleapis.com",
  ])
}

resource "google_project_service" "required" {
  for_each = local.required_services

  project            = var.gcp_project_id
  service            = each.key
  disable_on_destroy = false
}

resource "time_sleep" "api_propagation" {
  depends_on = [google_project_service.required]

  create_duration = "60s"
}
data "google_project" "current" {
  project_id = var.gcp_project_id
}

resource "google_project_iam_member" "cloudbuild_serviceusage_consumer" {
  project = var.gcp_project_id
  role    = "roles/serviceusage.serviceUsageConsumer"
  member  = local.cloud_build_service_agent_member

  depends_on = [time_sleep.api_propagation]
}

resource "google_service_account" "release_build" {
  project      = var.gcp_project_id
  account_id   = local.cloud_build_release_service_account_id
  display_name = "Veyviz production release builder"
  description  = "Terraform-owned identity for source-pinned image build, mirror, and signing jobs."

  depends_on = [time_sleep.api_propagation]
}

resource "google_service_account_iam_member" "release_build_cloud_build_service_agent" {
  service_account_id = google_service_account.release_build.name
  role               = "roles/iam.serviceAccountTokenCreator"
  member             = local.cloud_build_service_agent_member
}

resource "google_project_iam_member" "release_build_project_roles" {
  for_each = toset([
    "roles/logging.logWriter",
    "roles/serviceusage.serviceUsageConsumer",
  ])

  project = var.gcp_project_id
  role    = each.key
  member  = local.cloud_build_release_member
}

resource "google_storage_bucket" "release_build_source" {
  project                     = var.gcp_project_id
  name                        = local.cloud_build_release_source_bucket_name
  location                    = var.region
  force_destroy               = false
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  labels                      = local.common_labels

  lifecycle_rule {
    condition {
      age = 7
    }
    action {
      type = "Delete"
    }
  }

  depends_on = [time_sleep.api_propagation]
}

resource "google_storage_bucket_iam_member" "release_build_source_reader" {
  bucket = google_storage_bucket.release_build_source.name
  role   = "roles/storage.objectViewer"
  member = local.cloud_build_release_member
}

resource "google_storage_bucket" "release_evidence" {
  project                     = var.gcp_project_id
  name                        = local.cloud_build_release_evidence_bucket_name
  location                    = var.region
  force_destroy               = false
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  labels                      = local.common_labels

  versioning {
    enabled = true
  }

  retention_policy {
    retention_period = 31536000
  }

  lifecycle {
    prevent_destroy = true
  }

  depends_on = [time_sleep.api_propagation]
}

resource "google_storage_bucket_iam_member" "release_build_evidence_writer" {
  bucket = google_storage_bucket.release_evidence.name
  role   = "roles/storage.objectCreator"
  member = local.cloud_build_release_member
}
resource "google_storage_bucket_iam_member" "release_build_evidence_reader" {
  bucket = google_storage_bucket.release_evidence.name
  role   = "roles/storage.objectViewer"
  member = local.cloud_build_release_member
}

resource "google_kms_key_ring" "release_signing" {
  count = var.release_signing_enabled ? 1 : 0

  project  = var.gcp_project_id
  name     = var.release_signing_key_ring_name
  location = local.release_signing_location

  depends_on = [time_sleep.api_propagation]
}

resource "google_kms_crypto_key" "release_signing" {
  count = var.release_signing_enabled ? 1 : 0

  name     = var.release_signing_key_name
  key_ring = google_kms_key_ring.release_signing[0].id
  purpose  = "ASYMMETRIC_SIGN"
  labels   = local.common_labels

  version_template {
    algorithm        = var.release_signing_key_algorithm
    protection_level = "SOFTWARE"
  }

  lifecycle {
    prevent_destroy = true
  }
}

resource "google_kms_crypto_key_iam_member" "release_signing_cloud_build" {
  count = var.release_signing_enabled ? 1 : 0

  crypto_key_id = google_kms_crypto_key.release_signing[0].id
  role          = "roles/cloudkms.signerVerifier"
  member        = local.cloud_build_release_member
}

resource "google_kms_crypto_key_iam_member" "release_signing_cloud_build_viewer" {
  count = var.release_signing_enabled ? 1 : 0

  crypto_key_id = google_kms_crypto_key.release_signing[0].id
  role          = "roles/cloudkms.viewer"
  member        = local.cloud_build_release_member
}

resource "google_compute_network" "this" {
  count = var.create_network ? 1 : 0

  name                    = var.network_name
  project                 = var.gcp_project_id
  auto_create_subnetworks = false
  routing_mode            = "REGIONAL"

  depends_on = [time_sleep.api_propagation]
}

data "google_compute_network" "existing" {
  count = var.create_network ? 0 : 1

  name    = var.network_name
  project = var.gcp_project_id
}

resource "google_compute_subnetwork" "gke" {
  count = var.create_network ? 1 : 0

  name                     = var.subnet_name
  project                  = var.gcp_project_id
  region                   = var.region
  network                  = google_compute_network.this[0].id
  ip_cidr_range            = var.subnet_cidr
  private_ip_google_access = true

  secondary_ip_range {
    range_name    = var.pods_secondary_range_name
    ip_cidr_range = var.subnet_pods_cidr
  }

  secondary_ip_range {
    range_name    = var.services_secondary_range_name
    ip_cidr_range = var.subnet_services_cidr
  }

  dynamic "secondary_ip_range" {
    for_each = var.subnet_additional_secondary_ranges

    content {
      range_name              = secondary_ip_range.value.range_name
      ip_cidr_range           = secondary_ip_range.value.ip_cidr_range
      reserved_internal_range = secondary_ip_range.value.reserved_internal_range
    }
  }
}

resource "google_compute_router" "nat" {
  count = var.create_network && var.create_cloud_nat ? 1 : 0

  name    = "${var.cluster_name}-nat-router"
  project = var.gcp_project_id
  region  = var.region
  network = local.network_self_link
}

resource "google_compute_router_nat" "nat" {
  count = var.create_network && var.create_cloud_nat ? 1 : 0

  name                               = "${var.cluster_name}-nat"
  project                            = var.gcp_project_id
  region                             = var.region
  router                             = google_compute_router.nat[0].name
  nat_ip_allocate_option             = "AUTO_ONLY"
  source_subnetwork_ip_ranges_to_nat = "ALL_SUBNETWORKS_ALL_IP_RANGES"
}

resource "google_compute_global_address" "private_service_access" {
  count = var.create_private_service_access ? 1 : 0

  name          = local.private_service_access_name
  project       = var.gcp_project_id
  purpose       = "VPC_PEERING"
  address_type  = "INTERNAL"
  prefix_length = var.private_service_access_prefix_length
  network       = local.network_self_link

  depends_on = [time_sleep.api_propagation]
}

resource "google_service_networking_connection" "private_service_access" {
  count = var.create_private_service_access ? 1 : 0

  network                 = local.network_self_link
  service                 = "servicenetworking.googleapis.com"
  reserved_peering_ranges = [google_compute_global_address.private_service_access[0].name]

  depends_on = [time_sleep.api_propagation]
}

resource "google_artifact_registry_repository" "images" {
  count = var.create_artifact_registry ? 1 : 0

  project       = var.gcp_project_id
  location      = var.artifact_registry_location
  repository_id = var.artifact_registry_repository
  description   = "Veyviz Hub production container images"
  format        = "DOCKER"
  labels        = local.common_labels

  depends_on = [time_sleep.api_propagation]
}

resource "google_artifact_registry_repository_iam_member" "release_build_writer" {
  count = var.create_artifact_registry ? 1 : 0

  project    = var.gcp_project_id
  location   = google_artifact_registry_repository.images[0].location
  repository = google_artifact_registry_repository.images[0].repository_id
  role       = "roles/artifactregistry.writer"
  member     = local.cloud_build_release_member
}

resource "google_service_account" "node" {
  count = var.create_cluster ? 1 : 0

  project      = var.gcp_project_id
  account_id   = local.node_service_account_id
  display_name = "Veyviz GKE node service account"
}

resource "google_project_iam_member" "node" {
  for_each = var.create_cluster ? toset([
    "roles/artifactregistry.reader",
    "roles/logging.logWriter",
    "roles/monitoring.metricWriter",
    "roles/monitoring.viewer",
  ]) : toset([])

  project = var.gcp_project_id
  role    = each.key
  member  = "serviceAccount:${google_service_account.node[0].email}"
}

resource "google_container_cluster" "this" {
  count = var.create_cluster ? 1 : 0

  name     = var.cluster_name
  project  = var.gcp_project_id
  location = coalesce(var.cluster_location, var.region)

  network    = local.network_self_link
  subnetwork = var.create_network ? google_compute_subnetwork.gke[0].self_link : var.subnet_name

  deletion_protection      = var.cluster_deletion_protection
  initial_node_count       = 1
  remove_default_node_pool = true
  enable_l4_ilb_subsetting = true
  enable_shielded_nodes    = true
  networking_mode          = "VPC_NATIVE"
  datapath_provider        = "ADVANCED_DATAPATH"

  release_channel {
    channel = "REGULAR"
  }

  workload_identity_config {
    workload_pool = "${var.gcp_project_id}.svc.id.goog"
  }

  # Emitted only for private nodes. master_ipv4_cidr_block is documented as
  # private-cluster-only, so public nodes omit the whole block rather than rely on
  # GKE tolerating that field next to enable_private_nodes = false.
  dynamic "private_cluster_config" {
    for_each = var.enable_private_nodes ? [1] : []

    content {
      enable_private_nodes    = true
      enable_private_endpoint = false
      master_ipv4_cidr_block  = var.master_ipv4_cidr_block
    }
  }

  ip_allocation_policy {
    cluster_secondary_range_name  = var.pods_secondary_range_name
    services_secondary_range_name = var.services_secondary_range_name
  }

  gateway_api_config {
    channel = "CHANNEL_STANDARD"
  }

  vertical_pod_autoscaling {
    enabled = var.enable_vertical_pod_autoscaling
  }

  node_config {
    disk_size_gb    = 20
    disk_type       = "pd-standard"
    image_type      = "COS_CONTAINERD"
    machine_type    = "n2-standard-2"
    oauth_scopes    = ["https://www.googleapis.com/auth/cloud-platform"]
    service_account = google_service_account.node[0].email

    shielded_instance_config {
      enable_integrity_monitoring = true
      enable_secure_boot          = true
    }
  }

  addons_config {
    gcs_fuse_csi_driver_config {
      enabled = true
    }

    gce_persistent_disk_csi_driver_config {
      enabled = true
    }
  }

  # Cost control: bill only the SYSTEM_COMPONENTS Cloud Monitoring stream.
  # managed_prometheus must stay enabled — the chart ships a GMP PodMonitoring
  # and a monitoring.googleapis.com Rules object
  # (deploy/helm/veyviz-hub/templates/operations-ledger-observability.yaml),
  # and disabling it removes the CRDs those objects need.
  monitoring_config {
    enable_components = ["SYSTEM_COMPONENTS"]

    managed_prometheus {
      enabled = true
    }
  }

  secret_manager_config {
    enabled = true
  }

  dynamic "master_authorized_networks_config" {
    for_each = length(var.master_authorized_cidr_blocks) > 0 ? [1] : []

    content {
      dynamic "cidr_blocks" {
        for_each = var.master_authorized_cidr_blocks

        content {
          cidr_block   = cidr_blocks.value.cidr_block
          display_name = cidr_blocks.value.display_name
        }
      }
    }
  }

  # private_cluster_config is ignored on UPDATE only; a cluster created fresh reads
  # the block as written above. Flipping private/public on an existing cluster is a
  # silent no-op until this entry is removed.
  lifecycle {
    ignore_changes = [
      datapath_provider,
      ip_allocation_policy,
      initial_node_count,
      node_config,
      node_pool,
      private_cluster_config,
      subnetwork,
    ]
  }

  depends_on = [
    google_project_iam_member.node,
    time_sleep.api_propagation,
    google_service_networking_connection.private_service_access,
  ]
}

resource "google_container_node_pool" "pool" {
  for_each = var.create_cluster ? var.node_pools : {}

  name     = each.key
  project  = var.gcp_project_id
  location = coalesce(var.cluster_location, var.region)
  cluster  = google_container_cluster.this[0].name

  initial_node_count = each.value.initial_node_count
  node_locations     = each.value.node_locations

  autoscaling {
    location_policy      = each.value.location_policy
    min_node_count       = each.value.total_min_node_count == null ? each.value.min_node_count : null
    max_node_count       = each.value.total_max_node_count == null ? each.value.max_node_count : null
    total_min_node_count = each.value.total_min_node_count
    total_max_node_count = each.value.total_max_node_count
  }

  management {
    auto_repair  = true
    auto_upgrade = true
  }

  dynamic "upgrade_settings" {
    for_each = each.value.max_surge != null || each.value.max_unavailable != null ? [1] : []

    content {
      max_surge       = coalesce(each.value.max_surge, 1)
      max_unavailable = coalesce(each.value.max_unavailable, 0)
    }
  }

  node_config {
    disk_size_gb = each.value.disk_size_gb
    disk_type    = each.value.disk_type
    image_type   = "COS_CONTAINERD"
    labels       = merge(local.common_labels, each.value.labels)
    machine_type = each.value.machine_type

    oauth_scopes    = ["https://www.googleapis.com/auth/cloud-platform"]
    service_account = google_service_account.node[0].email

    # Spot pools are preemptible surge capacity. A pool that scales to zero costs
    # nothing while it holds no node, so a Spot rollout buffer is billed only during
    # a rollout. Taint such pools so ordinary workloads never land on them.
    spot = each.value.spot

    shielded_instance_config {
      enable_integrity_monitoring = true
      enable_secure_boot          = true
    }

    dynamic "taint" {
      for_each = each.value.taints

      content {
        effect = taint.value.effect
        key    = taint.value.key
        value  = taint.value.value
      }
    }
  }

  lifecycle {
    ignore_changes = [
      node_config[0].service_account,
      node_config[0].shielded_instance_config[0].enable_secure_boot,
    ]
  }
}

# MongoDB runs as a single-replica StatefulSet on one PersistentVolume, so a lost
# disk or a lost zone is total loss of every service database. The nightly
# mongodump CronJob is logical backup only. This is the block-level half.
#
# Snapshots are crash-consistent: guest_flush is deliberately unset because it
# needs the Windows VSS agent, and WiredTiger recovers from its journal on start.
# KEEP_AUTO_SNAPSHOTS means deleting the PVC (which makes the CSI driver delete
# the disk) does not take the snapshots with it.
resource "google_compute_resource_policy" "mongodb_snapshot" {
  count = var.mongodb_snapshot_schedule_enabled ? 1 : 0

  name        = "${var.cluster_name}-mongodb-daily-snapshot"
  project     = var.gcp_project_id
  region      = var.region
  description = "Daily snapshot schedule for the Veyviz MongoDB persistent disk."

  snapshot_schedule_policy {
    schedule {
      daily_schedule {
        days_in_cycle = 1
        start_time    = var.mongodb_snapshot_schedule_start_time
      }
    }

    retention_policy {
      max_retention_days    = var.mongodb_snapshot_retention_days
      on_source_disk_delete = "KEEP_AUTO_SNAPSHOTS"
    }

    snapshot_properties {
      labels = merge(local.common_labels, { component = "mongodb" })
    }
  }

  depends_on = [time_sleep.api_propagation]
}

resource "google_compute_disk_resource_policy_attachment" "mongodb_snapshot" {
  for_each = var.mongodb_snapshot_schedule_enabled ? toset(var.mongodb_snapshot_disk_names) : toset([])

  name    = google_compute_resource_policy.mongodb_snapshot[0].name
  disk    = each.key
  project = var.gcp_project_id
  zone    = coalesce(var.mongodb_snapshot_disk_zone, var.cluster_location)
}
