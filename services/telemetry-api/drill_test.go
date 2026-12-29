package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestPlanMatchesTheWorker(t *testing.T) {
	// The same dates are checked in services/edge/test/edge.test.ts.
	start := time.Date(2027, 1, 8, 23, 59, 59, 0, time.UTC)
	for i, kind := range strings.Fields("disk-full rebuild api-crash slow registry-gone bad-release connector-kill worker-gone reboot") {
		now := start.AddDate(0, 0, i)
		if p := planFor(now); p.ID != now.Format(time.DateOnly) || p.Kind != kind || p.At != now.Truncate(24*time.Hour).Add(2*time.Hour+20*time.Minute) {
			t.Errorf("got %+v, want %s", p, kind)
		}
	}
	if p := nextPlan(time.Date(2026, 12, 25, 2, 20, 0, 0, time.UTC)); p.ID != "2026-12-26" {
		t.Errorf("once the drill has started the next one is tomorrow, got %s", p.ID)
	}
}

func TestQuantile(t *testing.T) {
	slots := make([]float64, len(latencyBucketsMs)+1)
	if quantile(0.5, slots) != nil {
		t.Fatal("no samples, no quantile")
	}
	slots[1] = 100 // all between 5 and 10 ms
	if got := *quantile(0.5, slots); got != 7.5 {
		t.Fatalf("got %v, want 7.5", got)
	}
	slots[len(slots)-1] = 1000
	if got := *quantile(0.95, slots); got != 2500 {
		t.Fatalf("overflow should clamp to 2500, got %v", got)
	}
}

func TestClassify(t *testing.T) {
	for path, want := range map[string]probeKey{
		"/.env": {"secrets", "/.env"}, "/WP-Login.php": {"wordpress", "/wp-login.php"}, "/admin/": {"admin", "/admin"},
		"/wp-content/x.php": {"wordpress", ""}, "/<script>": {"other", ""}, "/old.sql": {"backups", ""},
	} {
		if got, ok := classify(path); !ok || got != want {
			t.Errorf("%s: got %+v, want %+v", path, got, want)
		}
	}
	if _, ok := classify("/favicon.ico"); ok {
		t.Error("a favicon request is not a probe")
	}
}

func TestSummariseLatency(t *testing.T) {
	h := make([]float64, len(latencyBucketsMs)+1)
	h[3] = 5
	got := summariseLatency(map[string][]float64{"VIE": h, "PRG": h, "XXX": make([]float64, len(h))})
	if len(got) != 2 || got[0].Colo != "PRG" || got[0].Samples != 5 {
		t.Fatalf("got %+v", got)
	}
}

func TestTrafficCountsVisitorsOnly(t *testing.T) {
	dir := t.TempDir()
	_ = os.WriteFile(filepath.Join(dir, "events.jsonl"), []byte("not json\n"+`{"type":"release","outcome":"ok","at":"2026-12-24T01:05:00Z"}`+"\n"+`{"type":"drill","id":"2026-12-24","outcome":"ran","at":"2026-12-24T02:20:00Z"}`+"\n"), 0o600)
	c := newCollector("oci", "r", "", dir)
	h := publicHandler(c, newLimiter(1, 100))
	ray := map[string]string{"Cf-Ray": "8f0a1b2c3d4e5f60-PRG"}
	get(h, "/api/infra/live?ms=12.5", ray)
	get(h, "/api/infra/live?ms=99999", ray)
	get(h, "/api/infra/live?ms=12.5", nil) // no Cloudflare location, no sample
	get(h, "/.env", nil)
	local := httptest.NewRequest(http.MethodGet, "/healthz", nil)
	local.RemoteAddr = "127.0.0.1:50000"
	h.ServeHTTP(httptest.NewRecorder(), local)
	get(h, "/api/trace", map[string]string{"User-Agent": probeUserAgent})
	if got := c.requests.count(time.Now()); got != 4 {
		t.Fatalf("got %d requests, want 4", got)
	}
	var out strings.Builder
	c.stats.write(&out)
	for _, want := range []string{`api_probes_total{category="secrets",path="/.env"} 1`, `visitor_latency_ms_slot{colo="PRG",le="15"} 1`, `visitor_latency_ms_slot{colo="PRG",le="+Inf"} 0`} {
		if !strings.Contains(out.String(), want) {
			t.Errorf("missing %s in\n%s", want, out.String())
		}
	}
	c.refreshEvidence(context.Background(), time.Now())
	var e evidence
	if err := json.Unmarshal(get(h, "/api/evidence", nil).Body.Bytes(), &e); err != nil || len(e.Releases) != 1 || len(e.Events) != 2 || !e.Backends["oci"].Up || e.Source != "oci" {
		t.Fatalf("bad evidence %+v %v", e, err)
	}
}
