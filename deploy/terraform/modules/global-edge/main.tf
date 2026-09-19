locals {
  resource_prefix = startswith(var.tenant_id, "${var.name_prefix}-") ? var.tenant_id : "${var.name_prefix}-${var.tenant_id}"

  common_labels = {
    app         = "veyviz-hub"
    environment = var.environment
    tenant      = var.tenant_id
    isolation   = var.tenant_isolation_tier
  }

  browser_admin_ip_is_address = can(regex("^([0-9]{1,3}\\.){3}[0-9]{1,3}$", var.browser_admin_ip_name_or_address))
  ingest_ip_is_address        = can(regex("^([0-9]{1,3}\\.){3}[0-9]{1,3}$", var.ingest_ip_name_or_address))

  browser_admin_ip_address      = var.enable_browser_admin_edge ? (local.browser_admin_ip_is_address ? var.browser_admin_ip_name_or_address : data.google_compute_global_address.browser_admin["selected"].address) : null
  ingest_ip_address             = var.enable_ingest_edge ? (var.create_ingest_global_ip ? google_compute_global_address.ingest[0].address : (local.ingest_ip_is_address ? var.ingest_ip_name_or_address : data.google_compute_global_address.ingest["selected"].address)) : null
  browser_admin_certificate_map = var.enable_browser_admin_edge ? "//certificatemanager.googleapis.com/projects/${var.gcp_project_id}/locations/global/certificateMaps/${google_certificate_manager_certificate_map.browser_admin[0].name}" : null
  ingest_certificate_map        = var.enable_ingest_edge ? "//certificatemanager.googleapis.com/projects/${var.gcp_project_id}/locations/global/certificateMaps/${google_certificate_manager_certificate_map.ingest[0].name}" : null
  # The project number must stay KNOWN AT PLAN TIME. This module carries a
  # module-level depends_on, so every data source inside it is deferred to apply
  # whenever the module has any pending change at all -- and `data.google_project`
  # is no exception. A deferred read makes this string unknown, which marks
  # mtls_policy.client_validation_trust_config as "forces replacement" on the
  # ingest ServerTlsPolicy even though the trust config is not changing. GCP then
  # refuses the destroy because the ingest target proxy still references the
  # policy, and the whole apply dies before it reaches anything else. Measured on
  # 2026-08-10: that is what stopped the browser front door being created.
  # The root module reads the project number outside this module's depends_on and
  # passes it in, so it is known at plan time. The data source stays as a fallback
  # for callers that do not supply it.
  ingest_project_number                                    = var.gcp_project_number != null ? var.gcp_project_number : data.google_project.current.number
  ingest_trust_config_id                                   = var.enable_ingest_edge ? "projects/${local.ingest_project_number}/locations/global/trustConfigs/${google_certificate_manager_trust_config.ingest[0].name}" : null
  attach_legacy_browser_admin_certificate                  = var.attach_legacy_browser_admin_certificate == null ? var.retain_legacy_browser_admin_certificate : var.attach_legacy_browser_admin_certificate
  requested_browser_admin_attached_certificate_generations = var.browser_admin_attached_certificate_generations == null ? var.browser_admin_certificate_generations : var.browser_admin_attached_certificate_generations
  browser_admin_attached_certificate_generations = setintersection(
    local.requested_browser_admin_attached_certificate_generations,
    var.browser_admin_certificate_generations,
  )
  idp_admin_iap_enabled         = var.enable_browser_admin_edge && var.idp_admin_access_mode == "iap"
  idp_admin_cloud_armor_enabled = var.enable_browser_admin_edge && var.idp_admin_access_mode == "cloud-armor"
  idp_admin_backend_key         = local.idp_admin_iap_enabled ? "browser-keycloak-admin-iap" : (local.idp_admin_cloud_armor_enabled && var.cloud_armor_enabled && length(var.idp_admin_allowed_cidrs) > 0 ? "browser-keycloak" : "browser-api-core")
  health_check_prefix           = var.enable_browser_admin_edge ? local.resource_prefix : "${local.resource_prefix}-ingest"

  required_services = toset(compact([
    "certificatemanager.googleapis.com",
    "compute.googleapis.com",
    "networksecurity.googleapis.com",
    local.idp_admin_iap_enabled ? "iap.googleapis.com" : "",
    var.dns_managed_zone == null ? "" : "dns.googleapis.com",
  ]))

  browser_service_backends = var.enable_browser_admin_edge ? {
    web = {
      neg_name        = lookup(var.backend_neg_names, "web", "veyviz-prod-web")
      port            = 3000
      health_protocol = "HTTP"
      health_path     = "/en/login"
    }
    keycloak = {
      neg_name        = lookup(var.backend_neg_names, "keycloak", "veyviz-prod-keycloak")
      port            = 8080
      health_protocol = "HTTP"
      # Keycloak 26 serves its management health endpoints on its management
      # interface, not on the public HTTP listener behind this NEG.  Probe the
      # public master-realm document instead: it is available only after the
      # Keycloak application and database are ready, and is reachable on 8080.
      health_path     = "/keycloak/realms/master"
    }
    api-core = {
      neg_name        = lookup(var.backend_neg_names, "api-core", "veyviz-prod-api-core")
      port            = 3001
      health_protocol = "HTTP"
      health_path     = "/api/healthz"
    }
    api-alerts = {
      neg_name        = lookup(var.backend_neg_names, "api-alerts", "veyviz-prod-api-alerts")
      port            = 3001
      health_protocol = "HTTP"
      health_path     = "/api/healthz"
    }
    signaling = {
      neg_name        = lookup(var.backend_neg_names, "signaling", "veyviz-prod-signaling")
      port            = 5000
      health_protocol = var.signaling_health_check_protocol
      health_path     = var.signaling_health_check_path
    }
    mqtt-bridge = {
      neg_name        = lookup(var.backend_neg_names, "mqtt-bridge", "veyviz-prod-mqtt-bridge")
      port            = 4000
      health_protocol = "HTTP"
      health_path     = var.mqtt_bridge_health_check_path
    }
  } : {}

  ingest_service_backends = var.enable_ingest_edge ? {
    api-core = {
      neg_name        = lookup(var.backend_neg_names, "api-core", "veyviz-prod-api-core")
      port            = 3001
      health_protocol = "HTTP"
      health_path     = "/api/healthz"
    }
    api-alerts = {
      neg_name        = lookup(var.backend_neg_names, "api-alerts", "veyviz-prod-api-alerts")
      port            = 3001
      health_protocol = "HTTP"
      health_path     = "/api/healthz"
    }
  } : {}

  service_backends = merge(local.browser_service_backends, local.ingest_service_backends)

  neg_lookups = {
    for item in flatten([
      for service_key, backend in local.service_backends : [
        for zone in var.backend_neg_zones : {
          key         = "${service_key}:${zone}"
          service_key = service_key
          neg_name    = backend.neg_name
          zone        = zone
        }
      ]
    ]) : item.key => item
  }


  # Backend group is a required TypeSet key. Construct its canonical URL from
  # stable inputs so Terraform does not use a provider-computed self_link while
  # expanding the backend set. The data lookup remains the fail-fast existence
  # check for every declared NEG.
  neg_group_self_links = {
    for key, lookup in local.neg_lookups :
    key => "https://www.googleapis.com/compute/v1/projects/${var.gcp_project_id}/zones/${lookup.zone}/networkEndpointGroups/${lookup.neg_name}"
  }

  browser_backend_services = var.enable_browser_admin_edge ? {
    for service_key in ["web", "keycloak", "api-core", "api-alerts", "signaling", "mqtt-bridge"] :
    "browser-${service_key}" => {
      service_key            = service_key
      name_suffix            = "edge-${service_key}"
      security_policy        = var.cloud_armor_enabled ? google_compute_security_policy.browser_admin[0].self_link : null
      custom_request_headers = service_key == "web" ? ["${var.browser_tenant_header_name}:${var.tenant_id}"] : []
      iap                    = null
    }
  } : {}

  idp_admin_iap_backend_services = local.idp_admin_iap_enabled ? {
    browser-keycloak-admin-iap = {
      service_key            = "keycloak"
      name_suffix            = "edge-keycloak-admin-iap"
      security_policy        = null
      custom_request_headers = []
      iap = {
        enabled              = true
        oauth2_client_id     = var.idp_admin_iap_oauth2_client_id
        oauth2_client_secret = var.idp_admin_iap_oauth2_client_secret
      }
    }
  } : {}

  ingest_verified_client_cert_header_entries = [
    {
      name  = "x-veyviz-ingest-edge-proof"
      value = var.ingest_edge_proof
    },
    {
      name  = "x-machine-ingress-kind"
      value = "service-client"
    },
    {
      name  = "x-client-cert-verified"
      value = "SUCCESS"
    },
    {
      name  = "x-client-cert-der-base64"
      value = "{client_cert_leaf}"
    },
    {
      name  = "x-client-cert-fingerprint"
      value = "{client_cert_sha256_fingerprint}"
    },
    {
      name  = "x-client-cert-subject"
      value = "{client_cert_subject_dn}"
    },
    {
      name  = "x-client-cert-issuer"
      value = "{client_cert_issuer_dn}"
    },
    {
      name  = "x-client-cert-uri-sans"
      value = "{client_cert_uri_sans}"
    },
    {
      name  = "x-client-cert-dnsname-sans"
      value = "{client_cert_dnsname_sans}"
    },
  ]

  ingest_verified_client_cert_headers = [
    for header in local.ingest_verified_client_cert_header_entries :
    "${header.name}:${header.value}"
  ]

  ingest_client_cert_header_names = [
    "x-client-cert-pem",
    "x-client-cert-tenant",
  ]

  ingest_backend_services = var.enable_ingest_edge ? {
    for service_key in ["api-core", "api-alerts"] :
    "ingest-${service_key}" => {
      service_key            = service_key
      name_suffix            = "ingest-${service_key}"
      security_policy        = var.cloud_armor_enabled ? google_compute_security_policy.ingest[0].self_link : null
      custom_request_headers = []
      iap                    = null
    }
  } : {}

  backend_services = merge(local.browser_backend_services, local.idp_admin_iap_backend_services, local.ingest_backend_services)

  idp_admin_host_expr = join(" || ", [
    for host in var.idp_admin_domains :
    "request.headers['host'] == '${host}' || request.headers['host'] == '${host}:443'"
  ])

  idp_admin_allowlist_expr = length(var.idp_admin_allowed_cidrs) == 0 ? "false" : join(" || ", [
    for cidr in var.idp_admin_allowed_cidrs : "inIpRange(origin.ip, '${cidr}')"
  ])

  dns_records = var.dns_managed_zone == null ? {} : merge(
    var.enable_browser_admin_edge ? {
      for host in var.browser_admin_domains :
      host => local.browser_admin_ip_address
    } : {},
    var.enable_ingest_edge ? {
      (var.ingest_domain) = local.ingest_ip_address
    } : {},
  )
}

