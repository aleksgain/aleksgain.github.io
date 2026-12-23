resource "oci_core_vcn" "this" {
  compartment_id = var.compartment_id
  cidr_blocks    = [var.vcn_cidr]
  display_name   = "${var.project_name}-vcn"
  dns_label      = replace(var.project_name, "-", "")
}

resource "oci_core_internet_gateway" "this" {
  compartment_id = var.compartment_id
  vcn_id         = oci_core_vcn.this.id
  display_name   = "${var.project_name}-igw"
  enabled        = true
}

resource "oci_core_route_table" "this" {
  compartment_id = var.compartment_id
  vcn_id         = oci_core_vcn.this.id
  display_name   = "${var.project_name}-rt"

  route_rules {
    network_entity_id = oci_core_internet_gateway.this.id
    destination       = "0.0.0.0/0"
    destination_type  = "CIDR_BLOCK"
    description       = "Outbound internet for cloudflared QUIC tunnel, OS updates, and GHCR pulls"
  }
}

# Lock down the default security list to egress-only; NSG below handles explicit rules.
resource "oci_core_default_security_list" "lockdown" {
  manage_default_resource_id = oci_core_vcn.this.default_security_list_id
  display_name               = "${var.project_name}-default-sl-egress-only"

  egress_security_rules {
    destination = "0.0.0.0/0"
    protocol    = "all"
    description = "Allow outbound traffic"
  }
}

resource "oci_core_subnet" "app" {
  compartment_id             = var.compartment_id
  vcn_id                     = oci_core_vcn.this.id
  cidr_block                 = var.subnet_cidr
  display_name               = "${var.project_name}-app-subnet"
  dns_label                  = "app"
  route_table_id             = oci_core_route_table.this.id
  prohibit_public_ip_on_vnic = false
}

# Strict Network Security Group: ZERO public HTTP/HTTPS inbound ports.
# Traffic arrives exclusively over outbound-initiated Cloudflare Tunnel.
resource "oci_core_network_security_group" "zero_ingress" {
  compartment_id = var.compartment_id
  vcn_id         = oci_core_vcn.this.id
  display_name   = "${var.project_name}-zero-ingress-nsg"
}

resource "oci_core_network_security_group_security_rule" "egress_all" {
  network_security_group_id = oci_core_network_security_group.zero_ingress.id
  direction                 = "EGRESS"
  protocol                  = "all"
  destination               = "0.0.0.0/0"
  destination_type          = "CIDR_BLOCK"
  description               = "Allow outbound QUIC/HTTPS/DNS for cloudflared and container updates"
}

# Optional emergency SSH rule — disabled by default (admin_ssh_cidrs = []).
resource "oci_core_network_security_group_security_rule" "optional_admin_ssh" {
  for_each = toset(var.admin_ssh_cidrs)

  network_security_group_id = oci_core_network_security_group.zero_ingress.id
  direction                 = "INGRESS"
  protocol                  = "6" # TCP
  source                    = each.value
  source_type               = "CIDR_BLOCK"
  description               = "Restricted admin SSH access"

  tcp_options {
    destination_port_range {
      min = 22
      max = 22
    }
  }
}
