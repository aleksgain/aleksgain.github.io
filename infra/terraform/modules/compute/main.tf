data "oci_identity_availability_domains" "ads" {
  compartment_id = var.tenancy_ocid
}

# Not every availability domain offers every shape: the free AMD one exists in
# only one of Frankfurt's three.
data "oci_core_shapes" "by_ad" {
  for_each = toset(data.oci_identity_availability_domains.ads.availability_domains[*].name)

  compartment_id      = var.compartment_id
  availability_domain = each.key
}

data "oci_core_images" "ubuntu" {
  compartment_id           = var.compartment_id
  operating_system         = "Canonical Ubuntu"
  operating_system_version = local.arm ? "24.04 Minimal aarch64" : "24.04 Minimal"
  shape                    = var.shape
  sort_by                  = "TIMECREATED"
  sort_order               = "DESC"
}

locals {
  arm      = strcontains(var.shape, ".A1.")
  offers   = [for ad, s in data.oci_core_shapes.by_ad : ad if contains(s.shapes[*].name, var.shape)]
  node_dir = "${path.root}/../../../node"
  scope    = var.compartment_id == var.tenancy_ocid ? "in tenancy" : "in compartment id ${var.compartment_id}"
  scripts  = ["lib.sh", "update.sh", "drill.sh"]
}

resource "oci_core_instance" "node" {
  compartment_id      = var.compartment_id
  display_name        = "${var.project_name}-node"
  shape               = var.shape
  availability_domain = element(local.offers, var.ad_index)

  dynamic "shape_config" {
    for_each = local.arm ? [1] : [] # the AMD shape has a fixed size
    content {
      ocpus         = 1
      memory_in_gbs = 6
    }
  }

  source_details {
    source_type             = "image"
    source_id               = data.oci_core_images.ubuntu.images[0].id
    boot_volume_size_in_gbs = 50
  }

  # A public IP is the free way out to Cloudflare and GHCR. Nothing can come in:
  # the subnet and NSG have no ingress rules.
  create_vnic_details {
    subnet_id        = var.subnet_id
    nsg_ids          = [var.nsg_id]
    assign_public_ip = true
    hostname_label   = "node"
  }

  instance_options {
    are_legacy_imds_endpoints_disabled = true
  }

  metadata = {
    ssh_authorized_keys = var.ssh_public_key
    user_data = base64encode(templatefile("${path.module}/cloud-init.yaml.tftpl", {
      oci_region       = var.oci_region
      api_release      = var.api_release
      tunnel_secret_id = var.tunnel_secret_id
      oci_cli_version  = var.oci_cli_version
      compose_gz       = base64gzip(file("${local.node_dir}/compose.yaml"))
      scrape_gz        = base64gzip(file("${local.node_dir}/scrape.yml"))
      scripts_gz       = { for f in local.scripts : f => base64gzip(file("${local.node_dir}/${f}")) }
      edge_url         = var.edge_url
    }))
  }

  lifecycle {
    # A new Ubuntu image alone must not rebuild the node; unattended-upgrades
    # patches it. And it stays in the availability domain that had room for it.
    ignore_changes = [source_details[0].source_id, availability_domain]
  }
}

# Only this instance may read the tunnel token.
resource "oci_identity_dynamic_group" "node" {
  compartment_id = var.tenancy_ocid
  name           = "${var.project_name}-node"
  description    = "alexkri.net control plane node"
  matching_rule  = "Any {instance.id = '${oci_core_instance.node.id}'}"
}

resource "oci_identity_policy" "node" {
  compartment_id = var.compartment_id
  name           = "${var.project_name}-node"
  description    = "The node may read the tunnel token, nothing else"
  statements = [
    "Allow dynamic-group ${oci_identity_dynamic_group.node.name} to read secret-bundles ${local.scope} where target.secret.id = '${var.tunnel_secret_id}'",
  ]
}
