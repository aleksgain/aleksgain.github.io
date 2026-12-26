# Runs offline against mocked providers: terraform test
mock_provider "cloudflare" {
  mock_data "cloudflare_zero_trust_tunnel_cloudflared_token" {
    defaults = { token = "SECRET-TUNNEL-TOKEN" }
  }
}

mock_provider "oci" {
  mock_data "oci_identity_availability_domains" {
    defaults = {
      availability_domains = [
        { name = "AD-1", id = "1", compartment_id = "t" },
        { name = "AD-2", id = "2", compartment_id = "t" },
        { name = "AD-3", id = "3", compartment_id = "t" },
      ]
    }
  }
  # Like Frankfurt: Arm everywhere, the AMD shape in one place.
  mock_data "oci_core_shapes" {
    defaults = { shapes = [{ name = "VM.Standard.A1.Flex" }] }
  }
  override_data {
    target = module.compute.data.oci_core_shapes.by_ad["AD-3"]
    values = { shapes = [{ name = "VM.Standard.A1.Flex" }, { name = "VM.Standard.E2.1.Micro" }] }
  }
  mock_data "oci_core_images" {
    defaults = { images = [{ id = "image" }] }
  }
}

variables {
  tenancy_ocid          = "ocid1.tenancy.oc1..t"
  user_ocid             = "u"
  fingerprint           = "f"
  private_key_path      = "/dev/null"
  compartment_id        = "ocid1.compartment.oc1..c"
  ssh_public_key        = "ssh-ed25519 AAAA"
  cloudflare_account_id = "acc"
  cloudflare_zone_id    = "zone"
}

run "arm_node_can_go_anywhere" {
  command = plan
  variables {
    shape    = "VM.Standard.A1.Flex"
    ad_index = 1
  }
  assert {
    condition     = output.node.availability_domain == "AD-2"
    error_message = "ad_index should pick the second availability domain."
  }
}

run "amd_node" {
  command = apply

  assert {
    condition     = output.node.availability_domain == "AD-3" && output.node.shape == "VM.Standard.E2.1.Micro"
    error_message = "The AMD node must go where the shape exists."
  }

  assert {
    condition     = !strcontains(base64decode(module.compute.user_data), "SECRET-TUNNEL-TOKEN")
    error_message = "The tunnel token leaked into user_data."
  }

  assert {
    condition     = one(module.costs.statements) == "Allow group alexkri-cp-costs to read usage-report in tenancy"
    error_message = "The costs user may read cost reports and nothing else."
  }

  assert {
    condition     = strcontains(jsondecode(output.worker_costs_secret).key, "BEGIN PRIVATE KEY")
    error_message = "The Worker needs a PKCS#8 key."
  }

  assert {
    condition     = length(module.compute.user_data) < 32000
    error_message = "user_data exceeds the OCI metadata limit."
  }

  assert {
    condition = alltrue([
      for f in ["lib.sh", "update.sh", "drill.sh", "compose.yaml", "scrape.yml"] :
      contains([for w in yamldecode(base64decode(module.compute.user_data)).write_files : w.path], "/opt/alexkri/${f}")
    ])
    error_message = "cloud-init is not valid YAML, or a script is missing."
  }
}

run "an_existing_node_never_moves" {
  command = plan
  variables { ad_index = 1 }
  assert {
    condition     = output.node.availability_domain == "AD-3"
    error_message = "ad_index must not touch a node that exists."
  }
}

run "rejects_paid_shapes" {
  command = plan
  variables { shape = "VM.Standard.E5.Flex" }
  expect_failures = [var.shape]
}
