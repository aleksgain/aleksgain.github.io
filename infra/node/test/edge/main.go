// Stand-in for Cloudflare's tunnel in rehearse.sh. "connector" plays cloudflared
// on the node; "edge" is the public side.
package main

import (
	"log"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"time"
)

func proxy(target string) *httputil.ReverseProxy {
	u, err := url.Parse(target)
	if err != nil {
		log.Fatal(err)
	}
	p := httputil.NewSingleHostReverseProxy(u)
	p.Transport = &http.Transport{DisableKeepAlives: true, ResponseHeaderTimeout: 2 * time.Second}
	return p
}

func main() {
	if len(os.Args) < 2 || os.Args[1] != "edge" {
		log.Fatal(http.ListenAndServe(":7000", proxy("http://telemetry-api:8080")))
	}
	tunnel := proxy("http://connector:7000")
	log.Fatal(http.ListenAndServe(":80", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r.Header.Set("Cf-Ray", "8f0a1b2c3d4e5f60-PRG")
		tunnel.ServeHTTP(w, r)
	})))
}
