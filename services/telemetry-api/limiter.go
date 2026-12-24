package main

import (
	"net"
	"net/http"
	"net/netip"
	"os"
	"strings"
	"sync"
	"time"
)

// onCloudRun is set by Google. There, visitors arrive without Cloudflare in
// between, so Cf-* headers are whatever the visitor typed.
var onCloudRun = os.Getenv("K_SERVICE") != ""

// limiter is a token bucket per visitor. On the VM, cloudflared is the only peer
// that can reach this container and Cloudflare overwrites Cf-Connecting-Ip, so the
// header can be trusted. On Cloud Run, Google appends the real address to
// X-Forwarded-For, so only the last entry can.
type limiter struct {
	rate, burst float64
	maxClients  int
	now         func() time.Time

	mu      sync.Mutex
	clients map[string]*bucket
}

type bucket struct {
	tokens float64
	seen   time.Time
}

func newLimiter(rate, burst float64) *limiter {
	return &limiter{rate: rate, burst: burst, maxClients: 20_000, now: time.Now, clients: map[string]*bucket{}}
}

func (l *limiter) allow(key string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	b, ok := l.clients[key]
	if !ok {
		if len(l.clients) >= l.maxClients {
			l.evict(now)
		}
		b = &bucket{tokens: l.burst, seen: now}
		l.clients[key] = b
	}
	b.tokens = min(l.burst, b.tokens+now.Sub(b.seen).Seconds()*l.rate)
	b.seen = now
	if b.tokens < 1 {
		return false
	}
	b.tokens--
	return true
}

// evict drops visitors whose bucket has refilled; if none has, it starts over
// rather than grow without bound.
func (l *limiter) evict(now time.Time) {
	idle := time.Duration(l.burst / l.rate * float64(time.Second))
	for k, b := range l.clients {
		if now.Sub(b.seen) >= idle {
			delete(l.clients, k)
		}
	}
	if len(l.clients) >= l.maxClients {
		clear(l.clients)
	}
}

func (l *limiter) wrap(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !localHealthcheck(r) && !l.allow(clientKey(r)) {
			w.Header().Set("Retry-After", "5")
			http.Error(w, `{"error":"rate limited"}`, http.StatusTooManyRequests)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func clientKey(r *http.Request) string {
	raw := r.Header.Get("Cf-Connecting-Ip")
	if onCloudRun {
		hops := strings.Split(strings.Join(r.Header.Values("X-Forwarded-For"), ","), ",")
		raw = strings.TrimSpace(hops[len(hops)-1])
	}
	if raw == "" {
		raw, _, _ = net.SplitHostPort(r.RemoteAddr)
	}
	addr, err := netip.ParseAddr(raw)
	if err != nil {
		return "invalid"
	}
	if addr = addr.Unmap(); addr.Is6() {
		// One IPv6 visitor usually owns a whole /64.
		p, _ := addr.WithZone("").Prefix(64)
		return p.String()
	}
	return addr.String()
}
