variable "project_name" {
  type = string
}

variable "cloudflare_account_id" {
  type = string
}

variable "cloudflare_zone_id" {
  type = string
}

variable "api_domain" {
  description = "Public hostname of the telemetry API"
  type        = string
}
