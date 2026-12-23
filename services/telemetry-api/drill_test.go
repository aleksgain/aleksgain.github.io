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

func TestPlanCoversEveryKindOnBothNodes(t *testing.T) {
	seen := map[string]bool{}
	start := time.Date(2026, 12, 24, 1, 0, 0, 0, time.UTC)
	for i := range 6 {
		p := planFor(start.AddDate(0, 0, i))
		seen[p.Kind+p.Victim] = true
	}
	if len(seen) != 6 {
		t.Fatalf("six nights should cover 3 kinds x 2 nodes, got %v", seen)
	}
	if p := nextPlan(start.Add(2 * time.Hour)); p.ID != "2026-12-25" {
		t.Fatalf("after tonight's drill the next one is tomorrow, got %s", p.ID)
	}
}

func results(timeline string) []probeResult {
	out := make([]probeResult, len(timeline))
	for i := range timeline {
		out[i] = probeResult{mark: timeline[i], ms: 10}
	}
	return out
}

func night(kind, timeline string, fault int, extra ...event) drill {
	o := summarise(results(timeline), fault)
	at := time.Date(2026, 12, 24, 2, 20, 0, 0, time.UTC)
	events := append([]event{
		{Type: "drill", Node: "a", ID: "2026-12-24", Kind: kind, Outcome: "ran", At: at},
		{Type: "observation", Node: "b", ID: "2026-12-24", Kind: kind, Victim: "a", At: at, Observed: &o},
	}, extra...)
	return joinDrills(events)[0]
}

func TestVerdicts(t *testing.T) {
	rollback := event{Type: "release", Node: "a", Drill: true, Outcome: "rolled_back", At: time.Date(2026, 12, 24, 2, 21, 0, 0, time.UTC)}
	for _, tc := range []struct {
		name string
		got  drill
		want string
	}{
		{"failover with a short gap", night("connector-kill", "abab"+"xxxx"+"bbbbbb"+"abab", 4), "passed"},
		{"gap longer than predicted", night("connector-kill", "abab"+strings.Repeat("x", 61)+"bb", 4), "failed"},
		{"victim was never in use", night("connector-kill", "bbbb"+"bbbb", 4), "inconclusive"},
		{"already failing", night("connector-kill", "abxb"+"bbbb", 4), "inconclusive"},
		{"bad release rolled back", night("bad-release", "abab"+"bbbb"+"abab", 4, rollback), "passed"},
		{"bad release without rollback", night("bad-release", "abab"+"bbbb", 4), "failed"},
		{"broken version served", night("bad-release", "abab"+"b!bb"+"abab", 4, rollback), "failed"},
		{"observation cut short", night("api-crash", "abab", 4), "inconclusive"},
	} {
		if tc.got.Verdict != tc.want {
			t.Errorf("%s: got %s (%s), want %s", tc.name, tc.got.Verdict, tc.got.Reason, tc.want)
		}
	}
	if d := night("connector-kill", "abab"+"xxbbbb"+"abab", 4); d.VictimBackSeconds == nil || *d.VictimBackSeconds != 3 || d.Observation.LongestGapSeconds != 1 {
		t.Errorf("wrong timings: %+v", d)
	}
}

func TestHalfADrillProvesNothing(t *testing.T) {
	o := summarise(results("abab"), 2)
	ds := joinDrills([]event{
		{Type: "observation", ID: "2026-12-24", Kind: "api-crash", Victim: "a", Observed: &o},
		{Type: "drill", ID: "2026-12-25", Node: "b", Kind: "api-crash", Outcome: "ran"},
		{Type: "drill", ID: "2026-12-26", Node: "a", Kind: "api-crash", Outcome: "skipped", Reason: "peer is stale"},
	})
	if ds[0].Verdict != "skipped" || ds[1].Verdict != "inconclusive" || ds[2].Verdict != "inconclusive" {
		t.Fatalf("got %+v", ds)
	}
}

func TestObserveSeesFailuresAndTheBrokenVersion(t *testing.T) {
	n := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n++
		switch n {
		case 2:
			w.WriteHeader(http.StatusBadGateway)
		case 3:
			_, _ = w.Write([]byte(`{"node":"a","version":"drill-broken"}`))
		default:
			_, _ = w.Write([]byte(`{"node":"b","version":"x"}`))
		}
	}))
	defer srv.Close()
	o := observe(context.Background(), srv.URL, time.Now().Add(time.Second), 2*time.Second)
	if o.Timeline != "bx!b" || o.Failed != 1 || o.FaultAtProbe < 1 {
		t.Fatalf("got %+v", o)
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

func TestEvidenceMergesNodes(t *testing.T) {
	now := time.Date(2026, 12, 24, 12, 0, 0, 0, time.UTC)
	slots := func(n float64) []float64 {
		s := make([]float64, len(latencyBucketsMs)+1)
		s[3] = n
		return s
	}
	own := report{Node: "b", GeneratedAt: now, LatencySlots: map[string][]float64{"PRG": slots(3)}, Probes: []probeCount{{"/.git/config", "git", 1}}}
	peer := &report{Node: "a", GeneratedAt: now.Add(-time.Hour), LatencySlots: map[string][]float64{"PRG": slots(2), "VIE": {1}}, Probes: []probeCount{{"/.git/config", "git", 4}, {"", "git", 2}}}
	e := buildEvidence(own, peer, now)
	if len(e.Latency) != 1 || e.Latency[0].Samples != 5 || len(e.Probes) != 2 || e.Probes[0].Count != 5 {
		t.Fatalf("bad merge %+v", e)
	}
	if e.Nodes[0].Node != "a" || !e.Nodes[0].Stale || e.Nodes[1].Stale {
		t.Fatalf("bad nodes %+v", e.Nodes)
	}
}

func TestTrafficCountsVisitorsOnly(t *testing.T) {
	dir := t.TempDir()
	_ = os.WriteFile(filepath.Join(dir, "events.jsonl"), []byte("not json\n"+`{"type":"release","node":"a","outcome":"ok","at":"2026-12-24T01:05:00Z"}`+"\n"), 0o600)
	c := newCollector("a", "r", "", dir)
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
	if err := json.Unmarshal(get(h, "/api/evidence", nil).Body.Bytes(), &e); err != nil || len(e.Releases) != 1 || len(e.Nodes) != 1 {
		t.Fatalf("bad evidence %+v %v", e, err)
	}
}
