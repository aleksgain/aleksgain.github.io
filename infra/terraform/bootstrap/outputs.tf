output "oci_namespace" {
  description = "Add this to GitHub Repository Variable OCI_NAMESPACE"
  value       = data.oci_objectstorage_namespace.this.namespace
}

output "state_bucket_name" {
  description = "Add this to GitHub Repository Variable TF_STATE_BUCKET"
  value       = oci_objectstorage_bucket.tfstate.name
}
