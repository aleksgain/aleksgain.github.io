variable "compartment_id" {
  description = "OCI compartment OCID"
  type        = string
}

variable "project_name" {
  description = "Resource name prefix"
  type        = string
}

variable "vcn_cidr" {
  description = "CIDR block for the OCI VCN"
  type        = string
  default     = "10.42.0.0/16"
}

variable "subnet_cidr" {
  description = "CIDR block for the application subnet"
  type        = string
  default     = "10.42.1.0/24"
}

variable "admin_ssh_cidrs" {
  description = "Optional CIDR blocks permitted for SSH (empty means no ingress rules at all)"
  type        = list(string)
  default     = []
}