resource "google_project_service" "required" {
  for_each = local.required_services

  project            = var.gcp_project_id
  service            = each.key
  disable_on_destroy = false
}

data "google_project" "current" {
  project_id = var.gcp_project_id
}

data "google_compute_global_address" "browser_admin" {
  for_each = var.enable_browser_admin_edge && !local.browser_admin_ip_is_address ? { selected = var.browser_admin_ip_name_or_address } : {}

  name    = each.value
  project = var.gcp_project_id
}

resource "google_compute_global_address" "ingest" {
  count = var.enable_ingest_edge && var.create_ingest_global_ip ? 1 : 0

  project      = var.gcp_project_id
  name         = var.ingest_ip_name_or_address
  address_type = "EXTERNAL"
  ip_version   = "IPV4"
  description  = "Global static IPv4 address for the Veyviz strict-mTLS ingest edge."
}

data "google_compute_global_address" "ingest" {
  for_each = var.enable_ingest_edge && !var.create_ingest_global_ip && !local.ingest_ip_is_address ? { selected = var.ingest_ip_name_or_address } : {}

  name    = each.value
  project = var.gcp_project_id
}

data "google_compute_network_endpoint_group" "backend" {
  for_each = local.neg_lookups

  name    = each.value.neg_name
  project = var.gcp_project_id
  zone    = each.value.zone
}

