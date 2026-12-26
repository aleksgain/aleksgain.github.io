module "network" {
  source = "../../modules/network"

  compartment_id  = var.compartment_id
  project_name    = var.project_name
  admin_ssh_cidrs = var.admin_ssh_cidrs
}

module "cloudflare" {
  source = "../../modules/cloudflare"

  project_name          = var.project_name
  cloudflare_account_id = var.cloudflare_account_id
  cloudflare_zone_id    = var.cloudflare_zone_id
  api_domain            = var.api_domain
}

module "secrets" {
  source = "../../modules/secrets"

  compartment_id = var.compartment_id
  project_name   = var.project_name
  tunnel_token   = module.cloudflare.tunnel_token
}

module "compute" {
  source = "../../modules/compute"

  tenancy_ocid     = var.tenancy_ocid
  compartment_id   = var.compartment_id
  oci_region       = var.oci_region
  project_name     = var.project_name
  subnet_id        = module.network.subnet_id
  nsg_id           = module.network.nsg_id
  ssh_public_key   = var.ssh_public_key
  shape            = var.shape
  ad_index         = var.ad_index
  tunnel_secret_id = module.secrets.tunnel_secret_id
  api_release      = var.api_release
  edge_url         = var.edge_url
}

module "costs" {
  source = "../../modules/costs"

  project_name   = var.project_name
  tenancy_ocid   = var.tenancy_ocid
  compartment_id = var.compartment_id
  oci_region     = var.oci_region
  email          = replace(var.alert_email, "@", "+oci-costs@") # OCI wants one per user
}

# Alerts if anything here stops being free.
resource "oci_budget_budget" "always_free_guardrail" {
  count          = var.enable_budget_guardrail ? 1 : 0
  compartment_id = var.tenancy_ocid
  amount         = 1
  reset_period   = "MONTHLY"
  target_type    = "COMPARTMENT"
  targets        = [var.compartment_id]
  display_name   = "${var.project_name}-always-free-guardrail"
  description    = "Alerts when actual spend passes half a unit of the billing currency"
}

resource "oci_budget_alert_rule" "always_free_email" {
  count          = var.enable_budget_guardrail ? 1 : 0
  budget_id      = oci_budget_budget.always_free_guardrail[0].id
  threshold      = 50
  threshold_type = "PERCENTAGE"
  type           = "ACTUAL"
  recipients     = var.alert_email
  message        = "OCI spend detected for ${var.project_name}; this stack should be Always Free."
  display_name   = "alert-50pct"
}
