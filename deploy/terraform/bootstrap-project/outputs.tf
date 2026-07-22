output "project_id" {
  description = "ID of the protected Google Cloud project."
  value       = google_project.this.project_id
}

output "project_number" {
  description = "Number assigned to the Google Cloud project."
  value       = google_project.this.number
}

output "enabled_bootstrap_services" {
  description = "APIs enabled for the subsequent Terraform state-bucket bootstrap."
  value = [
    google_project_service.service_usage.service,
    google_project_service.cloud_storage.service,
  ]
}
