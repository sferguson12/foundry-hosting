locals {
  hosting_apis = toset([
    "compute.googleapis.com",
    "dns.googleapis.com",
    "iam.googleapis.com",
    "iap.googleapis.com",
    "oslogin.googleapis.com",
    "secretmanager.googleapis.com",
  ])
  hosting_labels = {
    application = "foundry"
    managed_by  = "opentofu"
  }
  zone = sort(data.google_compute_zones.available.names)[0]
}

resource "google_project_service" "hosting" {
  for_each = local.hosting_apis

  project            = var.project_id
  service            = each.value
  disable_on_destroy = false
}

data "google_compute_zones" "available" {
  project = var.project_id
  region  = var.region
  status  = "UP"

  depends_on = [google_project_service.hosting["compute.googleapis.com"]]
}

data "google_compute_image" "debian" {
  project = "debian-cloud"
  family  = "debian-13"

  depends_on = [google_project_service.hosting["compute.googleapis.com"]]
}

resource "google_compute_network" "foundry" {
  project                 = var.project_id
  name                    = "foundry"
  auto_create_subnetworks = false
  routing_mode            = "REGIONAL"

  depends_on = [google_project_service.hosting["compute.googleapis.com"]]
}

resource "google_compute_subnetwork" "foundry" {
  project                  = var.project_id
  name                     = "foundry"
  region                   = var.region
  network                  = google_compute_network.foundry.id
  ip_cidr_range            = "10.77.0.0/24"
  private_ip_google_access = true
}

resource "google_service_account" "vm" {
  project      = var.project_id
  account_id   = "foundry-vm"
  display_name = "Foundry VM runtime"

  depends_on = [google_project_service.hosting["iam.googleapis.com"]]
}

resource "google_project_service" "logging" {
  project            = var.project_id
  service            = "logging.googleapis.com"
  disable_on_destroy = false

  depends_on = [google_project_service.hosting["iam.googleapis.com"]]
}

resource "google_project_iam_member" "vm_log_writer" {
  project = var.project_id
  role    = "roles/logging.logWriter"
  member  = "serviceAccount:${google_service_account.vm.email}"

  depends_on = [google_project_service.logging]
}

resource "google_compute_firewall" "web" {
  project   = var.project_id
  name      = "foundry-web"
  network   = google_compute_network.foundry.id
  direction = "INGRESS"

  source_ranges           = ["0.0.0.0/0"]
  target_service_accounts = [google_service_account.vm.email]

  allow {
    protocol = "tcp"
    ports    = ["80", "443"]
  }
}

resource "google_compute_firewall" "iap_ssh" {
  project   = var.project_id
  name      = "foundry-iap-ssh"
  network   = google_compute_network.foundry.id
  direction = "INGRESS"

  source_ranges           = ["35.235.240.0/20"]
  target_service_accounts = [google_service_account.vm.email]

  allow {
    protocol = "tcp"
    ports    = ["22"]
  }
}

resource "google_dns_managed_zone" "foundry" {
  project     = var.project_id
  name        = "foundry-vtt"
  dns_name    = "${local.entry_hostname}."
  description = "Delegated Foundry VTT subdomain"
  visibility  = "public"
  labels      = local.hosting_labels

  lifecycle {
    prevent_destroy = true
  }

  depends_on = [google_project_service.hosting["dns.googleapis.com"]]
}

resource "google_project_iam_custom_role" "dns_update" {
  project     = var.project_id
  role_id     = "foundryDnsUpdater"
  title       = "Foundry DNS record updater"
  description = "Update records in the delegated Foundry DNS zone"
  permissions = [
    "dns.changes.create",
    "dns.changes.get",
    "dns.managedZones.get",
    "dns.resourceRecordSets.create",
    "dns.resourceRecordSets.delete",
    "dns.resourceRecordSets.get",
    "dns.resourceRecordSets.list",
    "dns.resourceRecordSets.update",
  ]

  depends_on = [google_project_service.hosting["iam.googleapis.com"]]
}

resource "google_dns_managed_zone_iam_member" "vm_update" {
  project      = var.project_id
  managed_zone = google_dns_managed_zone.foundry.name
  role         = google_project_iam_custom_role.dns_update.name
  member       = "serviceAccount:${google_service_account.vm.email}"
}

resource "google_secret_manager_secret" "foundry" {
  project             = var.project_id
  secret_id           = "foundry-credentials"
  deletion_protection = true
  labels              = local.hosting_labels

  replication {
    user_managed {
      replicas {
        location = var.region
      }
    }
  }

  depends_on = [google_project_service.hosting["secretmanager.googleapis.com"]]
}

resource "google_secret_manager_secret_iam_member" "vm_access" {
  project   = var.project_id
  secret_id = google_secret_manager_secret.foundry.secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.vm.email}"
}

resource "google_secret_manager_secret" "idle_discord_webhook" {
  project             = var.project_id
  secret_id           = "foundry-idle-discord-webhook"
  deletion_protection = true
  labels              = local.hosting_labels

  replication {
    user_managed {
      replicas {
        location = var.region
      }
    }
  }

  depends_on = [google_project_service.hosting["secretmanager.googleapis.com"]]
}

resource "google_secret_manager_secret_iam_member" "vm_idle_webhook_access" {
  project   = var.project_id
  secret_id = google_secret_manager_secret.idle_discord_webhook.secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.vm.email}"
}

resource "google_compute_disk" "boot" {
  project = var.project_id
  name    = "foundry-boot"
  zone    = local.zone
  type    = "pd-standard"
  size    = 15
  image   = data.google_compute_image.debian.self_link
  labels  = local.hosting_labels

  lifecycle {
    prevent_destroy = true
    ignore_changes  = [image, snapshot]
  }
}

resource "google_compute_instance" "foundry" {
  project                   = var.project_id
  name                      = "foundry"
  zone                      = local.zone
  machine_type              = var.machine_type
  desired_status            = var.foundry_secret_version == "" ? "TERMINATED" : "RUNNING"
  deletion_protection       = true
  allow_stopping_for_update = true
  labels                    = local.hosting_labels

  boot_disk {
    source      = google_compute_disk.boot.id
    auto_delete = false
  }

  network_interface {
    subnetwork = google_compute_subnetwork.foundry.id

    access_config {
      network_tier = "STANDARD"
    }
  }

  service_account {
    email  = google_service_account.vm.email
    scopes = ["cloud-platform"]
  }

  metadata = {
    enable-oslogin         = "TRUE"
    block-project-ssh-keys = "TRUE"
    startup-script = templatefile("${path.module}/runtime/bootstrap.sh.tftpl", {
      runtime_base64 = filebase64("${path.module}/runtime/runtime.mjs")
      config_base64 = base64encode(jsonencode({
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
      }))
    })
  }

  shielded_instance_config {
    enable_secure_boot          = true
    enable_vtpm                 = true
    enable_integrity_monitoring = true
  }

  depends_on = [
    google_dns_managed_zone_iam_member.vm_update,
    google_secret_manager_secret_iam_member.vm_access,
    google_secret_manager_secret_iam_member.vm_idle_webhook_access,
    google_project_iam_member.vm_log_writer,
    google_project_service.hosting["oslogin.googleapis.com"],
  ]
}
