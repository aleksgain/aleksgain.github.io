// Command telemetry-api serves the live half of alexkri.net: a snapshot of the
// node it runs on, a request trace, and the evidence from drills and releases.
//
// Rule for this service: never invent a number. A value that cannot be
// measured is omitted (null), so the UI can say "unavailable".
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/netip"
	"os"
	"os/signal"
	"regexp"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// version is set at build time with -ldflags "-X main.version=<git sha>".
var version = "dev"

func envOr(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func main() {
	healthcheck := flag.Bool("healthcheck", false, "probe the local /healthz endpoint and exit")
	plan := flag.Bool("plan", false, "print tonight's drill: id kind victim unix-time")
	reportFlag := flag.Bool("report", false, "print this node's report from the running service")
	evidenceFlag := flag.Bool("evidence", false, "print the merged evidence from the running service")
	observeURL := flag.String("observe", "", "probe this URL during a drill and print the observation")
	flag.Parse()

	port := envOr("PORT", "8080")
	if *healthcheck {
		os.Exit(probe("http://127.0.0.1:" + port + "/healthz"))
	}

	metricsPort := envOr("METRICS_PORT", "9091")
	switch {
	case *plan:
		runPlan(os.Stdout)
		return
	case *reportFlag:
		os.Exit(fetch(os.Stdout, "http://127.0.0.1:"+metricsPort+"/report"))
	case *evidenceFlag:
		os.Exit(fetch(os.Stdout, "http://127.0.0.1:"+metricsPort+"/evidence"))
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	if *observeURL != "" {
		if err := runObserver(ctx, os.Stdout, *observeURL); err != nil {
			log.Fatal(err)
		}
		return
	}
	if version == brokenVersion || os.Getenv("DRILL_BROKEN") != "" {
		version = brokenVersion // set only in the image drill.sh builds to test the rollback
	}

	c := newCollector(envOr("NODE_NAME", "local"), envOr("OCI_REGION", "local"), envOr("VM_URL", ""), envOr("DATA_DIR", "/data"))
	go c.run(ctx)

	public := newServer(":"+port, publicHandler(c, newLimiter(2, 60)))
	// Metrics live on their own port, which the tunnel never routes to.
	internal := newServer(":"+metricsPort, internalHandler(c))

	for _, srv := range []*http.Server{public, internal} {
		go func() {
			if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
				log.Printf("listen %s: %v", srv.Addr, err)
				stop()
			}
		}()
	}
	log.Printf("telemetry-api %s: node=%s port=%s", version, c.node, port)

	<-ctx.Done()
	shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = public.Shutdown(shutdown)
	_ = internal.Shutdown(shutdown)
}

func newServer(addr string, h http.Handler) *http.Server {
	return &http.Server{
		Addr:              addr,
		Handler:           h,
		ReadHeaderTimeout: 3 * time.Second,
		ReadTimeout:       5 * time.Second,
		WriteTimeout:      5 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    16 << 10,
	}
}

func fetch(w io.Writer, url string) int {
	client := &http.Client{Timeout: 5 * time.Second}
	resp, err := client.Get(url)
	if err != nil {
		return 1
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return 1
	}
	if _, err := io.Copy(w, resp.Body); err != nil {
		return 1
	}
	return 0
}

func probe(url string) int {
	client := &http.Client{Timeout: 2 * time.Second}
	resp, err := client.Get(url)
	if err != nil {
		return 1
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return 1
	}
	return 0
}

func publicHandler(c *collector, l *limiter) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		if !localHealthcheck(r) {
			notFound(w)
			return
		}
		if version == brokenVersion || !c.healthy() {
			http.Error(w, `{"status":"stale"}`, http.StatusServiceUnavailable)
			return
		}
		writeJSON(w, []byte(`{"status":"ok"}`))
	})
	mux.HandleFunc("GET /api/evidence", func(w http.ResponseWriter, _ *http.Request) {
		body := c.evidenceBody()
		if body == nil {
			http.Error(w, `{"error":"warming up"}`, http.StatusServiceUnavailable)
			return
		}
		writeJSON(w, body)
	})
	mux.HandleFunc("GET /api/infra/live", func(w http.ResponseWriter, r *http.Request) {
		// The browser reports how long its previous poll took.
		if m := popRe.FindStringSubmatch(r.Header.Get("Cf-Ray")); m != nil {
			if ms, err := strconv.ParseFloat(r.URL.Query().Get("ms"), 64); err == nil {
				c.stats.visitorLatency(m[1], ms)
			}
		}
		body := c.snapshot()
		if body == nil {
			http.Error(w, `{"error":"warming up"}`, http.StatusServiceUnavailable)
			return
		}
		writeJSON(w, body)
	})
	mux.HandleFunc("GET /api/trace", func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		body, _ := json.Marshal(newTrace(c, r, start))
		w.Header().Set("Server-Timing", fmt.Sprintf("app;dur=%.3f", msSince(start)))
		writeJSON(w, body)
	})
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if k, ok := classify(r.URL.Path); ok {
			c.stats.probe(k)
		}
		notFound(w)
	})
	return withPublicHeaders(c.count(l.wrap(mux)))
}

