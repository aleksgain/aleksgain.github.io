# Everything services/edge/src/costs.ts needs to ask, as one Worker secret.
output "worker_secret" {
  sensitive = true
  value = jsonencode({
    region      = var.oci_region
    tenancy     = var.tenancy_ocid
    compartment = var.compartment_id
    keyId       = "${var.tenancy_ocid}/${oci_identity_user.costs.id}/${oci_identity_api_key.costs.fingerprint}"
    key         = tls_private_key.costs.private_key_pem_pkcs8
  })
}

output "statements" {
  value = oci_identity_policy.costs.statements
}
