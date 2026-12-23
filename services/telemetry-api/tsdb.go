package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// watched are the containers next to this one. Job names match infra/node/scrape.yml.
var watched = []string{"cloudflared", "victoriametrics", "node-exporter"}

const (
	windowMinutes = 60
	stepSeconds   = 120
	cpuQuery      = `100 * (1 - avg(rate(node_cpu_seconds_total{mode="idle"}[2m])))`
	memQuery      = `100 * (1 - node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes)`
)

type tsdb struct {
	base   string
	client *http.Client
}

func newTSDB(base string) *tsdb {
	return &tsdb{base: strings.TrimRight(base, "/"), client: &http.Client{Timeout: 2 * time.Second}}
}

type promResponse struct {
	Data struct {
		Result []struct {
			Metric map[string]string `json:"metric"`
			Value  [2]any            `json:"value"`
			Values [][2]any          `json:"values"`
		} `json:"result"`
	} `json:"data"`
}

func (t *tsdb) get(ctx context.Context, path string, q url.Values) (*promResponse, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, t.base+path+"?"+q.Encode(), nil)
	if err != nil {
		return nil, err
	}
	resp, err := t.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("tsdb status %d", resp.StatusCode)
	}
	var out promResponse
	return &out, json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&out)
}

// byJob runs an instant query and keys the result by scrape job.
func (t *tsdb) byJob(ctx context.Context, query string) (map[string]float64, error) {
	res, err := t.get(ctx, "/api/v1/query", url.Values{"query": {query}})
	if err != nil {
		return nil, err
	}
	out := map[string]float64{}
	for _, r := range res.Data.Result {
		if v, ok := sampleValue(r.Value); ok {
			out[r.Metric["job"]] = v
		}
	}
	return out, nil
}

func (t *tsdb) series(ctx context.Context, query string) []float64 {
	now := time.Now().Unix()
	res, err := t.get(ctx, "/api/v1/query_range", url.Values{
		"query": {query},
		"start": {strconv.FormatInt(now-windowMinutes*60, 10)},
		"end":   {strconv.FormatInt(now, 10)},
		"step":  {strconv.Itoa(stepSeconds)},
	})
	if err != nil || len(res.Data.Result) == 0 {
		return nil
	}
	var out []float64
	for _, p := range res.Data.Result[0].Values {
		if v, ok := sampleValue(p); ok {
			out = append(out, round(v, 1))
		}
	}
	return out
}

// collect reports what the TSDB knows. If it is unreachable, history is nil and
// its neighbours are "unknown", never assumed to be running.
func (t *tsdb) collect(ctx context.Context) (*history, []service) {
	services := make([]service, len(watched))
	for i, name := range watched {
		services[i] = service{Name: name, State: "unknown"}
	}
	if t.base == "" {
		return nil, services
	}
	up, err := t.byJob(ctx, "up")
	if err != nil {
		for i := range services {
			if services[i].Name == "victoriametrics" {
				services[i].State = "down"
			}
		}
		return nil, services
	}
	memory, _ := t.byJob(ctx, "process_resident_memory_bytes")
	uptime, _ := t.byJob(ctx, "time() - process_start_time_seconds")
	for i := range services {
		s := &services[i]
		v, seen := up[s.Name]
		if !seen {
			continue
		}
		if v != 1 {
			s.State = "down"
			continue
		}
		s.State = "up"
		if b, ok := memory[s.Name]; ok {
			s.MemoryMb = ptr(int(b / (1 << 20)))
		}
		if sec, ok := uptime[s.Name]; ok {
			s.UptimeSeconds = ptr(int64(sec))
		}
	}
	h := &history{WindowMinutes: windowMinutes, CPU: t.series(ctx, cpuQuery), MemoryPct: t.series(ctx, memQuery)}
	if len(h.CPU) < 2 || len(h.MemoryPct) < 2 {
		h = nil // not enough points yet to call it a trend
	}
	return h, services
}

func sampleValue(p [2]any) (float64, bool) {
	s, ok := p[1].(string)
	if !ok {
		return 0, false
	}
	v, err := strconv.ParseFloat(s, 64)
	return v, err == nil && v == v
}
