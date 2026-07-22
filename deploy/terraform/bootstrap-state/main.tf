resource "google_storage_bucket" "terraform_state" {
  name                        = var.bucket_name
  project                     = var.gcp_project_id
  location                    = var.region
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  labels = {
    app         = "veyviz-hub"
    environment = "prod"
    purpose     = "terraform-state"
  }

  versioning {
    enabled = true
  }

  lifecycle {
    prevent_destroy = true
  }
}
