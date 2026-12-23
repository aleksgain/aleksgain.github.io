data "oci_identity_availability_domains" "ads" {
  compartment_id = var.tenancy_ocid
}

data "oci_core_images" "ubuntu_arm64" {
  compartment_id           = var.compartment_id
  operating_system         = "Canonical Ubuntu"
  operating_system_version = "24.04 Minimal aarch64"
  shape                    = "VM.Standard.A1.Flex"
  sort_by                  = "TIMECREATED"
  sort_order               = "DESC"
}

locals {
  ads      = data.oci_identity_availability_domains.ads.availability_domains[*].name
  node_dir = "${path.root}/../../../node"
  scope    = var.compartment_id == var.tenancy_ocid ? "in tenancy" : "in compartment id ${var.compartment_id}"
  scripts  = ["lib.sh", "update.sh", "sync.sh", "drill.sh"]
}

resource "oci_core_instance" "node" {
  for_each = var.nodes

  compartment_id = var.compartment_id
  display_name   = "${var.project_name}-${each.key}"
  shape          = "VM.Standard.A1.Flex"

  # Separate availability domains where the region has them, and separate fault
  # domains everywhere, so one hardware failure cannot take both nodes.
  availability_domain = local.ads[each.value.ad_index % length(local.ads)]
  fault_domain        = "FAULT-DOMAIN-${each.value.fault_domain}"

  shape_config {
    ocpus         = each.value.ocpus
    memory_in_gbs = each.value.memory_gb
  }

  source_details {
    source_type             = "image"
    source_id               = data.oci_core_images.ubuntu_arm64.images[0].id
    boot_volume_size_in_gbs = 50
  }

  # A public IP is the free way out to Cloudflare and GHCR. Nothing can come in:
  # the subnet and NSG have no ingress rules.
  create_vnic_details {
    subnet_id        = var.subnet_id
    nsg_ids          = [var.nsg_id]
    assign_public_ip = true
    hostname_label   = "node${each.key}"
  }

  instance_options {
    are_legacy_imds_endpoints_disabled = true
  }

  metadata = {
    ssh_authorized_keys = var.ssh_public_key
    user_data = base64encode(templatefile("${path.module}/cloud-init.yaml.tftpl", {
      node_name        = each.key
      oci_region       = var.oci_region
      api_release      = var.api_release
      tunnel_secret_id = var.tunnel_secret_id
      oci_cli_version  = var.oci_cli_version
      update_minute    = format("%02d", each.value.update_minute)
      compose_gz       = base64gzip(file("${local.node_dir}/compose.yaml"))
      scrape_gz        = base64gzip(file("${local.node_dir}/scrape.yml"))
      scripts_gz       = { for f in local.scripts : f => base64gzip(file("${local.node_dir}/${f}")) }
      api_url          = var.api_url
      namespace        = data.oci_objectstorage_namespace.this.namespace
      bucket           = oci_objectstorage_bucket.reports.name
    }))
  }

  lifecycle {
    # A new Ubuntu image alone must not rebuild a node; unattended-upgrades patches it.
    ignore_changes = [source_details[0].source_id]
  }
}

# Where the nodes leave each other their evidence, so neither needs an open port.
data "oci_objectstorage_namespace" "this" {
  compartment_id = var.tenancy_ocid
}

resource "oci_objectstorage_bucket" "reports" {
  compartment_id = var.compartment_id
  namespace      = data.oci_objectstorage_namespace.this.namespace
  name           = "${var.project_name}-reports"
  access_type    = "NoPublicAccess"
}

# Only these instances may read the secret and use the reports bucket.
resource "oci_identity_dynamic_group" "nodes" {
  compartment_id = var.tenancy_ocid
  name           = "${var.project_name}-nodes"
  description    = "alexkri.net control plane nodes"
  matching_rule  = "Any {${join(", ", [for n in oci_core_instance.node : "instance.id = '${n.id}'"])}}"
}

resource "oci_identity_policy" "nodes" {
  compartment_id = var.compartment_id
  name           = "${var.project_name}-nodes"
  description    = "Nodes may read the tunnel token and exchange reports, nothing else"
  statements = [
    "Allow dynamic-group ${oci_identity_dynamic_group.nodes.name} to read secret-bundles ${local.scope} where target.secret.id = '${var.tunnel_secret_id}'",
    "Allow dynamic-group ${oci_identity_dynamic_group.nodes.name} to manage objects ${local.scope} where target.bucket.name = '${oci_objectstorage_bucket.reports.name}'",
  ]
}
