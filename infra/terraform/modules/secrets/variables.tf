variable "project_name" {
  type = string
}

variable "compartment_id" {
  type = string
}

variable "tunnel_token" {
  type      = string
  sensitive = true
}
