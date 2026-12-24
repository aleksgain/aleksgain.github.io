package main

import (
	"bufio"
	"context"
	"encoding/json"
	"math"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"time"
)

const (
	evidenceInterval = time.Minute
	statsWindow      = "7d"
	maxEvents        = 120
)

type tunnelStats struct {
	Connections int      `json:"connections"`
	Locations   []string `json:"locations"`
	RTTMs       *float64 `json:"rttMs"`
}

type probeCount struct {
	Path     string `json:"path"` // empty when the path is not a well-known one
	Category string `json:"category"`
	Count    int    `json:"count"`
}

type backendSummary struct {
	Up             bool         `json:"up"`
	Since          *time.Time   `json:"since"`
	Version        string       `json:"version"`
	HourlyRequests []int        `json:"hourlyRequests"` // last 24 h, oldest first; null if unknown
	Tunnel         *tunnelStats `json:"tunnel"`
}

type coloLatency struct {
	Colo    string   `json:"colo"`
	Samples int      `json:"samples"`
	P50Ms   *float64 `json:"p50Ms"`
	P95Ms   *float64 `json:"p95Ms"`
}

// evidence mirrors Evidence in src/lib/evidence.ts. The Worker collects this every
// minute and publishes it with its own half. Visitors only get this version when
// the Worker is down, so what only the Worker knows stays empty or null.
type evidence struct {
	GeneratedAt   time.Time                 `json:"generatedAt"`
	Source        string                    `json:"source"`
	Backends      map[string]backendSummary `json:"backends"`
	DrillsEnabled *bool                     `json:"drillsEnabled"`
	Watching      *string                   `json:"watching"`
	NextDrill     drillPlan                 `json:"nextDrill"`
	Drills        []struct{}                `json:"drills"`
	Releases      []event                   `json:"releases"`
	Latency       map[string][]coloLatency  `json:"latency"`
	Probes        []probeCount              `json:"probes"`
	Events        []event                   `json:"events"`
}

func (c *collector) buildEvidence(ctx context.Context, now time.Time) evidence {
	self := backendSummary{Up: true, Version: version}
	e := evidence{
		GeneratedAt: now.UTC(), Source: c.node, NextDrill: nextPlan(now),
		Drills: []struct{}{}, Releases: []event{}, Probes: []probeCount{},
		Events: readEvents(filepath.Join(c.dataDir, "events.jsonl")),
	}
	latency := []coloLatency{}
	if c.tsdb.base != "" {
		self.HourlyRequests = c.tsdb.hourlyRequests(ctx, now)
		self.Tunnel = c.tsdb.tunnel(ctx)
		latency = summariseLatency(c.tsdb.latencySlots(ctx))
		e.Probes = append(e.Probes, c.tsdb.probes(ctx)...)
	}
	e.Backends = map[string]backendSummary{c.node: self}
	e.Latency = map[string][]coloLatency{c.node: latency}
	sort.Slice(e.Probes, func(i, j int) bool {
		a, b := e.Probes[i], e.Probes[j]
		return a.Count > b.Count || a.Count == b.Count && a.Category+a.Path < b.Category+b.Path
	})
	for _, ev := range e.Events {
		if ev.Type == "release" {
			e.Releases = append(e.Releases, ev)
		}
	}
	sort.Slice(e.Releases, func(i, j int) bool { return e.Releases[i].At.After(e.Releases[j].At) })
	e.Releases = e.Releases[:min(len(e.Releases), 20)]
	return e
}

func summariseLatency(slots map[string][]float64) []coloLatency {
	out := []coloLatency{}
	for colo, h := range slots {
		total := 0.0
		for _, n := range h {
			total += n
		}
		if total >= 1 {
			out = append(out, coloLatency{colo, int(math.Round(total)), quantile(0.5, h), quantile(0.95, h)})
		}
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].Samples > out[j].Samples || out[i].Samples == out[j].Samples && out[i].Colo < out[j].Colo
	})
	return out
}

