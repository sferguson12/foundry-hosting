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
}
