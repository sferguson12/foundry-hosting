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

output "game_hostname" {
  description = "Direct Foundry hostname for subsequent hosting provisioning."
  value       = local.game_hostname
  sensitive   = true
}
