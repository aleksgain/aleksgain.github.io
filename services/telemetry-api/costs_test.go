package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func fakeGoogle(t *testing.T, bill string) (*costs, *atomic.Int32) {
	calls := new(atomic.Int32)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Header.Get("Metadata-Flavor") == "Google" {
			_, _ = w.Write([]byte(`{"access_token":"tok"}`))
			return
		}
		if r.Header.Get("Authorization") != "Bearer tok" {
			t.Errorf("%s: no token", r.URL.Path)
		}
		switch {
		case strings.HasSuffix(r.URL.Path, "/queries"):
			if bill == "" {
				http.Error(w, `{"error":"no such table"}`, http.StatusNotFound)
				return
			}
			_, _ = w.Write([]byte(bill))
		case strings.Contains(r.URL.Query().Get("filter"), "request_count"):
			_, _ = w.Write([]byte(`{"timeSeries":[{"points":[{"value":{"int64Value":"43200"}}]}]}`))
		default:
			_, _ = w.Write([]byte(`{"timeSeries":[{"points":[{"value":{"doubleValue":1000}}]}]}`))
		}
	}))
	t.Cleanup(srv.Close)
	c := newCosts("some-project", "api")
	c.metadata, c.bigquery, c.monitoring = srv.URL, srv.URL, srv.URL
	return c, calls
}

func TestCosts(t *testing.T) {
	c, calls := fakeGoogle(t, `{"jobComplete":true,"rows":[{"f":[{"v":"CZK"},{"v":"1.5E-1"}]}]}`)
	col := newCollector("gcp", "r", "", t.TempDir())
	col.costs = c
	h := publicHandler(col, newLimiter(100, 100))
	want := `{"spend":[{"amount":0.15,"currency":"CZK"}],"pending":false,"requests":43200,"cpuSeconds":80}`
	for range 2 {
		if got := get(h, "/api/costs", nil).Body.String(); got != want {
			t.Fatalf("got %s, want %s", got, want)
		}
	}
	if calls.Load() != 4 {
		t.Fatalf("asked Google %d times, want 4: the second answer must be cached", calls.Load())
	}
}

func TestNoBillIsNotZero(t *testing.T) {
	for bill, pending := range map[string]string{"": "false", `{"jobComplete":true}`: "true", `{"jobComplete":false}`: "false"} {
		c, _ := fakeGoogle(t, bill)
		body, _ := json.Marshal(c.report(t.Context(), time.Date(2026, 12, 26, 12, 0, 0, 0, time.UTC)))
		if string(body) != `{"spend":null,"pending":`+pending+`,"requests":43200,"cpuSeconds":80}` {
			t.Errorf("%q: got %s", bill, body)
		}
	}
}

func TestCostsOnlyOnCloudRun(t *testing.T) {
	h := publicHandler(newCollector("oci", "r", "", t.TempDir()), newLimiter(100, 100))
	if code := get(h, "/api/costs", nil).Code; code != http.StatusNotFound {
		t.Fatalf("got %d, want 404", code)
	}
	if newCosts("", "api") != nil || newCosts("x` UNION", "api") != nil {
		t.Fatal("a project name that is not one must switch costs off")
	}
}