func notFound(w http.ResponseWriter) {
	http.Error(w, `{"error":"not found"}`, http.StatusNotFound)
}

// localHealthcheck matches only the container's own health check. Visitors
// arrive from cloudflared, which runs in another container, so never over
// loopback. For them /healthz is a 404 like any other unknown path.
func localHealthcheck(r *http.Request) bool {
	if r.URL.Path != "/healthz" {
		return false
	}
	addr, err := netip.ParseAddrPort(r.RemoteAddr)
	return err == nil && addr.Addr().Unmap().IsLoopback()
}

// withPublicHeaders applies to every response, including 404 and 429, so a
// browser on alexkri.net can always read the status. The data is public and
// credential-free, which is why the origin is a plain wildcard.
func withPublicHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Access-Control-Allow-Origin", "*")
		h.Set("Timing-Allow-Origin", "*")
		h.Set("Cache-Control", "no-store")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
		next.ServeHTTP(w, r)
	})
}

type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (r *statusRecorder) WriteHeader(status int) {
	r.status = status
	r.ResponseWriter.WriteHeader(status)
}

// count leaves out health checks and our own drill probes, so traffic figures
// are about visitors.
func (c *collector) count(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if localHealthcheck(r) || r.UserAgent() == probeUserAgent {
			next.ServeHTTP(w, r)
			return
		}
		rec := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(rec, r)
		c.requests.add(time.Now())
		c.stats.response(rec.status)
	})
}

func writeJSON(w http.ResponseWriter, body []byte) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_, _ = w.Write(body)
}

type trace struct {
	Node      string  `json:"node"`
	Region    string  `json:"region"`
	Version   string  `json:"version"`
	EdgePop   *string `json:"edgePop"`
	Country   *string `json:"country"`
	ViaTunnel bool    `json:"viaTunnel"`
	ServerMs  float64 `json:"serverMs"`
	Timestamp string  `json:"timestamp"`
}

var (
	popRe     = regexp.MustCompile(`^[0-9a-f]{16}-([A-Z]{3})$`)
	countryRe = regexp.MustCompile(`^[A-Z][A-Z0-9]$`)
)

func newTrace(c *collector, r *http.Request, start time.Time) trace {
	t := trace{Node: c.node, Region: c.region, Version: version, Timestamp: start.UTC().Format(time.RFC3339Nano)}
	if m := popRe.FindStringSubmatch(r.Header.Get("Cf-Ray")); m != nil {
		t.EdgePop, t.ViaTunnel = &m[1], true
	}
	if cc := r.Header.Get("Cf-Ipcountry"); countryRe.MatchString(cc) {
		t.Country = &cc
	}
	t.ServerMs = msSince(start)
	return t
}

func msSince(start time.Time) float64 {
	return float64(time.Since(start).Microseconds()) / 1000
}
