locals {
  common_labels = {
    app         = "veyviz-hub"
    environment = var.environment
  }

  fixed_four_ip_private_cost_cell = (
    var.create_network &&
    var.create_cloud_nat &&
    var.enable_private_nodes &&
    var.cluster_location != null
  )
  nat_gateway_name           = "${var.cluster_name}-nat"
  nat_abnormal_bytes_per_day = 10 * 1024 * 1024 * 1024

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

  # MongoDB durability. Two mutually exclusive modes, see var.mongodb_backup_mode.
  mongodb_snapshot_mode    = var.mongodb_backup_mode == "snapshot"
  mongodb_gke_backup_mode  = var.mongodb_backup_mode == "gke-backup"
  mongodb_snapshot_enabled = local.mongodb_snapshot_mode && var.mongodb_snapshot_schedule_enabled
  mongodb_disk_zone        = var.mongodb_snapshot_disk_zone != null ? var.mongodb_snapshot_disk_zone : var.cluster_location
  mongodb_data_disk_name   = coalesce(var.mongodb_data_disk_name, "${var.cluster_name}-mongodb-data")
  mongodb_cluster_id       = var.create_cluster ? try(google_container_cluster.this[0].id, null) : "projects/${var.gcp_project_id}/locations/${coalesce(var.cluster_location, var.region)}/clusters/${var.cluster_name}"

  # Every disk the snapshot schedule is meant to cover: the Terraform-owned named
  # disk and any retrofitted CSI pvc-<uuid> disk.
  mongodb_backup_disk_names = distinct(concat(
    var.mongodb_data_disk_enabled ? [local.mongodb_data_disk_name] : [],
    var.mongodb_snapshot_disk_names,
  ))

  # Log-based signal that a backup actually FINISHED. Two things this filter has
  # to get right, and the first version of it got both wrong:
  #
  #   1. Method names in Cloud Audit Logs carry an API version prefix. The real
  #      entry reads "v1.compute.disks.createSnapshot", so an equality test
  #      against "compute.disks.createSnapshot" matches nothing, forever - a
  #      counter that can only ever read zero, i.e. an alarm permanently stuck on.
  #      Substring match (":") is what survives v1/beta prefixes.
  #
  #   2. Snapshot and backup creation are long-running operations. The FIRST
  #      audit entry only records that the request was accepted, and requests are
  #      accepted almost always - including the twelve nights that produced a 5 KB
  #      archive. operation.last=true selects the entry written when the operation
  #      actually finished, and "no status code" on that entry is what a
  #      successful finish looks like (a failure carries status.code != 0).
  #
  # Still not verified against a live project from this repo, which is what
  # var.mongodb_backup_log_filter is for: override it rather than editing here if
  # a real project's audit-log shape disagrees.
  mongodb_backup_completed_predicates = [
    "operation.last=true",
    "NOT protoPayload.status.code:*",
  ]
  mongodb_backup_default_log_filter = local.mongodb_gke_backup_mode ? join(" AND ", concat([
    "protoPayload.serviceName=\"gkebackup.googleapis.com\"",
    "protoPayload.methodName:\"CreateBackup\"",
    "protoPayload.resourceName:\"backupPlans/${var.cluster_name}-mongodb\"",
    ], local.mongodb_backup_completed_predicates)) : join(" AND ", concat([
    "resource.type=\"gce_disk\"",
    "protoPayload.methodName:\"compute.disks.createSnapshot\"",
    ],
    local.mongodb_backup_completed_predicates,
    length(local.mongodb_backup_disk_names) == 0 ? [] : ["protoPayload.resourceName=~\"disks/(${join("|", local.mongodb_backup_disk_names)})$\""],
  ))

  # Every channel the backup alert notifies: whatever was passed in, plus the
  # email channel Terraform owns.
  monitoring_notification_channels = distinct(concat(
    var.monitoring_notification_channel_ids,
    google_monitoring_notification_channel.infrastructure_email[*].name,
  ))
  # Cloud Monitoring REFUSES an alert-policy filter that names a logs-based
  # metric without also restricting resource.type. Measured, not read: the
  # 2026-08-04 veyviz-staging Foundation apply failed with
  #   "must specify a restriction on \"resource.type\" in the filter".
  #
  # A logs-based metric inherits the monitored resource of the entries it counts,
  # so this has to track mongodb_backup_default_log_filter above and is derived
  # from the same mode flag rather than written out twice. Snapshot mode counts
  # gce_disk audit entries -- and asserts that resource type in its own filter,
  # so that half is self-proving. The gkebackup API writes its audit entries
  # against audited_resource.
  #
  # If var.mongodb_backup_log_filter is ever overridden with a filter over some
  # other resource, this stops matching and the alarm silently counts nothing.
  # Give it its own variable at that point; there is no such override today.
  mongodb_backup_metric_resource_type = local.mongodb_gke_backup_mode ? "audited_resource" : "gce_disk"
  mongodb_backup_alert_created        = var.mongodb_backup_alert_enabled && (local.mongodb_snapshot_enabled || local.mongodb_gke_backup_mode)

  # Every API a from-scratch rebuild has to turn on itself. An API that is only
  # ever enabled by hand is a rebuild that fails on the first call.
  #
  # cloudtrace: every tenant profile grants operations-ledger
  # roles/cloudtrace.agent (workload_project_iam_roles), and
  # tools/architecture/phase-12l-runtime-observability-proof.mjs reads
  # cloudtrace.googleapis.com. Granted since the profiles were written, declared
  # here only from 2026-08-14 - live it was on, enabled out of band.
  #
  # firebase/fcm/firebaseinstallations: the Android app ai.veyviz.mobile.v1 and
  # the eas-fcm-push sender that pushes to it live in this project (see
  # firebase-push-identity.tf at the envs/prod root and section 1 of
  # docs/operations/out-of-band-infrastructure-record.md). Push is dead without
  # these three, and none of them was declared anywhere before 2026-08-14.
  required_services = toset(concat([
    "artifactregistry.googleapis.com",
    "certificatemanager.googleapis.com",
    "cloudbuild.googleapis.com",
    "cloudkms.googleapis.com",
    "cloudtrace.googleapis.com",
    "containeranalysis.googleapis.com",
    "compute.googleapis.com",
    "container.googleapis.com",
    "fcm.googleapis.com",
    "firebase.googleapis.com",
    "firebaseinstallations.googleapis.com",
    "iam.googleapis.com",
    "logging.googleapis.com",
    "monitoring.googleapis.com",
    "redis.googleapis.com",
    "secretmanager.googleapis.com",
    "servicenetworking.googleapis.com",
    "sqladmin.googleapis.com",
    "storage.googleapis.com",
  ], local.mongodb_gke_backup_mode ? ["gkebackup.googleapis.com"] : []))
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

resource "google_compute_address" "shared_media" {
  count = local.fixed_four_ip_private_cost_cell ? 1 : 0

  project      = var.gcp_project_id
  name         = "${var.gcp_project_id}-shared-media-ip"
  region       = var.region
  address_type = "EXTERNAL"
  network_tier = "PREMIUM"
  description  = "Shared regional IPv4 for Veyviz RTSPS, MQTTS, STUN and TURN ingress."

  depends_on = [time_sleep.api_propagation]
}

resource "google_compute_address" "cloud_nat" {
  count = local.fixed_four_ip_private_cost_cell ? 1 : 0

  project      = var.gcp_project_id
  name         = "${var.gcp_project_id}-nat-ip"
  region       = var.region
  address_type = "EXTERNAL"
  network_tier = "PREMIUM"
  description  = "Manual-only Cloud NAT IPv4 for small explicit outbound dependencies."

  depends_on = [time_sleep.api_propagation]
}

resource "google_compute_router_nat" "nat" {
  count = var.create_network && var.create_cloud_nat ? 1 : 0

  name                               = local.nat_gateway_name
  project                            = var.gcp_project_id
  region                             = var.region
  router                             = google_compute_router.nat[0].name
  nat_ip_allocate_option             = local.fixed_four_ip_private_cost_cell ? "MANUAL_ONLY" : "AUTO_ONLY"
  nat_ips                            = local.fixed_four_ip_private_cost_cell ? google_compute_address.cloud_nat[*].self_link : null
  source_subnetwork_ip_ranges_to_nat = "ALL_SUBNETWORKS_ALL_IP_RANGES"

  # null is the same as omitting the argument, so an unset variable leaves this
  # Optional + Computed field on whatever the live NAT already reports.
  enable_endpoint_independent_mapping = var.nat_endpoint_independent_mapping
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

  # T4-7. This repository previously carried two cleanup policies set out of band
  # and declared nowhere: "delete-old" (DELETE, tagState ANY, olderThan 172800s)
  # and "recent-versions-retain" (KEEP, keepCount 2). That pair deleted an image
  # the deploy had pushed 40 minutes earlier and the run failed with
  # MANIFEST_UNKNOWN on asia-south1-docker.pkg.dev/.../mediamtx@sha256:dabf100a.
  #
  # Why it deleted a live image: mirrored third-party images are byte-identical
  # every run, so Artifact Registry dedupes them and their createTime NEVER
  # refreshes - a mirror pushed today can already be older than 48h. Meanwhile
  # the deploy's own signing step writes NEWER versions (attestation, signature,
  # SBOM) into the same package, which took both keepCount=2 protected slots and
  # let the image itself fall through to a tagState ANY delete.
  #
  # The repository was repaired by hand through the REST API; declaring the
  # repaired shape here is what stops the next apply from silently restoring the
  # broken one. Two rules carry the fix and neither is cosmetic:
  #   - the DELETE policy is tagState UNTAGGED, so no policy here can ever reach
  #     a TAGGED image - a deploy tags every image it intends to use;
  #   - keepCount is 5, above the 3 signing artifacts one run adds per package,
  #     so the signing artifacts can no longer crowd the image out.
  # tools/deploy/terraform-artifact-registry-cleanup.test.mjs enforces the first
  # rule against whatever is declared here, by rule and not by literal.
  cleanup_policies {
    id     = "delete-untagged"
    action = "DELETE"

    condition {
      tag_state  = "UNTAGGED"
      older_than = "172800s"
    }
  }

  cleanup_policies {
    id     = "recent-versions-retain"
    action = "KEEP"

    most_recent_versions {
      keep_count = 5
    }
  }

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
  provider = google-beta
  count    = var.create_cluster ? 1 : 0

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
  #
  # EXPECT A CLUSTER REPLACEMENT HERE. This is the dangerous one. Flipping an environment
  # from enable_private_nodes = false to true takes this resource from ZERO
  # private_cluster_config blocks to one, and in hashicorp/google v6.50.0 - the version
  # this repo resolves - the nested field is declared:
  #
  #   "enable_private_nodes": { Type: schema.TypeBool, Optional: true, ForceNew: true,
  #                             DiffSuppressFunc: containerClusterPrivateClusterConfigSuppress }
  #
  # ForceNew means a surviving diff on that field REPLACES the cluster, and a replacement
  # of a live cluster is a destroy. An earlier commit message on this file called the
  # in-place behaviour "Measured"; it was not measured, that wording is withdrawn, and
  # provider source now points the other way.
  #
  # NOT settled, and it is the only thing standing between "likely" and "certain": the
  # field also carries a DiffSuppressFunc, and that function's body could not be read from
  # this lane (the provider source file truncates before it). If it suppresses the
  # false -> true transition the flip is a no-op instead; if it does not, ForceNew fires.
  # Either way the real plan decides, and the gate below refuses the destructive answer.
  #
  # Read the action list Terraform itself emits before any apply:
  #   terraform -chdir=deploy/terraform/envs/prod plan -var-file=<env tfvars> -out=x.tfplan
  #   terraform -chdir=deploy/terraform/envs/prod show -json x.tfplan \
  #     | jq '.resource_changes[] | select(.type=="google_container_cluster") | .change.actions'
  # ["update"] or ["no-op"] is safe. Anything containing "delete" is a rebuild and must not
  # be applied from here - tools/deploy/validate-fixed-four-ip-invariants.mjs now refuses
  # to emit an approval digest for such a plan, on every phase and every environment. Do
  # the flip out of band instead (per node pool AND on the cluster) and reconcile with
  # `terraform apply -refresh-only`, so the config change lands without Terraform ever
  # performing the replacement. Full note:
  # docs/platform/multi-tenant-provisioning/delivery/contract-requests/l11-3.md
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

    dynamic "rotation_config" {
      for_each = var.enable_secret_manager_rotation ? [true] : []
      content {
        enabled           = true
        rotation_interval = "120s"
      }
    }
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

  # private_cluster_config is intentionally managed. The fixed-four-IP profile changes
  # public nodes to private nodes, and ignoring the whole block makes that change a
  # silent no-op while still creating a billed Cloud NAT gateway.
  #
  # master_ipv4_cidr_block alone stays ignored, and that is deliberate rather than
  # leftover. It is ForceNew on google_container_cluster; PRODUCTION
  # (veyviz-product.premium-shared-cost.tfvars.json) sets neither enable_private_nodes
  # nor master_ipv4_cidr_block, so it inherits the true/172.16.0.0-28 defaults, and this
  # module is shared with production. Nobody has read the live control-plane range out of
  # the production cluster. If it differs from the default by so much as one bit, dropping
  # this entry turns the next production plan into a cluster replacement - the exact
  # accident this narrowing exists to prevent. Ignoring one leaf does NOT ignore the
  # block's presence or enable_private_nodes, so the staging flip still plans.
  # Remove this entry only after a read-only production plan proves the live value.
  lifecycle {
    ignore_changes = [
      datapath_provider,
      ip_allocation_policy,
      initial_node_count,
      node_config,
      node_pool,
      private_cluster_config[0].master_ipv4_cidr_block,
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

  # THIS is what actually makes a node private, and it was missing.
  #
  # On GKE Standard, the cluster-level private_cluster_config.enable_private_nodes is only
  # the DEFAULT APPLIED TO NEW node pools. It does not reach into a pool that already
  # exists. Setting it at cluster level alone therefore produces a green plan and a green
  # gate while every running node keeps its public IPv4 - and Cloud NAT is created and
  # billed beside them, carrying nothing. Both costs, neither outcome. That is the whole
  # fixed-four-IP claim: the cost reduction, the exposure boundary and the four-address
  # inventory all rest on nodes having no external address.
  #
  # How this plans, read out of provider source rather than assumed. In
  # hashicorp/google v6.50.0 (the version this repo resolves), node pool
  # network_config.enable_private_nodes is Optional + Computed and is NOT ForceNew, and no
  # CustomizeDiff touches it. nodePoolUpdate handles it in place with a GKE
  # UpdateNodePool call, so Terraform plans ["update"], not a pool replacement.
  #
  # That is not the same as "no disruption". GKE strips a node's external IP by recreating
  # the node, so the update triggers a rolling node-pool upgrade underneath a plan that
  # reads as a harmless in-place change. Workloads move. Announce it before the apply, not
  # during it, and read the real plan first -
  # docs/platform/multi-tenant-provisioning/delivery/contract-requests/l11-3.md section 1
  # carries the exact read-only command and the acceptance rule.
  #
  # The CLUSTER-level field is the opposite and far more dangerous:
  # private_cluster_config.0.enable_private_nodes IS ForceNew on google_container_cluster
  # in the same provider version. See the cluster resource above.
  network_config {
    enable_private_nodes = var.enable_private_nodes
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
  count = local.mongodb_snapshot_enabled ? 1 : 0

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

# Attaches the schedule to every disk it is meant to cover:
#   - the Terraform-owned named disk below (mongodb_data_disk_enabled), and
#   - retrofitted CSI pvc-<uuid> disks named in mongodb_snapshot_disk_names,
#     which is how veyviz-product's live disk gets covered without moving data.
#
# The disk name is known at plan time in both cases, so this needs no manual step
# and lands in the same apply that creates the disk. The GA google provider does
# not expose resource_policies on google_compute_disk (it is google-beta only),
# so the attachment is a separate resource rather than a disk argument. Same
# apply, one extra API call, no chicken and egg.
resource "google_compute_disk_resource_policy_attachment" "mongodb_snapshot" {
  for_each = local.mongodb_snapshot_enabled ? toset(local.mongodb_backup_disk_names) : toset([])

  name    = google_compute_resource_policy.mongodb_snapshot[0].name
  disk    = each.key
  project = var.gcp_project_id
  zone    = local.mongodb_disk_zone

  depends_on = [google_compute_disk.mongodb_data]
}

# Option A, the default: Terraform owns the MongoDB data disk by name.
#
# The pd.csi.storage.gke.io driver names a dynamically provisioned disk
# pvc-<uuid> at bind time, so Terraform can never name it at plan time and the
# snapshot schedule above had nothing to attach to. Creating the disk here gives
# it a deterministic name, so the attachment above runs on the first apply.
#
# The MongoDB StatefulSet adopts this disk through a statically provisioned
# PersistentVolume with claimRef - see mongodb.adoptDisk in
# deploy/helm/veyviz-hub/values.yaml. Both sides must be switched on together.
#
# prevent_destroy: this disk is every alert, camera, site, topology setting,
# recording, report, user and legal record in the product. Terraform must never
# be able to remove it, including by flipping mongodb_data_disk_enabled back to
# false - that plan will fail rather than delete, which is the intent.
resource "google_compute_disk" "mongodb_data" {
  count = var.mongodb_data_disk_enabled ? 1 : 0

  name        = local.mongodb_data_disk_name
  project     = var.gcp_project_id
  zone        = local.mongodb_disk_zone
  type        = var.mongodb_data_disk_type
  size        = var.mongodb_data_disk_size_gb
  description = "Veyviz MongoDB data disk, adopted by the mongodb StatefulSet through a static PersistentVolume."
  labels      = merge(local.common_labels, { component = "mongodb" })

  lifecycle {
    prevent_destroy = true

    precondition {
      condition     = local.mongodb_disk_zone != null
      error_message = "mongodb_data_disk_enabled requires a zone: set mongodb_snapshot_disk_zone (a regional cluster_location cannot host a zonal persistent disk)."
    }
  }

  depends_on = [time_sleep.api_propagation]
}

# Option B, opt-in: Backup for GKE. Mutually exclusive with Option A's snapshot
# schedule by construction - google_compute_resource_policy.mongodb_snapshot is
# only created when mongodb_backup_mode = "snapshot".
#
# Switching mongodb_backup_mode from "snapshot" to "gke-backup" DESTROYS the
# snapshot resource policy and detaches it from the disk. Existing snapshots are
# kept (on_source_disk_delete = KEEP_AUTO_SNAPSHOTS covers disk deletion, and
# deleting a schedule never deletes snapshots it already took), but no NEW
# snapshots are taken from that moment on, and the first GKE backup does not
# exist until the plan's cron next fires. No data is deleted either way; the gap
# is in coverage, not in the database. Switch back the same way.
resource "google_gke_backup_backup_plan" "mongodb" {
  count = local.mongodb_gke_backup_mode ? 1 : 0

  name     = "${var.cluster_name}-mongodb"
  project  = var.gcp_project_id
  location = var.region
  cluster  = local.mongodb_cluster_id
  labels   = merge(local.common_labels, { component = "mongodb" })

  backup_schedule {
    cron_schedule = var.mongodb_gke_backup_cron
    paused        = false
  }

  retention_policy {
    backup_delete_lock_days = var.mongodb_gke_backup_delete_lock_days
    backup_retain_days      = var.mongodb_gke_backup_retain_days
  }

  backup_config {
    include_volume_data = true
    include_secrets     = true

    all_namespaces = length(var.mongodb_gke_backup_namespaces) == 0 ? true : null

    dynamic "selected_namespaces" {
      for_each = length(var.mongodb_gke_backup_namespaces) == 0 ? [] : [1]

      content {
        namespaces = var.mongodb_gke_backup_namespaces
      }
    }
  }

  depends_on = [time_sleep.api_propagation]
}

# The alarm. This work exists because a nightly archive was effectively empty for
# twelve days and a human found it by reading logs. There is no Cloud Monitoring
# metric for "age of newest snapshot" and none for "last GKE backup succeeded",
# so the only signal that detects SILENCE rather than an explicit failure is a
# log-based counter over the backup-creation audit log, alerted on absence.
#
# The condition is a threshold on a 24h rolling count with
# evaluation_missing_data = EVALUATION_MISSING_DATA_ACTIVE, deliberately not a
# plain failure alert: a job that never runs emits no failure, so a
# failure-triggered alert would have stayed quiet through exactly the incident
# this replaces.
resource "google_monitoring_notification_channel" "infrastructure_email" {
  count = var.monitoring_notification_email == null ? 0 : 1

  project      = var.gcp_project_id
  display_name = "Veyviz ${var.environment} infrastructure alerts"
  type         = "email"

  labels = {
    email_address = var.monitoring_notification_email
  }

  description = "Infrastructure alerts for ${var.cluster_name} (backups and Cloud NAT). Not the product alert path - intrusion, crowd and fire alerts are delivered by the alerts service to tenant recipients."

  depends_on = [time_sleep.api_propagation]
}

# An alert nobody receives is the failure this whole block exists to stop, so it
# stays visible instead of passing quietly. A check block warns on every plan and
# apply rather than erroring, because an environment that already has the alert
# and no channel must still be able to run Terraform to fix it.
check "mongodb_backup_alert_reaches_someone" {
  assert {
    condition = (
      !local.mongodb_backup_alert_created ||
      var.monitoring_notification_email != null ||
      length(var.monitoring_notification_channel_ids) > 0
    )
    error_message = "The MongoDB backup-stopped alert for ${var.cluster_name} has no notification channel: set monitoring_notification_email (or monitoring_notification_channel_ids). Until then it only opens an incident in the Cloud Monitoring console and wakes nobody, which is how a nightly archive stayed empty for twelve days."
  }
}

resource "google_logging_metric" "mongodb_backup_succeeded" {
  count = local.mongodb_backup_alert_created ? 1 : 0

  name    = "${var.cluster_name}-mongodb-backup-succeeded"
  project = var.gcp_project_id
  filter  = coalesce(var.mongodb_backup_log_filter, local.mongodb_backup_default_log_filter)

  description = "One entry per successful MongoDB ${var.mongodb_backup_mode} backup. Absence of this metric is the backup-stopped alarm."

  metric_descriptor {
    metric_kind = "DELTA"
    value_type  = "INT64"
    unit        = "1"
  }

  depends_on = [time_sleep.api_propagation]
}

resource "google_monitoring_alert_policy" "mongodb_backup_stalled" {
  count = local.mongodb_backup_alert_created ? 1 : 0

  project      = var.gcp_project_id
  display_name = "${var.cluster_name} MongoDB backups have stopped"
  combiner     = "OR"
  enabled      = true

  conditions {
    display_name = "No MongoDB ${var.mongodb_backup_mode} backup in the last 24h"

    condition_threshold {
      filter = join(" AND ", [
        "metric.type=\"logging.googleapis.com/user/${google_logging_metric.mongodb_backup_succeeded[0].name}\"",
        "resource.type=\"${local.mongodb_backup_metric_resource_type}\"",
      ])
      comparison      = "COMPARISON_LT"
      threshold_value = 1
      duration        = "${var.mongodb_backup_alert_grace_hours * 3600}s"

      aggregations {
        alignment_period     = "86400s"
        per_series_aligner   = "ALIGN_COUNT"
        cross_series_reducer = "REDUCE_SUM"
      }

      trigger {
        count = 1
      }

      # The point of the whole policy: fire when the metric stops producing data
      # at all, not only when it produces a zero.
      evaluation_missing_data = "EVALUATION_MISSING_DATA_ACTIVE"
    }
  }

  notification_channels = local.monitoring_notification_channels

  alert_strategy {
    auto_close = "604800s"
  }

  documentation {
    mime_type = "text/markdown"
    content   = <<-EOT
      No successful MongoDB ${var.mongodb_backup_mode} backup has been recorded for ${var.cluster_name} in the last 24 hours.

      MongoDB is a single-replica StatefulSet on one persistent disk holding every
      alert, camera, site, topology setting, recording, report, user and legal
      record. While this alert is open the product has no recent block-level
      recovery point.

      Check: `gcloud compute snapshots list --filter="sourceDisk~${local.mongodb_data_disk_name}"`
      for snapshot mode, or `gcloud beta container backup-restore backups list
      --backup-plan=${var.cluster_name}-mongodb --location=${var.region}` for gke-backup mode.
    EOT
  }

  depends_on = [time_sleep.api_propagation]
}

resource "google_monitoring_alert_policy" "nat_allocation_failed" {
  count = local.fixed_four_ip_private_cost_cell ? 1 : 0

  project      = var.gcp_project_id
  display_name = "${var.cluster_name} Cloud NAT allocation failed"
  combiner     = "OR"
  enabled      = true

  conditions {
    display_name = "Cloud NAT cannot allocate an address"

    condition_threshold {
      # Keep resource.type beside metric.type. Cloud Monitoring rejects
      # log-derived metric filters without it; using the same fail-closed shape
      # for this native NAT metric also prevents unrelated resources matching.
      filter = join(" AND ", [
        format("%s=%q", "metric.type", "router.googleapis.com/nat/nat_allocation_failed"),
        format("%s=%q", "resource.type", "nat_gateway"),
        format("resource.label.%q=%q", "gateway_name", local.nat_gateway_name),
      ])
      comparison      = "COMPARISON_GT"
      threshold_value = 0
      duration        = "0s"

      aggregations {
        alignment_period     = "60s"
        per_series_aligner   = "ALIGN_FRACTION_TRUE"
        cross_series_reducer = "REDUCE_MAX"
      }

      trigger {
        count = 1
      }
    }
  }

  notification_channels = local.monitoring_notification_channels

  alert_strategy {
    auto_close = "86400s"
  }

  documentation {
    mime_type = "text/markdown"
    content   = "The manual-only Cloud NAT gateway ${local.nat_gateway_name} cannot allocate its pinned address. Do not switch to AUTO_ONLY; inspect port pressure and the reserved ${var.gcp_project_id}-nat-ip address."
  }

  depends_on = [time_sleep.api_propagation]
}

resource "google_monitoring_alert_policy" "nat_abnormal_bytes" {
  count = local.fixed_four_ip_private_cost_cell ? 1 : 0

  project      = var.gcp_project_id
  display_name = "${var.cluster_name} Cloud NAT bytes exceed housekeeping envelope"
  combiner     = "OR"
  enabled      = true

  dynamic "conditions" {
    for_each = toset(["received", "sent"])

    content {
      display_name = "Cloud NAT ${conditions.value} bytes exceed 10 GiB/day"

      condition_threshold {
        filter = join(" AND ", [
          format(
            "%s=%q",
            "metric.type",
            "router.googleapis.com/nat/${conditions.value}_bytes_count",
          ),
          format("%s=%q", "resource.type", "nat_gateway"),
          format("resource.label.%q=%q", "gateway_name", local.nat_gateway_name),
        ])
        comparison      = "COMPARISON_GT"
        threshold_value = local.nat_abnormal_bytes_per_day
        duration        = "0s"

        aggregations {
          alignment_period     = "86400s"
          per_series_aligner   = "ALIGN_SUM"
          cross_series_reducer = "REDUCE_SUM"
        }

        trigger {
          count = 1
        }
      }
    }
  }

  notification_channels = local.monitoring_notification_channels

  alert_strategy {
    auto_close = "604800s"
  }

  documentation {
    mime_type = "text/markdown"
    content   = "Cloud NAT is for small outbound dependencies only. RTSPS, MQTTS, viewer media and AI HD must use the shared media IP, direct WebRTC/TURN, or the tailnet path. Either direction above 10 GiB/day is abnormal and threatens the USD 200/month cost cell."
  }

  depends_on = [time_sleep.api_propagation]
}

output "shared_media_ip_name" {
  description = "Named regional shared media IPv4 consumed by the Pack B Helm runtime contract."
  value       = local.fixed_four_ip_private_cost_cell ? google_compute_address.shared_media[0].name : null
}

output "shared_media_ip_address" {
  description = "Regional shared media IPv4 consumed by the Pack B Helm runtime contract."
  value       = local.fixed_four_ip_private_cost_cell ? google_compute_address.shared_media[0].address : null
}

output "cloud_nat_ip_name" {
  description = "Named regional manual-only Cloud NAT IPv4."
  value       = local.fixed_four_ip_private_cost_cell ? google_compute_address.cloud_nat[0].name : null
}

output "cloud_nat_ip_address" {
  description = "Regional manual-only Cloud NAT IPv4."
  value       = local.fixed_four_ip_private_cost_cell ? google_compute_address.cloud_nat[0].address : null
}
