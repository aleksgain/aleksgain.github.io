output "nodes" {
  value = { for name, n in oci_core_instance.node : name => {
    id                  = n.id
    availability_domain = n.availability_domain
    fault_domain        = n.fault_domain
  } }
}

output "user_data" {
  description = "Rendered cloud-init, checked by terraform test"
  value       = { for name, n in oci_core_instance.node : name => n.metadata["user_data"] }
}
