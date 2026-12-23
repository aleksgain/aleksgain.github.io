output "tunnel_id" {
  value = cloudflare_zero_trust_tunnel_cloudflared.api.id
}

output "tunnel_token" {
  value     = data.cloudflare_zero_trust_tunnel_cloudflared_token.api.token
  sensitive = true
}
