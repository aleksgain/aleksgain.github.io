output "node" {
  value = module.compute.node
}

output "api_url" {
  value = "https://${var.api_domain}"
}

output "cloudflare_tunnel_id" {
  value = module.cloudflare.tunnel_id
}
