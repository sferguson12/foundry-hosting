resource "google_compute_resource_policy" "weekly_backup" {
  project     = var.project_id
  name        = "foundry-weekly-backup"
  region      = var.region
  description = "Weekly Sunday boot disk snapshot with 90-day retention"

  snapshot_schedule_policy {
    schedule {
      weekly_schedule {
        day_of_weeks {
          day        = "SUNDAY"
          start_time = "09:00"
        }
      }
    }

    retention_policy {
      max_retention_days    = 90
      on_source_disk_delete = "APPLY_RETENTION_POLICY"
    }

    snapshot_properties {
      storage_locations = [var.region]
      guest_flush       = false
      labels            = local.hosting_labels
    }
  }

  depends_on = [google_project_service.hosting["compute.googleapis.com"]]
}

resource "google_compute_disk_resource_policy_attachment" "weekly_backup" {
  project = var.project_id
  name    = google_compute_resource_policy.weekly_backup.name
  disk    = google_compute_disk.boot.name
  zone    = google_compute_disk.boot.zone
}
