output "vcn_id" {
  value = oci_core_vcn.this.id
}

output "subnet_id" {
  value = oci_core_subnet.app.id
}

output "nsg_id" {
  value = oci_core_network_security_group.zero_ingress.id
}