resource "google_certificate_manager_certificate" "browser_admin" {
  count = var.enable_browser_admin_edge && var.retain_legacy_browser_admin_certificate ? 1 : 0

  name        = "${local.resource_prefix}-browser-admin"
  project     = var.gcp_project_id
  location    = "global"
  description = "Managed certificate for ${join(", ", var.browser_admin_domains)}."
  labels      = local.common_labels

  managed {
    domains = var.browser_admin_domains
  }

  depends_on = [google_project_service.required, google_dns_managed_zone.edge]
}

resource "google_certificate_manager_certificate" "browser_admin_rotation" {
  for_each = var.enable_browser_admin_edge ? var.browser_admin_certificate_generations : toset([])

  name        = substr("${local.resource_prefix}-browser-admin-${each.key}", 0, 63)
  project     = var.gcp_project_id
  location    = "global"
  description = "Managed certificate generation ${each.key} for ${join(", ", var.browser_admin_domains)}."
  labels      = local.common_labels

  managed {
    domains = var.browser_admin_domains
  }

  depends_on = [google_project_service.required]
}

resource "google_certificate_manager_certificate" "ingest" {
  count = var.enable_ingest_edge ? 1 : 0

  name        = "${local.resource_prefix}-ingest"
  project     = var.gcp_project_id
  location    = "global"
  description = "Managed certificate for ${var.ingest_domain}."
  labels      = local.common_labels

  managed {
    domains = [var.ingest_domain]
  }

  depends_on = [google_project_service.required]
}

