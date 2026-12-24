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

func get(h http.Handler, path string, headers map[string]string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(http.MethodGet, path, nil)
	for k, v := range headers {
		r.Header.Set(k, v)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func TestCPUPercent(t *testing.T) {
	if got := cpuPercent(cpuSample{idle: 50, total: 100}, cpuSample{idle: 125, total: 200}); got == nil || *got != 25 {
		t.Fatalf("got %v, want 25", got)
	}
	if got := cpuPercent(cpuSample{}, cpuSample{idle: 1, total: 2}); got != nil {
		t.Fatalf("first sample must be unavailable, got %v", *got)
	}
}

func TestMissingHostFilesAreNotInvented(t *testing.T) {
	missing := filepath.Join(t.TempDir(), "nope")
	if used, total := readMemory(missing); used != nil || total != nil {
		t.Fatal("memory must be nil when unreadable")
	}
	if readFirstFloat(missing) != nil {
		t.Fatal("load/uptime must be nil when unreadable")
	}
	bad := filepath.Join(t.TempDir(), "stat")
	_ = os.WriteFile(bad, []byte("garbage\n"), 0o600)
	if _, err := readCPU(bad); err == nil {
		t.Fatal("want an error for a malformed stat file")
	}
}

func TestTSDBDownReportsUnknown(t *testing.T) {
	hist, services := newTSDB("http://127.0.0.1:1").collect(context.Background())
	if hist != nil {
		t.Fatal("history must be nil when the TSDB is down")
	}
	for _, s := range services {
		want := "unknown"
		if s.Name == "victoriametrics" {
			want = "down"
		}
		if s.State != want {
			t.Errorf("%s: got %s, want %s", s.Name, s.State, want)
		}
	}
}

func TestTSDBCollect(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/v1/query_range" {
			_, _ = w.Write([]byte(`{"data":{"result":[{"values":[[1,"10"],[2,"12.34"]]}]}}`))
			return
		}
		v := map[string]string{"up": "1", "process_resident_memory_bytes": "33554432"}[r.URL.Query().Get("query")]
		if v == "" {
			v = "90"
		}
		_, _ = w.Write([]byte(`{"data":{"result":[
			{"metric":{"job":"cloudflared"},"value":[1,"` + v + `"]},
			{"metric":{"job":"node-exporter"},"value":[1,"0"]}]}}`))
	}))
	defer srv.Close()
	hist, services := newTSDB(srv.URL).collect(context.Background())
	if hist == nil || len(hist.CPU) != 2 || hist.CPU[1] != 12.3 {
		t.Fatalf("bad history %+v", hist)
	}
	if s := services[0]; s.State != "up" || *s.MemoryMb != 32 || *s.UptimeSeconds != 90 {
		t.Fatalf("bad cloudflared %+v", s)
	}
	if services[1].State != "unknown" || services[2].State != "down" || services[2].MemoryMb != nil {
		t.Fatalf("bad states %+v", services)
	}
}

func TestSlidingCounterForgets(t *testing.T) {
	var c slidingCounter
	base := time.Unix(1_000_000, 0)
	for range 300 {
		c.add(base)
	}
	if got := c.count(base.Add(59 * time.Second)); got != 300 {
		t.Fatalf("got %d, want 300", got)
	}
	if got := c.count(base.Add(60 * time.Second)); got != 0 {
		t.Fatalf("got %d, want 0 after a minute", got)
	}
}

func TestLimiterIsPerVisitor(t *testing.T) {
	l := newLimiter(1, 2)
	now := time.Unix(0, 0)
	l.now = func() time.Time { return now }
	if !l.allow("a") || !l.allow("a") || l.allow("a") {
		t.Fatal("burst of 2 expected")
	}
	if !l.allow("b") {
		t.Fatal("one visitor must not throttle another")
	}
	now = now.Add(time.Second)
	if !l.allow("a") {
		t.Fatal("bucket should refill")
	}
}

func TestLimiterIsBounded(t *testing.T) {
	l := newLimiter(1, 2)
	l.maxClients = 10
	for i := range 1000 {
		l.allow(string(rune(i)))
	}
	if len(l.clients) > 10 {
		t.Fatalf("grew to %d clients", len(l.clients))
	}
}

