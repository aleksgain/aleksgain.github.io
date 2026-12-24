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

variable "shape" {
  type = string
}

variable "ad_index" {
  type = number
}

variable "edge_url" {
  description = "The Worker the node asks before it breaks itself"
  type        = string
}

variable "tunnel_secret_id" {
  type = string
}

variable "api_release" {
  description = "Image tag the node follows"
  type        = string
}

variable "oci_cli_version" {
  type    = string
  default = "3.99.1"
}
