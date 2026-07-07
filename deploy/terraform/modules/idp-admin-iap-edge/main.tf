locals {
  resource_prefix = startswith(var.tenant_id, "${var.name_prefix}-") ? var.tenant_id : "${var.name_prefix}-${var.tenant_id}"
  ip_is_address   = can(regex("^([0-9]{1,3}\\.){3}[0-9]{1,3}$", var.ip_name_or_address))
  ip_address      = var.create_global_ip ? google_compute_global_address.idp_admin[0].address : (local.ip_is_address ? var.ip_name_or_address : data.google_compute_global_address.idp_admin["selected"].address)
  certificate_map = "//certificatemanager.googleapis.com/projects/${var.gcp_project_id}/locations/global/certificateMaps/${google_certificate_manager_certificate_map.idp_admin.name}"

  common_labels = {
    app         = "veyviz-hub"
    environment = var.environment
    tenant      = var.tenant_id
    isolation   = var.tenant_isolation_tier
  }

  required_services = toset([
    "certificatemanager.googleapis.com",
    "compute.googleapis.com",
    "iap.googleapis.com",
  ])
}

resource "google_project_service" "required" {
  for_each = local.required_services

  project            = var.gcp_project_id
  service            = each.key
  disable_on_destroy = false
}

resource "google_compute_global_address" "idp_admin" {
  count = var.create_global_ip ? 1 : 0

  project      = var.gcp_project_id
  name         = var.ip_name_or_address
  address_type = "EXTERNAL"
  ip_version   = "IPV4"
  description  = "Global static IPv4 address for the Veyviz IAP-protected Keycloak admin edge."
}

data "google_compute_global_address" "idp_admin" {
  for_each = !var.create_global_ip && !local.ip_is_address ? { selected = var.ip_name_or_address } : {}

  name    = each.value
  project = var.gcp_project_id
}

data "google_compute_network_endpoint_group" "keycloak" {
  for_each = toset(var.backend_neg_zones)

  name    = var.backend_neg_name
  project = var.gcp_project_id
  zone    = each.value
}

resource "google_certificate_manager_certificate" "idp_admin" {
  name        = "${local.resource_prefix}-idp-admin"
  project     = var.gcp_project_id
  location    = "global"
  description = "Managed certificate for ${join(", ", var.domains)}."
  labels      = local.common_labels

  managed {
    domains = var.domains
  }

  depends_on = [google_project_service.required]
}

resource "google_certificate_manager_certificate_map" "idp_admin" {
  name        = "${local.resource_prefix}-idp-admin"
  project     = var.gcp_project_id
  description = "Certificate map for ${join(", ", var.domains)}."
  labels      = local.common_labels

  depends_on = [google_project_service.required]
}

resource "google_certificate_manager_certificate_map_entry" "idp_admin" {
  for_each = toset(var.domains)

  name         = substr("${local.resource_prefix}-${replace(each.value, ".", "-")}", 0, 63)
  project      = var.gcp_project_id
  map          = google_certificate_manager_certificate_map.idp_admin.name
  certificates = [google_certificate_manager_certificate.idp_admin.id]
  hostname     = each.value
}

resource "google_compute_health_check" "keycloak" {
  name    = "${local.resource_prefix}-idp-admin-keycloak"
  project = var.gcp_project_id

  http_health_check {
    port         = 8080
    request_path = var.keycloak_health_check_path
  }

  timeout_sec         = 5
  check_interval_sec  = 10
  healthy_threshold   = 2
  unhealthy_threshold = 3

  depends_on = [google_project_service.required]
}

resource "google_compute_backend_service" "keycloak_iap" {
  name                            = substr("${local.resource_prefix}-idp-admin-keycloak-iap", 0, 63)
  project                         = var.gcp_project_id
  description                     = "IAP-protected Keycloak admin backend for idp-admin."
  protocol                        = "HTTP"
  port_name                       = "http"
  load_balancing_scheme           = "EXTERNAL_MANAGED"
  timeout_sec                     = 30
  health_checks                   = [google_compute_health_check.keycloak.self_link]
  connection_draining_timeout_sec = 30

  iap {
    enabled              = true
    oauth2_client_id     = var.iap_oauth2_client_id == "" ? " " : var.iap_oauth2_client_id
    oauth2_client_secret = var.iap_oauth2_client_secret == "" ? " " : var.iap_oauth2_client_secret
  }

  dynamic "backend" {
    for_each = var.backend_neg_zones

    content {
      group                 = data.google_compute_network_endpoint_group.keycloak[backend.value].self_link
      balancing_mode        = "RATE"
      max_rate_per_endpoint = var.backend_max_rate_per_endpoint
    }
  }

  log_config {
    enable      = true
    sample_rate = 1
  }

  depends_on = [google_project_service.required]
}

resource "google_iap_web_backend_service_iam_member" "accessors" {
  for_each = toset(var.iap_members)

  project             = var.gcp_project_id
  web_backend_service = google_compute_backend_service.keycloak_iap.name
  role                = "roles/iap.httpsResourceAccessor"
  member              = each.value

  depends_on = [google_project_service.required]
}

resource "google_compute_url_map" "idp_admin" {
  name        = "${local.resource_prefix}-idp-admin"
  project     = var.gcp_project_id
  description = "IAP-protected Keycloak admin URL map."

  default_service = google_compute_backend_service.keycloak_iap.self_link

  dynamic "host_rule" {
    for_each = length(var.domains) > 0 ? [1] : []
    content {
      hosts        = var.domains
      path_matcher = "idp-admin"
    }
  }

  path_matcher {
    name            = "idp-admin"
    default_service = google_compute_backend_service.keycloak_iap.self_link
  }

  lifecycle {
    precondition {
      condition     = length(var.iap_members) > 0
      error_message = "idp-admin IAP requires at least one iap_members entry."
    }
  }

  depends_on = [google_project_service.required]
}

resource "google_compute_target_https_proxy" "idp_admin" {
  name            = "${local.resource_prefix}-idp-admin"
  project         = var.gcp_project_id
  description     = "HTTPS proxy for IAP-protected Keycloak admin."
  url_map         = google_compute_url_map.idp_admin.self_link
  certificate_map = local.certificate_map

  depends_on = [google_certificate_manager_certificate_map_entry.idp_admin]
}

resource "google_compute_global_forwarding_rule" "idp_admin" {
  name                  = "${local.resource_prefix}-idp-admin-https"
  project               = var.gcp_project_id
  description           = "Global HTTPS forwarding rule for IAP-protected Keycloak admin."
  ip_address            = local.ip_address
  ip_protocol           = "TCP"
  load_balancing_scheme = "EXTERNAL_MANAGED"
  network_tier          = "PREMIUM"
  port_range            = "443"
  target                = google_compute_target_https_proxy.idp_admin.self_link
}

resource "google_compute_firewall" "lb_to_keycloak_neg" {
  name        = "${local.resource_prefix}-idp-admin-lb-to-neg"
  project     = var.gcp_project_id
  network     = var.network
  description = "Allow Google external HTTPS load balancer health/proxy ranges to Keycloak admin NEG endpoints."
  direction   = "INGRESS"
  priority    = 1000

  source_ranges      = var.google_lb_source_ranges
  destination_ranges = var.backend_destination_ranges

  allow {
    protocol = "tcp"
    ports    = ["8080"]
  }

  depends_on = [google_project_service.required]
}