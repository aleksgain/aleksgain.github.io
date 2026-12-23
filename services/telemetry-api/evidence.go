package main

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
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
	peerStaleAfter   = 30 * time.Minute // reports are exchanged every 10 minutes
)

type tunnelStats struct {
	Connections int      `json:"connections"`
	Locations   []string `json:"locations"`
	RTTMs       *float64 `json:"rttMs"`
}

// report is what one node knows. sync.sh stores it in Object Storage, where the
// other node picks it up, so evidence survives a rebuild without any inbound port.
type report struct {
	Node           string               `json:"node"`
	GeneratedAt    time.Time            `json:"generatedAt"`
	Version        string               `json:"version"`
	Healthy        bool                 `json:"healthy"`
	LatencySlots   map[string][]float64 `json:"latencySlots"`
	Probes         []probeCount         `json:"probes"`
	HourlyRequests []int                `json:"hourlyRequests"` // last 24 h, oldest first; null if unknown
	Tunnel         *tunnelStats         `json:"tunnel"`
	Events         []event              `json:"events"`
}

type probeCount struct {
	Path     string `json:"path"` // empty when the path is not a well-known one
	Category string `json:"category"`
	Count    int    `json:"count"`
}

type nodeSummary struct {
	Node           string       `json:"node"`
	GeneratedAt    time.Time    `json:"generatedAt"`
	Version        string       `json:"version"`
	Stale          bool         `json:"stale"`
	HourlyRequests []int        `json:"hourlyRequests"`
	Tunnel         *tunnelStats `json:"tunnel"`
}

type coloLatency struct {
	Colo    string   `json:"colo"`
	Samples int      `json:"samples"`
	P50Ms   *float64 `json:"p50Ms"`
	P95Ms   *float64 `json:"p95Ms"`
}

type evidence struct {
	GeneratedAt time.Time     `json:"generatedAt"`
	Nodes       []nodeSummary `json:"nodes"`
	NextDrill   drillPlan     `json:"nextDrill"`
	Drills      []drill       `json:"drills"`
	Releases    []event       `json:"releases"`
	Latency     []coloLatency `json:"latency"`
	Probes      []probeCount  `json:"probes"`
}

func (c *collector) buildReport(ctx context.Context, now time.Time) report {
	r := report{Node: c.node, GeneratedAt: now.UTC(), Version: version, Healthy: c.healthy(), Events: readEvents(filepath.Join(c.dataDir, "events.jsonl"))}
	if c.tsdb.base != "" {
		r.LatencySlots = c.tsdb.latencySlots(ctx)
		r.Probes = c.tsdb.probes(ctx)
		r.HourlyRequests = c.tsdb.hourlyRequests(ctx, now)
		r.Tunnel = c.tsdb.tunnel(ctx)
	}
	return r
}

func buildEvidence(own report, peer *report, now time.Time) evidence {
	reports := []report{own}
	if peer != nil && peer.Node != own.Node {
		reports = append(reports, *peer)
	}
	sort.Slice(reports, func(i, j int) bool { return reports[i].Node < reports[j].Node })

	e := evidence{GeneratedAt: now.UTC(), NextDrill: nextPlan(now), Releases: []event{}, Latency: []coloLatency{}, Probes: []probeCount{}}
	probes := map[probeKey]int{}
	merged := map[string][]float64{}
	var events []event
	for _, r := range reports {
		e.Nodes = append(e.Nodes, nodeSummary{r.Node, r.GeneratedAt, r.Version, now.Sub(r.GeneratedAt) > peerStaleAfter, r.HourlyRequests, r.Tunnel})
		events = append(events, r.Events...)
		for _, p := range r.Probes {
			probes[probeKey{p.Category, p.Path}] += p.Count
		}
		for colo, slots := range r.LatencySlots {
			if len(slots) != len(latencyBucketsMs)+1 {
				continue // written by a version with other buckets
			}
			if merged[colo] == nil {
				merged[colo] = make([]float64, len(slots))
			}
			for i, n := range slots {
				merged[colo][i] += n
			}
		}
	}
	for k, n := range probes {
		e.Probes = append(e.Probes, probeCount{k.path, k.category, n})
	}
	sort.Slice(e.Probes, func(i, j int) bool {
		a, b := e.Probes[i], e.Probes[j]
		return a.Count > b.Count || a.Count == b.Count && a.Category+a.Path < b.Category+b.Path
	})
	for colo, slots := range merged {
		total := 0.0
		for _, n := range slots {
			total += n
		}
		if total >= 1 {
			e.Latency = append(e.Latency, coloLatency{colo, int(math.Round(total)), quantile(0.5, slots), quantile(0.95, slots)})
		}
	}
	sort.Slice(e.Latency, func(i, j int) bool {
		a, b := e.Latency[i], e.Latency[j]
		return a.Samples > b.Samples || a.Samples == b.Samples && a.Colo < b.Colo
	})
	e.Drills = joinDrills(events)
	for _, ev := range events {
		if ev.Type == "release" {
			e.Releases = append(e.Releases, ev)
		}
	}
	sort.Slice(e.Releases, func(i, j int) bool { return e.Releases[i].At.After(e.Releases[j].At) })
	e.Drills = e.Drills[:min(len(e.Drills), 30)]
	e.Releases = e.Releases[:min(len(e.Releases), 20)]
	return e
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

func readReport(path string) *report {
	f, err := os.Open(path)
	if err != nil {
		return nil
	}
	defer f.Close()
	var r report
	if json.NewDecoder(io.LimitReader(f, 4<<20)).Decode(&r) != nil || r.Node == "" {
		return nil
	}
	return &r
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
