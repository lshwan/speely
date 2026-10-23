# Staging only: merged into the production resources of the same name by Terraform's override
# rules, in the copy infra/scripts/staging/common.sh assembles under .cache/staging-infra/.
# Never copy this file into infra/: it would point production at local state and lift
# prevent_destroy from the ledger disks.

terraform {
  # Local state under .cache/staging-infra/, apart from gs://speely-tfstate.
  backend "local" {}
}

resource "google_compute_disk" "data" {
  lifecycle {
    prevent_destroy = false
  }
}

resource "google_compute_disk" "database" {
  lifecycle {
    prevent_destroy = false
  }
}

# Holds the run's backups and privacy log; destroy must not stop at a non-empty bucket.
resource "google_storage_bucket" "backups" {
  force_destroy = true
}
