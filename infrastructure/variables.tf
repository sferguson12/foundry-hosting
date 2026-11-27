variable "project_id" {
  description = "Existing GCP project ID, supplied from the local environment."
  type        = string

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{4,28}[a-z0-9]$", var.project_id))
    error_message = "Supply a valid GCP project ID."
  }
}

variable "region" {
  description = "GCP region supplied from the local environment."
  type        = string

  validation {
    condition     = can(regex("^[a-z]+-[a-z]+[0-9]+$", var.region))
    error_message = "Supply a GCP region such as us-east5."
  }
}

variable "base_domain" {
  description = "Base domain managed at the existing DNS provider."
  type        = string

  validation {
    condition = (
      length(var.base_domain) <= 253 &&
      length(split(".", var.base_domain)) >= 2 &&
      alltrue([for label in split(".", var.base_domain) : can(regex("^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$", label))])
    )
    error_message = "Supply a lowercase DNS domain without a scheme, path, or trailing dot."
  }
}
