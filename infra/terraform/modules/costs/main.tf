# A user that can read the bill and do nothing else. The Worker signs its
# requests with this key, so the page shows what Oracle charges, not what I
# expect it to charge.
resource "oci_identity_user" "costs" {
  compartment_id = var.tenancy_ocid
  name           = "${var.project_name}-costs"
  description    = "Reads cost reports for alexkri.net"
  email          = var.email
}

resource "oci_identity_group" "costs" {
  compartment_id = var.tenancy_ocid
  name           = "${var.project_name}-costs"
  description    = "May read cost reports"
}

resource "oci_identity_user_group_membership" "costs" {
  group_id = oci_identity_group.costs.id
  user_id  = oci_identity_user.costs.id
}

resource "oci_identity_policy" "costs" {
  compartment_id = var.tenancy_ocid # cost reports only exist at the tenancy
  name           = "${var.project_name}-costs"
  description    = "The costs user may read cost reports, nothing else"
  statements     = ["Allow group ${oci_identity_group.costs.name} to read usage-report in tenancy"]
}

resource "tls_private_key" "costs" {
  algorithm = "RSA" # the only kind OCI accepts
  rsa_bits  = 2048
}

resource "oci_identity_api_key" "costs" {
  user_id   = oci_identity_user.costs.id
  key_value = tls_private_key.costs.public_key_pem
}
