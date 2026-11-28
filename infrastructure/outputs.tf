output "project_id" {
  description = "Verified target project ID."
  value       = data.google_project.target.project_id
  sensitive   = true
}

output "entry_hostname" {
  description = "Permanent player entry hostname for subsequent hosting provisioning."
  value       = local.entry_hostname
  sensitive   = true
}

output "foundry_image" {
  description = "Pinned container image for subsequent hosting provisioning."
  value       = local.foundry_image
}

output "foundry_version" {
  description = "Pinned application release for subsequent hosting provisioning."
  value       = var.foundry_version
}

output "game_hostname" {
  description = "Direct Foundry hostname for subsequent hosting provisioning."
  value       = local.game_hostname
  sensitive   = true
}

output "hosting" {
  description = "Non-secret hosting references; values can include local project and domain identifiers."
  sensitive   = true
  value = {
    instance_name           = google_compute_instance.foundry.name
    zone                    = google_compute_instance.foundry.zone
    dns_zone                = google_dns_managed_zone.foundry.name
    dns_name                = google_dns_managed_zone.foundry.dns_name
    nameservers             = google_dns_managed_zone.foundry.name_servers
    secret_id               = google_secret_manager_secret.foundry.secret_id
    secret_url              = "https://console.cloud.google.com/security/secret-manager/secret/${google_secret_manager_secret.foundry.secret_id}/versions?project=${var.project_id}"
    idle_webhook_secret_id  = google_secret_manager_secret.idle_discord_webhook.secret_id
    idle_webhook_secret_url = "https://console.cloud.google.com/security/secret-manager/secret/${google_secret_manager_secret.idle_discord_webhook.secret_id}/versions?project=${var.project_id}"
    vm_account              = google_service_account.vm.email
  }
}
