terraform {
  required_version = ">= 1.12.0"

  required_providers {
    oci = {
      source  = "oracle/oci"
      version = "~> 6.20"
    }
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.0"
    }
    tls = {
      source  = "hashicorp/tls"
      version = "~> 4.0"
    }
  }

  # Native OCI Object Storage backend, with state locking. The bucket comes from
  # infra/terraform/bootstrap:
  #   terraform init -backend-config=bucket=alexkri-tfstate \
  #     -backend-config=namespace=<ns> -backend-config=region=<region>
  backend "oci" {
    key = "prod/terraform.tfstate"
  }
}