resource "google_certificate_manager_certificate_map" "browser_admin" {
  count = var.enable_browser_admin_edge ? 1 : 0

  name        = "${local.resource_prefix}-browser-admin"
  project     = var.gcp_project_id
  description = "Certificate map for ${join(", ", var.browser_admin_domains)}."
  labels      = local.common_labels

  depends_on = [google_project_service.required]
}

resource "google_certificate_manager_certificate_map_entry" "browser_admin" {
  for_each = var.enable_browser_admin_edge ? toset(var.browser_admin_domains) : toset([])

  name        = substr("${local.resource_prefix}-${replace(each.key, ".", "-")}", 0, 63)
  project     = var.gcp_project_id
  description = "Certificate map entry for ${each.key}."
  map         = google_certificate_manager_certificate_map.browser_admin[0].name
  certificates = concat(
    var.retain_legacy_browser_admin_certificate && local.attach_legacy_browser_admin_certificate ? [google_certificate_manager_certificate.browser_admin[0].id] : [],
    [for generation in sort(tolist(local.browser_admin_attached_certificate_generations)) : google_certificate_manager_certificate.browser_admin_rotation[generation].id],
  )
  hostname = each.key
  labels   = local.common_labels

  lifecycle {
    precondition {
      condition     = !local.attach_legacy_browser_admin_certificate || var.retain_legacy_browser_admin_certificate
      error_message = "The legacy browser/admin certificate cannot be attached after its managed resource is disabled. Detach it in an earlier apply."
    }

    precondition {
      condition     = length(setsubtract(local.requested_browser_admin_attached_certificate_generations, var.browser_admin_certificate_generations)) == 0
      error_message = "Every attached browser/admin certificate generation must remain managed. Detach a generation in an earlier apply before deleting it."
    }

    precondition {
      condition     = (var.retain_legacy_browser_admin_certificate && local.attach_legacy_browser_admin_certificate) || length(local.browser_admin_attached_certificate_generations) > 0
      error_message = "The browser/admin certificate map must retain the legacy certificate or attach at least one replacement generation."
    }
  }
}

resource "google_certificate_manager_certificate_map" "ingest" {
  count = var.enable_ingest_edge ? 1 : 0

  name        = "${local.resource_prefix}-ingest-map"
  project     = var.gcp_project_id
  description = "Certificate map for ${var.ingest_domain}."
  labels      = local.common_labels

  depends_on = [google_project_service.required]
}

resource "google_certificate_manager_certificate_map_entry" "ingest" {
  count = var.enable_ingest_edge ? 1 : 0

  name        = "${local.resource_prefix}-ingest-entry"
  project     = var.gcp_project_id
  description = "Certificate map entry for ${var.ingest_domain}."
  map         = google_certificate_manager_certificate_map.ingest[0].name
  certificates = [
    google_certificate_manager_certificate.ingest[0].id,
  ]
  hostname = var.ingest_domain
  labels   = local.common_labels
}

resource "google_certificate_manager_trust_config" "ingest" {
  count = var.enable_ingest_edge ? 1 : 0

  name        = "${local.resource_prefix}-service-client-mtls"
  project     = var.gcp_project_id
  location    = "global"
  description = "Trust anchors accepted by the strict mTLS ingest edge."
  labels      = local.common_labels

  trust_stores {
    dynamic "trust_anchors" {
      for_each = var.ingest_mtls_trust_anchor_pem_certificates

      content {
        pem_certificate = trust_anchors.value
      }
    }

    dynamic "intermediate_cas" {
      for_each = var.ingest_mtls_intermediate_pem_certificates

      content {
        pem_certificate = intermediate_cas.value
      }
    }
  }

  depends_on = [google_project_service.required]
}

resource "google_network_security_server_tls_policy" "ingest" {
  count = var.enable_ingest_edge ? 1 : 0

  name        = "${local.resource_prefix}-ingest-mtls"
  project     = var.gcp_project_id
  location    = "global"
  description = "QA service-client mTLS policy for hubingest.veyviz.com synthetic 12I proof"
  allow_open  = false

  mtls_policy {
    client_validation_mode         = "REJECT_INVALID"
    client_validation_trust_config = local.ingest_trust_config_id
  }

  depends_on = [google_project_service.required]
}