func readEvents(path string) []event {
	out := []event{}
	f, err := os.Open(path)
	if err != nil {
		return out
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	sc.Buffer(nil, 1<<20)
	for sc.Scan() {
		var e event
		if json.Unmarshal(sc.Bytes(), &e) == nil && e.Type != "" {
			out = append(out, e)
		}
	}
	return out[max(0, len(out)-maxEvents):]
}

// Queries below use increase_pure, which counts a new series from zero. Plain
// increase takes its first value as the baseline and would drop the first visitors
// from every location.
func (t *tsdb) latencySlots(ctx context.Context) map[string][]float64 {
	res, err := t.get(ctx, "/api/v1/query", url.Values{"query": {`sum by (colo, le) (increase_pure(visitor_latency_ms_slot[` + statsWindow + `]))`}})
	if err != nil {
		return nil
	}
	out := map[string][]float64{}
	for _, r := range res.Data.Result {
		i := len(latencyBucketsMs)
		if le := r.Metric["le"]; le != "+Inf" {
			bound, err := strconv.ParseFloat(le, 64)
			if err != nil {
				continue
			}
			if i = slices.Index(latencyBucketsMs, bound); i < 0 {
				continue
			}
		}
		colo := r.Metric["colo"]
		if out[colo] == nil {
			out[colo] = make([]float64, len(latencyBucketsMs)+1)
		}
		if v, ok := sampleValue(r.Value); ok {
			out[colo][i] = math.Round(v)
		}
	}
	return out
}

func (t *tsdb) probes(ctx context.Context) []probeCount {
	res, err := t.get(ctx, "/api/v1/query", url.Values{"query": {`sum by (category, path) (increase_pure(api_probes_total[` + statsWindow + `]))`}})
	if err != nil {
		return nil
	}
	var out []probeCount
	for _, r := range res.Data.Result {
		if v, ok := sampleValue(r.Value); ok && v >= 0.5 {
			out = append(out, probeCount{r.Metric["path"], r.Metric["category"], int(math.Round(v))})
		}
	}
	return out
}

func (t *tsdb) hourlyRequests(ctx context.Context, now time.Time) []int {
	res, err := t.get(ctx, "/api/v1/query_range", url.Values{
		"query": {`sum(increase_pure(api_requests_total[1h]))`},
		"start": {strconv.FormatInt(now.Add(-23*time.Hour).Unix(), 10)},
		"end":   {strconv.FormatInt(now.Unix(), 10)},
		"step":  {"3600"},
	})
	if err != nil || len(res.Data.Result) == 0 {
		return nil
	}
	var out []int
	for _, p := range res.Data.Result[0].Values {
		if v, ok := sampleValue(p); ok {
			out = append(out, int(math.Round(v)))
		}
	}
	return out
}

var locationRe = regexp.MustCompile(`^[a-z]{3}[0-9]{2}$`)

func (t *tsdb) tunnel(ctx context.Context) *tunnelStats {
	conns, err := t.byJob(ctx, `cloudflared_tunnel_ha_connections`)
	if err != nil {
		return nil
	}
	n, ok := conns["cloudflared"]
	if !ok {
		return nil
	}
	s := &tunnelStats{Connections: int(n), Locations: []string{}}
	if rtt, err := t.byJob(ctx, `avg by (job) (quic_client_smoothed_rtt)`); err == nil {
		if v, ok := rtt["cloudflared"]; ok && v > 0 {
			s.RTTMs = ptr(round(v, 1))
		}
	}
	if res, err := t.get(ctx, "/api/v1/query", url.Values{"query": {`cloudflared_tunnel_server_locations > 0`}}); err == nil {
		for _, r := range res.Data.Result {
			if loc := r.Metric["edge_location"]; locationRe.MatchString(loc) && !slices.Contains(s.Locations, loc) {
				s.Locations = append(s.Locations, loc)
			}
		}
		sort.Strings(s.Locations)
	}
	return s
}
