variable "bucket_name" {
  type        = string
  description = "Globally unique GCS bucket name for Terraform state."
}

variable "gcp_project_id" {
  type        = string
  description = "Google Cloud project ID."
}

variable "region" {
  type        = string
  description = "Bucket location."
  default     = "asia-south1"
}
