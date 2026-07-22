variable "project_id" {
  type        = string
  description = "Globally unique ID for the new Google Cloud project."

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{4,28}[a-z0-9]$", var.project_id))
    error_message = "project_id must be a valid 6-30 character Google Cloud project ID."
  }
}

variable "project_name" {
  type        = string
  description = "Human-readable name for the new Google Cloud project."

  validation {
    condition     = length(trimspace(var.project_name)) >= 4 && length(var.project_name) <= 30
    error_message = "project_name must contain between 4 and 30 characters."
  }
}

variable "billing_account_id" {
  type        = string
  description = "Billing account linked to the new project."

  validation {
    condition     = can(regex("^[0-9A-F]{6}-[0-9A-F]{6}-[0-9A-F]{6}$", upper(var.billing_account_id)))
    error_message = "billing_account_id must use the XXXXXX-XXXXXX-XXXXXX format."
  }
}

variable "organization_id" {
  type        = string
  description = "Organization in which to create the project. Set exactly one of organization_id or folder_id."
  default     = null
  nullable    = true

  validation {
    condition     = var.organization_id == null || can(regex("^[0-9]+$", var.organization_id))
    error_message = "organization_id must contain digits only when provided."
  }
}

variable "folder_id" {
  type        = string
  description = "Folder in which to create the project. Set exactly one of folder_id or organization_id."
  default     = null
  nullable    = true

  validation {
    condition     = var.folder_id == null || can(regex("^[0-9]+$", var.folder_id))
    error_message = "folder_id must contain digits only when provided."
  }
}

variable "labels" {
  type        = map(string)
  description = "Non-sensitive labels applied to the project."
  default = {
    app        = "veyviz-hub"
    managed_by = "terraform"
    purpose    = "production-cell"
  }
}
