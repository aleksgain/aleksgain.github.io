variable "project_name" {
  type    = string
  default = "alexkri-cp"
}

variable "tenancy_ocid" {
  type = string
}

variable "user_ocid" {
  type = string
}

variable "fingerprint" {
  description = "OCI API key fingerprint"
  type        = string
}

variable "private_key_path" {
  type    = string
  default = "~/.oci/oci_api_key.pem"
}

variable "compartment_id" {
  description = "Compartment for all resources (the tenancy OCID works for the root compartment)"
  type        = string
}

variable "oci_region" {
  description = "Home region: Always Free compute and IAM resources must live there"
  type        = string
  default     = "eu-frankfurt-1"
}

variable "shape" {
  description = "VM.Standard.E2.1.Micro (AMD, 1/8 OCPU, 1 GB) or VM.Standard.A1.Flex (Arm, 1 OCPU, 6 GB). Both are Always Free."
  type        = string
  default     = "VM.Standard.E2.1.Micro"

  validation {
    condition     = contains(["VM.Standard.E2.1.Micro", "VM.Standard.A1.Flex"], var.shape)
    error_message = "Only the Always Free shapes are allowed."
  }
}

variable "ad_index" {
  description = "Which of the availability domains that offer the shape to try first. Has no effect once the node exists."
  type        = number
  default     = 0
}

variable "edge_url" {
  description = "The Worker in services/edge"
  type        = string
  default     = "https://edge.alexkri.net"
}

variable "ssh_public_key" {
  description = "Emergency access only; useless until admin_ssh_cidrs is set"
  type        = string
}

variable "admin_ssh_cidrs" {
  description = "Keep empty for zero ingress rules. Set your own /32 temporarily to break glass."
  type        = list(string)
  default     = []
}

variable "cloudflare_account_id" {
  type = string
}

variable "cloudflare_zone_id" {
  type = string
}

variable "api_domain" {
  type    = string
  default = "api.alexkri.net"
}

variable "api_release" {
  description = "Image tag the node follows. Pin a digest here to freeze releases."
  type        = string
  default     = "ghcr.io/aleksgain/alexkri-telemetry:stable"
}

variable "enable_budget_guardrail" {
  type    = bool
  default = true
}

variable "alert_email" {
  type    = string
  default = "alex@alexkri.net"
}