resource "google_compute_health_check" "backend" {
  for_each = local.service_backends

  name                = substr("${local.health_check_prefix}-${each.key}-hc", 0, 63)
  project             = var.gcp_project_id
  description         = "Global edge health check for ${each.key}."
  check_interval_sec  = 10
  timeout_sec         = 5
  healthy_threshold   = 2
  unhealthy_threshold = 3

  dynamic "http_health_check" {
    for_each = each.value.health_protocol == "HTTP" ? [1] : []

    content {
      port         = each.value.port
      request_path = each.value.health_path
    }
  }

  dynamic "tcp_health_check" {
    for_each = each.value.health_protocol == "TCP" ? [1] : []

    content {
      port = each.value.port
    }
  }

  log_config {
    enable = true
  }

  depends_on = [google_project_service.required]
}

resource "google_compute_security_policy" "browser_admin" {
  count = var.enable_browser_admin_edge && var.cloud_armor_enabled ? 1 : 0

  name        = "${local.resource_prefix}-browser-admin-edge"
  project     = var.gcp_project_id
  description = "Cloud Armor policy for hub and restricted idp-admin browser/admin edge."

  rule {
    priority    = 900
    action      = "throttle"
    description = "Rate limit allowlisted idp-admin clients before explicit host allow."

    match {
      expr {
        expression = "(${local.idp_admin_host_expr}) && (${local.idp_admin_allowlist_expr})"
      }
    }

    rate_limit_options {
      conform_action = "allow"
      exceed_action  = "deny(429)"
      enforce_on_key = "IP"

      rate_limit_threshold {
        count        = var.browser_admin_rate_limit_count
        interval_sec = var.browser_admin_rate_limit_interval_sec
      }
    }
  }

  rule {
    priority    = 1000
    action      = "allow"
    description = "Allow idp-admin only from the configured CIDR allowlist."

    match {
      expr {
        expression = "(${local.idp_admin_host_expr}) && (${local.idp_admin_allowlist_expr})"
      }
    }
  }

  rule {
    priority    = 1001
    action      = "deny(403)"
    description = "Deny idp-admin from all non-allowlisted clients."

    match {
      expr {
        expression = local.idp_admin_host_expr
      }
    }
  }

  rule {
    priority    = 2000
    action      = "throttle"
    description = "Rate limit public browser/admin traffic."

    match {
      expr {
        expression = "!(${local.idp_admin_host_expr})"
      }
    }

    rate_limit_options {
      conform_action = "allow"
      exceed_action  = "deny(429)"
      enforce_on_key = "IP"

      rate_limit_threshold {
        count        = var.browser_admin_rate_limit_count
        interval_sec = var.browser_admin_rate_limit_interval_sec
      }
    }
  }

  rule {
    priority    = 2147483647
    action      = "allow"
    description = "Default allow for hub traffic after edge controls."

    match {
      versioned_expr = "SRC_IPS_V1"

      config {
        src_ip_ranges = ["*"]
      }
    }
  }

  depends_on = [google_project_service.required]
}

resource "google_compute_security_policy" "ingest" {
  count = var.enable_ingest_edge && var.cloud_armor_enabled ? 1 : 0

  name        = "${local.resource_prefix}-ingest-edge"
  project     = var.gcp_project_id
  description = "Cloud Armor rate limiting for strict-mTLS machine ingest edge."

  rule {
    priority    = 1000
    action      = "throttle"
    description = "Rate limit machine ingest traffic. Client identity is enforced by ServerTLSPolicy mTLS."

    match {
      versioned_expr = "SRC_IPS_V1"

      config {
        src_ip_ranges = ["*"]
      }
    }

    rate_limit_options {
      conform_action = "allow"
      exceed_action  = "deny(429)"
      enforce_on_key = "IP"

      rate_limit_threshold {
        count        = var.ingest_rate_limit_count
        interval_sec = var.ingest_rate_limit_interval_sec
      }
    }
  }

  rule {
    priority    = 2147483647
    action      = "allow"
    description = "Default allow after mTLS and rate controls."

    match {
      versioned_expr = "SRC_IPS_V1"

      config {
        src_ip_ranges = ["*"]
      }
    }
  }

  depends_on = [google_project_service.required]
}

