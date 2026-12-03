provider "google" {
  project = var.project_id
  region  = var.region
}

data "google_project" "target" {
  project_id = var.project_id
}

locals {
  entry_hostname = "vtt.${var.base_domain}"
  game_hostname  = "game.vtt.${var.base_domain}"
  foundry_image  = "ghcr.io/felddy/foundryvtt:${var.foundry_image_tag}"
  runtime_config = {
    projectId                   = var.project_id
    secretId                    = google_secret_manager_secret.foundry.secret_id
    secretVersion               = var.foundry_secret_version
    idleWebhookSecretId         = google_secret_manager_secret.idle_discord_webhook.secret_id
    idleWebhookSecretVersion    = var.idle_discord_webhook_secret_version
    monitorDiskThresholdPercent = var.monitor_disk_threshold_percent
    monitorCpuThresholdPercent  = var.monitor_cpu_threshold_percent
    monitorNetworkThresholdMbps = var.monitor_network_threshold_mbps
    dnsZone                     = google_dns_managed_zone.foundry.name
    entryHostname               = local.entry_hostname
    gameHostname                = local.game_hostname
    foundryImage                = local.foundry_image
    foundryVersion              = var.foundry_version
    caddyImage                  = "caddy:2.11.9"
  }
  runtime_base64        = filebase64("${path.module}/runtime/runtime.mjs")
  runtime_config_base64 = base64encode(jsonencode(local.runtime_config))
}
