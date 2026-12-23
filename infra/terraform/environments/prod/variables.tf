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
  description = "Home region: Always Free A1 and IAM resources must live there"
  type        = string
  default     = "eu-frankfurt-1"
}

variable "nodes" {
  description = "Control plane nodes, named a and b (the drill planner knows them by name). Each needs its own update_minute, so releases reach them one at a time."
  type = map(object({
    ad_index      = number
    update_minute = number
    ocpus         = optional(number, 1)
    memory_gb     = optional(number, 6)
  }))
  default = {
    a = { ad_index = 0, update_minute = 5 }
    b = { ad_index = 1, update_minute = 35 }
  }

  validation {
    condition     = sum([for n in var.nodes : n.ocpus]) <= 2 && sum([for n in var.nodes : n.memory_gb]) <= 12
    error_message = "All nodes together must stay within the Always Free A1 allowance: 2 OCPUs and 12 GB."
  }

  validation {
    condition     = toset(keys(var.nodes)) == toset(["a", "b"])
    error_message = "The nodes must be named a and b."
  }

  validation {
    condition     = length(distinct([for n in var.nodes : n.ad_index])) == length(var.nodes)
    error_message = "Nodes must not share an ad_index, or one hardware failure could take both."
  }

  validation {
    # Drills run from 02:18 to about 02:25 UTC.
    condition     = alltrue([for n in var.nodes : n.update_minute < 10 || n.update_minute > 29])
    error_message = "Keep update_minute out of 10-29, so an update never overlaps a drill."
  }

  validation {
    condition     = length(distinct([for n in var.nodes : n.update_minute])) == length(var.nodes)
    error_message = "Nodes must not share an update_minute, or a bad release would reach them together."
  }
}

variable "ad_override" {
  description = "Set by get-nodes.sh while it looks for an availability domain with room"
  type        = map(number)
  default     = {}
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
  description = "Image tag the nodes follow. Pin a digest here to freeze releases."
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
