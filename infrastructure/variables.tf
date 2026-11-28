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
    error_message = "Supply a GCP region such as us-central1."
  }
}

variable "machine_type" {
  description = "VM machine type supplied from GCP_MACHINE_TYPE in the local environment."
  type        = string

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]+$", var.machine_type))
    error_message = "Supply a GCP machine type name."
  }
}

variable "foundry_image_tag" {
  description = "Exact Felddy Foundry 14 container image tag; upgrade only by explicit configuration change."
  type        = string

  validation {
    condition     = can(regex("^14\\.[0-9]+\\.[0-9]+$", var.foundry_image_tag))
    error_message = "Supply an exact Foundry 14 image tag, such as 14.370.1; floating tags are not allowed."
  }
}

variable "foundry_version" {
  description = "Exact Foundry 14 application release passed to the container as FOUNDRY_VERSION."
  type        = string

  validation {
    condition     = can(regex("^14\\.[0-9]+$", var.foundry_version))
    error_message = "Supply an exact Foundry 14 release, such as 14.371."
  }
}

variable "foundry_secret_version" {
  description = "Explicit Secret Manager credential version; empty keeps the VM stopped pending credential entry."
  type        = string
  default     = ""

  validation {
    condition     = var.foundry_secret_version == "" || can(regex("^[1-9][0-9]*$", var.foundry_secret_version))
    error_message = "Use an explicit positive secret version number, or leave empty to keep the VM stopped."
  }
}

variable "idle_discord_webhook_secret_version" {
  description = "Explicit Secret Manager version containing the Discord webhook URL; empty disables Discord notifications."
  type        = string
  default     = ""

  validation {
    condition     = var.idle_discord_webhook_secret_version == "" || can(regex("^[1-9][0-9]*$", var.idle_discord_webhook_secret_version))
    error_message = "Use an explicit positive Discord webhook secret version number, or leave empty to disable Discord notifications."
  }
}

variable "idle_timeout_minutes" {
  description = "Whole-minute idle duration before sending a Discord notification; defaults to 30 minutes."
  type        = number
  default     = 30

  validation {
    condition     = var.idle_timeout_minutes >= 1 && var.idle_timeout_minutes <= 1440 && floor(var.idle_timeout_minutes) == var.idle_timeout_minutes
    error_message = "Set the idle timeout to a whole number of minutes from 1 to 1440."
  }
}

variable "monitor_disk_threshold_percent" {
  description = "Used filesystem percentage that opens a disk alert; defaults to 80 percent."
  type        = number
  default     = 80

  validation {
    condition     = var.monitor_disk_threshold_percent >= 1 && var.monitor_disk_threshold_percent <= 100 && floor(var.monitor_disk_threshold_percent) == var.monitor_disk_threshold_percent
    error_message = "Set the disk alert threshold to a whole percentage from 1 to 100."
  }
}

variable "monitor_cpu_threshold_percent" {
  description = "Host CPU utilization percentage that opens a CPU alert; defaults to 85 percent."
  type        = number
  default     = 85

  validation {
    condition     = var.monitor_cpu_threshold_percent >= 1 && var.monitor_cpu_threshold_percent <= 100 && floor(var.monitor_cpu_threshold_percent) == var.monitor_cpu_threshold_percent
    error_message = "Set the CPU alert threshold to a whole percentage from 1 to 100."
  }
}

variable "monitor_network_threshold_mbps" {
  description = "Incoming or outgoing network throughput in decimal megabits per second that opens an alert; defaults to 50 Mbps."
  type        = number
  default     = 50

  validation {
    condition     = var.monitor_network_threshold_mbps >= 1 && var.monitor_network_threshold_mbps <= 100000 && floor(var.monitor_network_threshold_mbps) == var.monitor_network_threshold_mbps
    error_message = "Set the network alert threshold to a whole number of Mbps from 1 to 100000."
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
