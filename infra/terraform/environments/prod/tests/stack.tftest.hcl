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

run "nodes_are_spread_and_hold_no_secret" {
  command = apply

  assert {
    condition     = output.nodes["a"].availability_domain != output.nodes["b"].availability_domain
    error_message = "Nodes must sit in different availability domains."
  }

  assert {
    condition     = alltrue([for ud in values(module.compute.user_data) : !strcontains(base64decode(ud), "SECRET-TUNNEL-TOKEN")])
    error_message = "The tunnel token leaked into user_data."
  }

  assert {
    condition     = alltrue([for ud in values(module.compute.user_data) : length(ud) < 32000])
    error_message = "user_data exceeds the OCI metadata limit."
  }

  assert {
    condition     = alltrue([for ud in values(module.compute.user_data) : can(yamldecode(base64decode(ud)))])
    error_message = "cloud-init is not valid YAML."
  }
}

run "nodes_get_every_script_and_timer" {
  command = apply

  assert {
    condition = alltrue(flatten([for ud in values(module.compute.user_data) : [
      for f in ["lib.sh", "update.sh", "sync.sh", "drill.sh", "compose.yaml"] :
      contains([for w in yamldecode(base64decode(ud)).write_files : w.path], "/opt/alexkri/${f}")
    ]]))
    error_message = "A node script is missing from cloud-init."
  }
}

run "rejects_more_than_the_free_allowance" {
  command = plan
  variables {
    nodes = {
      a = { ad_index = 0, update_minute = 5, ocpus = 2, memory_gb = 12 }
      b = { ad_index = 1, update_minute = 35 }
    }
  }
  expect_failures = [var.nodes]
}

run "rejects_simultaneous_updates" {
  command = plan
  variables {
    nodes = {
      a = { ad_index = 0, update_minute = 5 }
      b = { ad_index = 1, update_minute = 5 }
    }
  }
  expect_failures = [var.nodes]
}

run "rejects_nodes_in_the_same_availability_domain" {
  command = plan
  variables {
    nodes = {
      a = { ad_index = 0, update_minute = 5 }
      b = { ad_index = 0, update_minute = 35 }
    }
  }
  expect_failures = [var.nodes]
}
