# The tunnel token lives in OCI Vault, not in instance user_data. The node reads
# it with its own identity, and a rotated token is picked up without a rebuild.
resource "oci_kms_vault" "this" {
  compartment_id = var.compartment_id
  display_name   = "${var.project_name}-vault"
  vault_type     = "DEFAULT"
}

resource "oci_kms_key" "this" {
  compartment_id      = var.compartment_id
  display_name        = "${var.project_name}-secrets"
  management_endpoint = oci_kms_vault.this.management_endpoint
  protection_mode     = "SOFTWARE" # Always Free; HSM keys have a quota

  key_shape {
    algorithm = "AES"
    length    = 32
  }
}

resource "oci_vault_secret" "tunnel_token" {
  compartment_id = var.compartment_id
  vault_id       = oci_kms_vault.this.id
  key_id         = oci_kms_key.this.id
  secret_name    = "${var.project_name}-tunnel-token"
  description    = "cloudflared connector token"

  secret_content {
    content_type = "BASE64"
    content      = base64encode(var.tunnel_token)
  }
}
