output "node" {
  value = {
    id                  = oci_core_instance.node.id
    shape               = oci_core_instance.node.shape
    availability_domain = oci_core_instance.node.availability_domain
  }
}

output "user_data" {
  description = "Rendered cloud-init, checked by terraform test"
  value       = oci_core_instance.node.metadata["user_data"]
}