resource "google_compute_backend_service" "edge" {
  for_each = local.backend_services

  name                            = substr("${local.resource_prefix}-${each.value.name_suffix}", 0, 63)
  project                         = var.gcp_project_id
  description                     = "Global HTTPS edge backend for ${each.key}. Ingest backends trust only LB-injected client certificate headers."
  protocol                        = "HTTP"
  port_name                       = "http"
  load_balancing_scheme           = "EXTERNAL_MANAGED"
  timeout_sec                     = var.backend_timeout_sec
  health_checks                   = [google_compute_health_check.backend[each.value.service_key].self_link]
  security_policy                 = each.value.security_policy
  custom_request_headers          = each.value.custom_request_headers
  connection_draining_timeout_sec = 30

  dynamic "iap" {
    for_each = each.value.iap == null ? [] : [each.value.iap]

    content {
      enabled = iap.value.enabled

      # Google-managed IAP OAuth is selected by explicitly unsetting custom
      # credentials with a single-space sentinel.
      oauth2_client_id     = iap.value.oauth2_client_id == "" ? " " : iap.value.oauth2_client_id
      oauth2_client_secret = iap.value.oauth2_client_secret == "" ? " " : iap.value.oauth2_client_secret
    }
  }

  dynamic "backend" {
    for_each = var.backend_neg_zones

    content {
      group                 = local.neg_group_self_links["${each.value.service_key}:${backend.value}"]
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

resource "google_iap_web_backend_service_iam_member" "idp_admin_accessors" {
  for_each = local.idp_admin_iap_enabled ? toset(var.idp_admin_iap_members) : toset([])

  project             = var.gcp_project_id
  web_backend_service = google_compute_backend_service.edge["browser-keycloak-admin-iap"].name
  role                = "roles/iap.httpsResourceAccessor"
  member              = each.value

  depends_on = [google_project_service.required]
}

resource "google_compute_url_map" "browser_admin" {
  count = var.enable_browser_admin_edge ? 1 : 0

  name        = "${local.resource_prefix}-browser-admin"
  project     = var.gcp_project_id
  description = "Browser/admin URL map for hub and restricted idp-admin."

  default_service = google_compute_backend_service.edge["browser-web"].self_link

  lifecycle {
    precondition {
      condition     = !(local.idp_admin_cloud_armor_enabled && (!var.cloud_armor_enabled || length(var.idp_admin_allowed_cidrs) == 0))
      error_message = "idp_admin_access_mode=cloud-armor requires cloud_armor_enabled=true and non-empty idp_admin_allowed_cidrs. Use idp_admin_access_mode=iap for Google IAP or deny to keep public admin blocked."
    }

    precondition {
      condition     = !(local.idp_admin_iap_enabled && length(var.idp_admin_iap_members) == 0)
      error_message = "idp_admin_access_mode=iap requires at least one idp_admin_iap_members entry, for example user:operator@example.com or group:gke-operators@example.com."
    }
  }

  header_action {
    request_headers_to_remove = [var.browser_tenant_header_name]
  }

  host_rule {
    hosts        = var.hub_domains
    path_matcher = "hub"
  }

  host_rule {
    hosts        = var.idp_admin_domains
    path_matcher = "idp-admin"
  }

  path_matcher {
    name            = "hub"
    default_service = google_compute_backend_service.edge["browser-web"].self_link

    route_rules {
      priority = 1
      service  = google_compute_backend_service.edge["browser-api-core"].self_link

      match_rules {
        prefix_match = "/keycloak/admin"
      }
    }

    route_rules {
      priority = 2
      service  = google_compute_backend_service.edge["browser-api-core"].self_link

      match_rules {
        prefix_match = "/keycloak/realms/master"
      }
    }

    route_rules {
      priority = 10
      service  = google_compute_backend_service.edge["browser-keycloak"].self_link

      match_rules {
        prefix_match = "/keycloak"
      }
    }

    route_rules {
      priority = 11
      service  = google_compute_backend_service.edge["browser-web"].self_link

      match_rules {
        prefix_match = "/api/auth"
      }
    }

    route_rules {
      priority = 20
      service  = google_compute_backend_service.edge["browser-api-alerts"].self_link

      match_rules {
        prefix_match = "/api/alerts"
      }
    }

    route_rules {
      priority = 21
      service  = google_compute_backend_service.edge["browser-api-alerts"].self_link

      match_rules {
        prefix_match = "/api/alert-types"
      }
    }

    route_rules {
      priority = 22
      service  = google_compute_backend_service.edge["browser-api-alerts"].self_link

      match_rules {
        prefix_match = "/api/media/alerts"
      }
    }

    route_rules {
      priority = 30
      service  = google_compute_backend_service.edge["browser-api-core"].self_link

      match_rules {
        prefix_match = "/api"
      }
    }

    route_rules {
      priority = 40
      service  = google_compute_backend_service.edge["browser-api-core"].self_link

      match_rules {
        prefix_match = "/ws/alerts"
      }
    }

    route_rules {
      priority = 50
      service  = google_compute_backend_service.edge["browser-signaling"].self_link

      match_rules {
        prefix_match = "/signaling"
      }
    }

    route_rules {
      priority = 60
      service  = google_compute_backend_service.edge["browser-mqtt-bridge"].self_link

      match_rules {
        prefix_match = "/ws/sd"
      }
    }

    route_rules {
      priority = 61
      service  = google_compute_backend_service.edge["browser-mqtt-bridge"].self_link

      match_rules {
        prefix_match = "/ws/state"
      }
    }
  }

  path_matcher {
    name            = "idp-admin"
    default_service = google_compute_backend_service.edge[local.idp_admin_backend_key].self_link
  }

  depends_on = [google_project_service.required]
}

resource "google_compute_url_map" "ingest" {
  count = var.enable_ingest_edge ? 1 : 0

  name        = "${local.resource_prefix}-ingest"
  project     = var.gcp_project_id
  description = "Strict-mTLS ingest URL map. Spoofed client certificate headers are stripped before LB-verified headers are injected on ingest backends."

  default_service = google_compute_backend_service.edge["ingest-api-core"].self_link

  host_rule {
    hosts        = [var.ingest_domain]
    path_matcher = "ingest"
  }

  path_matcher {
    name            = "ingest"
    default_service = google_compute_backend_service.edge["ingest-api-core"].self_link

    route_rules {
      priority = 10
      service  = google_compute_backend_service.edge["ingest-api-alerts"].self_link

      header_action {
        request_headers_to_remove = local.ingest_client_cert_header_names

        dynamic "request_headers_to_add" {
          for_each = local.ingest_verified_client_cert_header_entries

          content {
            header_name  = request_headers_to_add.value.name
            header_value = request_headers_to_add.value.value
            replace      = true
          }
        }
      }

      match_rules {
        prefix_match = "/ingest-api/api/media/alerts"
      }

      route_action {
        url_rewrite {
          path_prefix_rewrite = "/api/media/alerts"
        }
      }
    }

    route_rules {
      priority = 11
      service  = google_compute_backend_service.edge["ingest-api-core"].self_link

      header_action {
        request_headers_to_remove = local.ingest_client_cert_header_names

        dynamic "request_headers_to_add" {
          for_each = local.ingest_verified_client_cert_header_entries

          content {
            header_name  = request_headers_to_add.value.name
            header_value = request_headers_to_add.value.value
            replace      = true
          }
        }
      }

      match_rules {
        prefix_match = "/ingest-api/api/media/recordings"
      }

      route_action {
        url_rewrite {
          path_prefix_rewrite = "/api/media/recordings"
        }
      }
    }

    route_rules {
      priority = 100
      service  = google_compute_backend_service.edge["ingest-api-core"].self_link

      header_action {
        request_headers_to_remove = local.ingest_client_cert_header_names

        dynamic "request_headers_to_add" {
          for_each = local.ingest_verified_client_cert_header_entries

          content {
            header_name  = request_headers_to_add.value.name
            header_value = request_headers_to_add.value.value
            replace      = true
          }
        }
      }

      match_rules {
        path_template_match = "/ingest-api/{path=**}"
      }

      route_action {
        url_rewrite {
          path_template_rewrite = "/{path}"
        }
      }
    }

    route_rules {
      priority = 110
      service  = google_compute_backend_service.edge["ingest-api-core"].self_link

      header_action {
        request_headers_to_remove = local.ingest_client_cert_header_names

        dynamic "request_headers_to_add" {
          for_each = local.ingest_verified_client_cert_header_entries

          content {
            header_name  = request_headers_to_add.value.name
            header_value = request_headers_to_add.value.value
            replace      = true
          }
        }
      }

      match_rules {
        path_template_match = "/connector-api/{path=**}"
      }

      route_action {
        url_rewrite {
          path_template_rewrite = "/{path}"
        }
      }
    }

    route_rules {
      priority = 120
      service  = google_compute_backend_service.edge["ingest-api-core"].self_link

      header_action {
        request_headers_to_remove = local.ingest_client_cert_header_names

        dynamic "request_headers_to_add" {
          for_each = local.ingest_verified_client_cert_header_entries

          content {
            header_name  = request_headers_to_add.value.name
            header_value = request_headers_to_add.value.value
            replace      = true
          }
        }
      }

      match_rules {
        path_template_match = "/ingest-bootstrap/{path=**}"
      }

      route_action {
        url_rewrite {
          path_template_rewrite = "/{path}"
        }
      }
    }

    route_rules {
      priority = 130
      service  = google_compute_backend_service.edge["ingest-api-core"].self_link

      header_action {
        request_headers_to_remove = local.ingest_client_cert_header_names

        dynamic "request_headers_to_add" {
          for_each = local.ingest_verified_client_cert_header_entries

          content {
            header_name  = request_headers_to_add.value.name
            header_value = request_headers_to_add.value.value
            replace      = true
          }
        }
      }

      match_rules {
        path_template_match = "/connector-bootstrap/{path=**}"
      }

      route_action {
        url_rewrite {
          path_template_rewrite = "/{path}"
        }
      }
    }
  }

  depends_on = [google_project_service.required]
}

resource "google_compute_target_https_proxy" "browser_admin" {
  count = var.enable_browser_admin_edge ? 1 : 0

  name            = "${local.resource_prefix}-browser-admin"
  project         = var.gcp_project_id
  description     = "HTTPS proxy for hub and restricted idp-admin."
  url_map         = google_compute_url_map.browser_admin[0].self_link
  certificate_map = local.browser_admin_certificate_map

  depends_on = [google_certificate_manager_certificate_map_entry.browser_admin]
}

resource "google_compute_target_https_proxy" "ingest" {
  count = var.enable_ingest_edge ? 1 : 0

  name              = "${local.resource_prefix}-ingest"
  project           = var.gcp_project_id
  description       = ""
  url_map           = google_compute_url_map.ingest[0].self_link
  certificate_map   = local.ingest_certificate_map
  server_tls_policy = google_network_security_server_tls_policy.ingest[0].id

  depends_on = [google_certificate_manager_certificate_map_entry.ingest]
}

resource "google_compute_global_forwarding_rule" "browser_admin" {
  count = var.enable_browser_admin_edge ? 1 : 0

  name                  = "${local.resource_prefix}-browser-admin-https"
  project               = var.gcp_project_id
  description           = "Global HTTPS forwarding rule for hub and idp-admin."
  ip_address            = local.browser_admin_ip_address
  ip_protocol           = "TCP"
  load_balancing_scheme = "EXTERNAL_MANAGED"
  network_tier          = "PREMIUM"
  port_range            = "443"
  target                = google_compute_target_https_proxy.browser_admin[0].self_link
}

resource "google_compute_global_forwarding_rule" "ingest" {
  count = var.enable_ingest_edge ? 1 : 0

  name                  = "${local.resource_prefix}-ingest-https"
  project               = var.gcp_project_id
  description           = ""
  ip_address            = local.ingest_ip_address
  ip_protocol           = "TCP"
  load_balancing_scheme = "EXTERNAL_MANAGED"
  network_tier          = "PREMIUM"
  port_range            = "443"
  target                = google_compute_target_https_proxy.ingest[0].self_link
}

resource "google_compute_firewall" "lb_to_negs" {
  count = var.enable_browser_admin_edge || var.enable_ingest_edge ? 1 : 0

  name        = "${local.resource_prefix}-global-edge-lb-to-negs"
  project     = var.gcp_project_id
  network     = var.network
  description = "Allow Google external HTTPS load balancer health/proxy ranges to GKE NEG pod/service ports."
  direction   = "INGRESS"
  priority    = 1000

  source_ranges      = var.google_lb_source_ranges
  destination_ranges = var.backend_destination_ranges

  allow {
    protocol = "tcp"
    ports    = [for port in var.backend_ports : tostring(port)]
  }

  depends_on = [google_project_service.required]
}

resource "google_dns_managed_zone" "edge" {
  count = var.create_dns_managed_zone ? 1 : 0

  project    = var.gcp_project_id
  name       = var.dns_managed_zone
  dns_name   = var.dns_managed_zone_dns_name
  visibility = "public"

  lifecycle {
    prevent_destroy = true
    precondition {
      condition     = var.dns_managed_zone != null && var.dns_managed_zone_dns_name != null
      error_message = "create_dns_managed_zone requires dns_managed_zone and dns_managed_zone_dns_name."
    }
  }

  depends_on = [google_project_service.required]
}

resource "google_dns_record_set" "edge" {
  for_each = local.dns_records

  project      = var.gcp_project_id
  managed_zone = var.dns_managed_zone
  name         = "${each.key}."
  type         = "A"
  ttl          = var.dns_ttl
  rrdatas      = [each.value]

  depends_on = [google_project_service.required, google_dns_managed_zone.edge]
}
