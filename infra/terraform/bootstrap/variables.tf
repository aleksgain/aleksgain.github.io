variable "tenancy_ocid" {
  description = "OCI tenancy OCID"
  type        = string
}

variable "user_ocid" {
  description = "OCI API user OCID"
  type        = string
}

variable "fingerprint" {
  description = "OCI API key fingerprint"
  type        = string
}

variable "private_key_path" {
  description = "Local path to OCI API private key (.pem)"
  type        = string
  default     = "~/.oci/oci_api_key.pem"
}

variable "compartment_id" {
  description = "Compartment OCID for the Terraform state bucket"
  type        = string
}

variable "oci_region" {
  description = "OCI Home Region (e.g. eu-frankfurt-1)"
  type        = string
  default     = "eu-frankfurt-1"
}

variable "state_bucket_name" {
  description = "Name of the OCI Object Storage bucket for Terraform remote state (20 GB Always Free)"
  type        = string
  default     = "alexkri-tfstate"
}
