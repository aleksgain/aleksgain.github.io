provider "oci" {
  tenancy_ocid     = var.tenancy_ocid
  user_ocid        = var.user_ocid
  fingerprint      = var.fingerprint
  private_key_path = var.private_key_path
  region           = var.oci_region
}

provider "cloudflare" {
  # Uses CLOUDFLARE_API_TOKEN environment variable (never hardcode secrets in tf files)
}
