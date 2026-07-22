locals {
  has_organization = var.organization_id != null && trimspace(var.organization_id) != ""
  has_folder       = var.folder_id != null && trimspace(var.folder_id) != ""
}

resource "google_project" "this" {
  project_id      = var.project_id
  name            = var.project_name
  billing_account = upper(var.billing_account_id)
  org_id          = local.has_organization ? var.organization_id : null
  folder_id       = local.has_folder ? var.folder_id : null
  labels          = var.labels
  deletion_policy = "PREVENT"

  lifecycle {
    prevent_destroy = true

    precondition {
      condition     = local.has_organization != local.has_folder
      error_message = "Set exactly one of organization_id or folder_id."
    }
  }
}

resource "google_project_service" "service_usage" {
  project                    = google_project.this.project_id
  service                    = "serviceusage.googleapis.com"
  disable_on_destroy         = false
  disable_dependent_services = false
}

resource "google_project_service" "cloud_storage" {
  project                    = google_project.this.project_id
  service                    = "storage.googleapis.com"
  disable_on_destroy         = false
  disable_dependent_services = false

  depends_on = [google_project_service.service_usage]
}
