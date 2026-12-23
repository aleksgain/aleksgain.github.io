variable "tenancy_ocid" {
  type = string
}

variable "compartment_id" {
  type = string
}

variable "oci_region" {
  type = string
}

variable "project_name" {
  type = string
}

variable "subnet_id" {
  type = string
}

variable "nsg_id" {
  type = string
}

variable "ssh_public_key" {
  type = string
}

variable "nodes" {
  type = map(object({
    ad_index      = number
    fault_domain  = number
    ocpus         = number
    memory_gb     = number
    update_minute = number
  }))
}

variable "api_url" {
  description = "Public URL that drills are observed through"
  type        = string
}

variable "tunnel_secret_id" {
  type = string
}

variable "api_release" {
  description = "Image tag the nodes follow"
  type        = string
}

variable "oci_cli_version" {
  type    = string
  default = "3.99.1"
}
