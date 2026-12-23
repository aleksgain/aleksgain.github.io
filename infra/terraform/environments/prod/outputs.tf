output "nodes" {
  value = module.compute.nodes
}

output "api_url" {
  value = "https://${var.api_domain}"
}

output "cloudflare_tunnel_id" {
  value = module.cloudflare.tunnel_id
}
