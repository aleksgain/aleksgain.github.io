package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"io"
	"regexp"
	"sort"
	"strings"
	"sync"
)

// latencyBucketsMs are histogram upper bounds. Both nodes must share them, since
// their counts are added together.
var latencyBucketsMs = []float64{5, 10, 15, 20, 30, 40, 50, 75, 100, 150, 200, 300, 500, 1000, 2500}

// stats are the counters this service exports. No IP address, path or user agent
// is kept: only the Cloudflare location, a duration and a category.
type stats struct {
	mu       sync.Mutex
	requests map[string]uint64 // by status class
	probes   map[probeKey]uint64
	latency  map[string][]uint64 // by colo; one slot per bucket plus overflow
}

func newStats() *stats {
	return &stats{requests: map[string]uint64{}, probes: map[probeKey]uint64{}, latency: map[string][]uint64{}}
}

const maxColos = 500 // Cloudflare has roughly 350; this only bounds memory

func (s *stats) visitorLatency(colo string, ms float64) {
	if ms < 1 || ms > 10_000 {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	h, ok := s.latency[colo]
	if !ok {
		if len(s.latency) >= maxColos {
			return
		}
		h = make([]uint64, len(latencyBucketsMs)+1)
		s.latency[colo] = h
	}
	h[sort.SearchFloat64s(latencyBucketsMs, ms)]++
}

func (s *stats) response(status int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.requests[fmt.Sprintf("%dxx", status/100)]++
}

func (s *stats) probe(k probeKey) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.probes[k]++
}

// probeKey names a request for something that was never here. Path is filled only
// for the well-known paths in probes.json: anything else is counted by category,
// because a bot chooses its path and must not get to write on the site.
type probeKey struct{ category, path string }

//go:embed probes.json
var probesJSON []byte

var knownProbes = func() map[string]probeKey {
	var list []struct{ Path, Category string }
	if err := json.Unmarshal(probesJSON, &list); err != nil {
		panic(err)
	}
	out := make(map[string]probeKey, len(list))
	for _, p := range list {
		out[p.Path] = probeKey{p.Category, p.Path}
	}
	return out
}()

var probePatterns = []struct {
	category string
	re       *regexp.Regexp
}{
	{"secrets", regexp.MustCompile(`(?i)\.env|\.aws|credential|secret|\.pem|id_rsa|\.npmrc|config\.(json|ya?ml|php)`)},
	{"git", regexp.MustCompile(`(?i)/\.(git|svn|hg)`)},
	{"wordpress", regexp.MustCompile(`(?i)/wp-|/wordpress|xmlrpc\.php`)},
	{"admin", regexp.MustCompile(`(?i)admin|login|phpmyadmin|manager/html|/actuator|/console`)},
	{"backups", regexp.MustCompile(`(?i)\.(sql|bak|old|zip|tar|t?gz|7z)$`)},
	{"php", regexp.MustCompile(`(?i)\.php|/cgi-bin`)},
}

// classify returns false for paths that browsers and crawlers ask for anyway.
func classify(path string) (probeKey, bool) {
	switch path {
	case "/", "/favicon.ico", "/robots.txt":
		return probeKey{}, false
	}
	if k, ok := knownProbes[strings.TrimSuffix(strings.ToLower(path), "/")]; ok {
		return k, true
	}
	for _, p := range probePatterns {
		if p.re.MatchString(path) {
			return probeKey{category: p.category}, true
		}
	}
	return probeKey{category: "other"}, true
}

func (s *stats) write(w io.Writer) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, class := range []string{"2xx", "4xx", "5xx"} {
		// Exported from zero, so the first increase is not lost.
		fmt.Fprintf(w, "api_requests_total{class=%q} %d\n", class, s.requests[class])
	}
	for k, n := range s.probes {
		fmt.Fprintf(w, "api_probes_total{category=%q,path=%q} %d\n", k.category, k.path, n)
	}
	for colo, h := range s.latency {
		for i, n := range h {
			le := "+Inf"
			if i < len(latencyBucketsMs) {
				le = fmt.Sprintf("%.0f", latencyBucketsMs[i])
			}
			fmt.Fprintf(w, "visitor_latency_ms_slot{colo=%q,le=%q} %d\n", colo, le, n)
		}
	}
}

// quantile interpolates inside the bucket holding the q-th sample. Values beyond
// the last bound are reported as that bound.
func quantile(q float64, slots []float64) *float64 {
	total := 0.0
	for _, n := range slots {
		total += n
	}
	if total == 0 {
		return nil
	}
	rank, seen := q*total, 0.0
	for i, n := range slots {
		if n > 0 && seen+n >= rank {
			if i >= len(latencyBucketsMs) {
				break
			}
			low := 0.0
			if i > 0 {
				low = latencyBucketsMs[i-1]
			}
			return ptr(round(low+(latencyBucketsMs[i]-low)*(rank-seen)/n, 1))
		}
		seen += n
	}
	return ptr(latencyBucketsMs[len(latencyBucketsMs)-1])
}
