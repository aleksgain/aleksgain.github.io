// Stand-in for Cloudflare in rehearse.sh. "connector" plays cloudflared on a node;
// "edge" sends each request to a random connector and, like the real thing, needs
// a moment to notice that one has gone.
package main

import (
	"log"
	"math/rand/v2"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"sync"
	"time"
)

func proxy(target string) *httputil.ReverseProxy {
	u, err := url.Parse(target)
	if err != nil {
		log.Fatal(err)
	}
	return httputil.NewSingleHostReverseProxy(u)
}

func main() {
	if len(os.Args) < 2 || os.Args[1] != "edge" {
		log.Fatal(http.ListenAndServe(":7000", proxy("http://telemetry-api:8080")))
	}
	var mu sync.Mutex
	downUntil := map[string]time.Time{}
	connectors := map[string]*httputil.ReverseProxy{}
	for _, name := range []string{"connector-a", "connector-b"} {
		p := proxy("http://" + name + ":7000")
		p.Transport = &http.Transport{DisableKeepAlives: true, ResponseHeaderTimeout: 2 * time.Second}
		p.ErrorHandler = func(w http.ResponseWriter, _ *http.Request, _ error) {
			mu.Lock()
			downUntil[name] = time.Now().Add(3 * time.Second)
			mu.Unlock()
			w.WriteHeader(http.StatusBadGateway)
		}
		connectors[name] = p
	}
	log.Fatal(http.ListenAndServe(":80", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var up []string
		mu.Lock()
		for name := range connectors {
			if time.Now().After(downUntil[name]) {
				up = append(up, name)
			}
		}
		mu.Unlock()
		if len(up) == 0 {
			w.WriteHeader(http.StatusBadGateway)
			return
		}
		r.Header.Set("Cf-Ray", "8f0a1b2c3d4e5f60-PRG")
		connectors[up[rand.IntN(len(up))]].ServeHTTP(w, r)
	})))
}