func TestClientKeyGroupsIPv6(t *testing.T) {
	key := func(ip string) string {
		r := httptest.NewRequest(http.MethodGet, "/", nil)
		r.Header.Set("Cf-Connecting-Ip", ip)
		return clientKey(r)
	}
	if key("2001:db8::1") != key("2001:db8::ffff") || key("2001:db8::1") == key("2001:db8:0:1::1") {
		t.Fatal("IPv6 should group by /64")
	}
}

func TestPublicEndpoints(t *testing.T) {
	c := newCollector("a", "eu-frankfurt-1", "", t.TempDir())
	h := publicHandler(c, newLimiter(1, 3))
	if w := get(h, "/api/infra/live", nil); w.Code != http.StatusServiceUnavailable {
		t.Fatalf("before the first sample: got %d, want 503", w.Code)
	}
	_, services := c.tsdb.collect(context.Background())
	c.refresh(nil, nil, services)

	w := get(h, "/api/infra/live", nil)
	var live map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &live); err != nil || live["node"] != "a" || live["history"] != nil || live["cpuPercent"] != nil {
		t.Fatalf("bad payload %s", w.Body)
	}
	if w.Header().Get("Access-Control-Allow-Origin") != "*" {
		t.Fatal("CORS header missing")
	}

	w = get(h, "/api/trace", map[string]string{"Cf-Ray": "8f0a1b2c3d4e5f60-PRG", "Cf-Ipcountry": "CZ"})
	if !strings.Contains(w.Body.String(), `"edgePop":"PRG"`) || !strings.Contains(w.Body.String(), `"viaTunnel":true`) {
		t.Fatalf("bad trace %s", w.Body)
	}

	w = get(h, "/api/trace", nil)
	if w.Code != http.StatusTooManyRequests || w.Header().Get("Access-Control-Allow-Origin") != "*" {
		t.Fatalf("want a readable 429, got %d", w.Code)
	}
	if w := get(h, "/metrics", map[string]string{"Cf-Connecting-Ip": "198.51.100.7"}); w.Code != http.StatusNotFound {
		t.Fatal("metrics must not be public")
	}
}

func TestTraceIgnoresForgedHeaders(t *testing.T) {
	r := httptest.NewRequest(http.MethodGet, "/", nil)
	r.Header.Set("Cf-Ray", "<script>-PRG")
	r.Header.Set("Cf-Ipcountry", "<b>")
	got := newTrace(newCollector("a", "r", "", ""), r, time.Now())
	if got.EdgePop != nil || got.Country != nil || got.ViaTunnel {
		t.Fatalf("accepted forged headers: %+v", got)
	}
}

func TestHealthzIsLocalOnly(t *testing.T) {
	h := publicHandler(newCollector("a", "r", "", t.TempDir()), newLimiter(0.001, 2))
	hit := func(remote string) int {
		r := httptest.NewRequest(http.MethodGet, "/healthz", nil)
		r.RemoteAddr = remote
		// A visitor claiming to be local must not be believed.
		r.Header.Set("Cf-Connecting-Ip", "127.0.0.1")
		r.Header.Set("X-Forwarded-For", "127.0.0.1")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w.Code
	}
	// 503 is the real handler: this collector has no sample yet.
	for range 5 {
		if got := hit("127.0.0.1:50000"); got != http.StatusServiceUnavailable {
			t.Fatalf("local health check: got %d, want 503", got)
		}
	}
	for i, want := range []int{404, 404, 429} {
		if got := hit("172.18.0.3:50000"); got != want {
			t.Errorf("visitor request %d: got %d, want %d", i+1, got, want)
		}
	}
}

func TestCloudRunIgnoresCloudflareHeaders(t *testing.T) {
	onCloudRun = true
	defer func() { onCloudRun = false }()
	r := httptest.NewRequest(http.MethodGet, "/api/trace", nil)
	r.Header.Set("Cf-Connecting-Ip", "1.1.1.1")
	r.Header.Set("Cf-Ray", "8f0a1b2c3d4e5f60-PRG")
	r.Header.Set("X-Forwarded-For", "2.2.2.2, 3.3.3.3")
	if got := clientKey(r); got != "3.3.3.3" {
		t.Errorf("client %s, want the address Google saw", got)
	}
	if got := newTrace(newCollector("gcp", "us-east1", "", ""), r, time.Now()); got.ViaTunnel || got.EdgePop != nil {
		t.Errorf("believed a forged Cloudflare header: %+v", got)
	}
}
