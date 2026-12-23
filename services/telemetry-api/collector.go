package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"path/filepath"
	"runtime"
	"sync"
	"time"
)

const (
	hostInterval    = 5 * time.Second
	historyInterval = 15 * time.Second
	staleAfter      = 30 * time.Second
)

type service struct {
	Name          string `json:"name"`
	State         string `json:"state"` // up | down | unknown
	UptimeSeconds *int64 `json:"uptimeSeconds"`
	MemoryMb      *int   `json:"memoryMb"`
}

type history struct {
	WindowMinutes int       `json:"windowMinutes"`
	CPU           []float64 `json:"cpu"`
	MemoryPct     []float64 `json:"memoryPct"`
}

type liveTelemetry struct {
	Node              string    `json:"node"`
	Region            string    `json:"region"`
	Version           string    `json:"version"`
	Timestamp         string    `json:"timestamp"`
	Arch              string    `json:"arch"`
	CPUs              int       `json:"cpus"`
	HostUptimeSeconds *int64    `json:"hostUptimeSeconds"`
	CPUPercent        *float64  `json:"cpuPercent"`
	LoadAvg1m         *float64  `json:"loadAvg1m"`
	MemoryUsedMb      *int      `json:"memoryUsedMb"`
	MemoryTotalMb     *int      `json:"memoryTotalMb"`
	RequestsLastMin   int       `json:"requestsLastMinute"`
	History           *history  `json:"history"` // null while the TSDB is unavailable
	Services          []service `json:"services"`
}

// collector refreshes on its own clock. Requests only ever read the cached
// bytes, so a traffic spike cannot reach /proc or the TSDB.
type collector struct {
	node, region string
	tsdb         *tsdb
	started      time.Time
	requests     *slidingCounter
	stats        *stats
	dataDir      string // written by the node's scripts, read-only here

	mu        sync.RWMutex
	body      []byte
	refreshed time.Time
	report    []byte
	evidence  []byte
}

func newCollector(node, region, vmURL, dataDir string) *collector {
	return &collector{node: node, region: region, tsdb: newTSDB(vmURL), started: time.Now(), requests: &slidingCounter{}, stats: newStats(), dataDir: dataDir}
}

func (c *collector) run(ctx context.Context) {
	prev, _ := readCPU(procRoot + "/stat")
	hist, services := c.tsdb.collect(ctx)
	c.refresh(nil, hist, services)
	go c.evidenceLoop(ctx)

	hostTick, histTick := time.NewTicker(hostInterval), time.NewTicker(historyInterval)
	defer hostTick.Stop()
	defer histTick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-histTick.C:
			hist, services = c.tsdb.collect(ctx)
		case <-hostTick.C:
			cur, err := readCPU(procRoot + "/stat")
			var pct *float64
			if err == nil {
				pct = cpuPercent(prev, cur)
				prev = cur
			}
			c.refresh(pct, hist, services)
		}
	}
}

func (c *collector) refresh(cpu *float64, hist *history, services []service) {
	now := time.Now()
	used, total := readMemory(procRoot + "/meminfo")
	var uptime *int64
	if up := readFirstFloat(procRoot + "/uptime"); up != nil {
		uptime = ptr(int64(*up))
	}
	self := service{Name: "telemetry-api", State: "up", UptimeSeconds: ptr(int64(now.Sub(c.started).Seconds()))}
	if rss, ok := selfRSSBytes(); ok {
		self.MemoryMb = ptr(int(rss >> 20))
	}
	body, err := json.Marshal(liveTelemetry{
		Node: c.node, Region: c.region, Version: version,
		Timestamp:         now.UTC().Format(time.RFC3339),
		Arch:              runtime.GOARCH,
		CPUs:              runtime.NumCPU(),
		HostUptimeSeconds: uptime,
		CPUPercent:        cpu,
		LoadAvg1m:         readFirstFloat(procRoot + "/loadavg"),
		MemoryUsedMb:      used,
		MemoryTotalMb:     total,
		RequestsLastMin:   c.requests.count(now),
		History:           hist,
		Services:          append([]service{self}, services...),
	})
	if err != nil {
		return
	}
	c.mu.Lock()
	c.body, c.refreshed = body, now
	c.mu.Unlock()
}

func (c *collector) evidenceLoop(ctx context.Context) {
	tick := time.NewTicker(evidenceInterval)
	defer tick.Stop()
	for {
		c.refreshEvidence(ctx, time.Now())
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

func (c *collector) refreshEvidence(ctx context.Context, now time.Time) {
	own := c.buildReport(ctx, now)
	reportBody, err := json.Marshal(own)
	if err != nil {
		return
	}
	evidenceBody, err := json.Marshal(buildEvidence(own, readReport(filepath.Join(c.dataDir, "peer.json")), now))
	if err != nil {
		return
	}
	c.mu.Lock()
	c.report, c.evidence = reportBody, evidenceBody
	c.mu.Unlock()
}

func (c *collector) evidenceBody() []byte {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.evidence
}

func (c *collector) snapshot() []byte {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.body
}

func (c *collector) healthy() bool {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return time.Since(c.refreshed) < staleAfter
}

// slidingCounter counts events in the last 60 seconds, one bucket per second.
type slidingCounter struct {
	mu      sync.Mutex
	buckets [60]struct {
		second int64
		n      int
	}
}

func (s *slidingCounter) add(now time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	sec := now.Unix()
	b := &s.buckets[sec%60]
	if b.second != sec {
		b.second, b.n = sec, 0
	}
	b.n++
}

func (s *slidingCounter) count(now time.Time) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	total := 0
	for _, b := range s.buckets {
		if now.Unix()-b.second < 60 {
			total += b.n
		}
	}
	return total
}

func internalHandler(c *collector) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /metrics", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/plain; version=0.0.4")
		if rss, ok := selfRSSBytes(); ok {
			fmt.Fprintf(w, "process_resident_memory_bytes %d\n", rss)
		}
		fmt.Fprintf(w, "process_start_time_seconds %d\n", c.started.Unix())
		c.stats.write(w)
	})
	// Both are rebuilt on demand, so an event written a second ago is included.
	mux.HandleFunc("GET /report", func(w http.ResponseWriter, r *http.Request) {
		c.refreshEvidence(r.Context(), time.Now())
		c.mu.RLock()
		defer c.mu.RUnlock()
		writeJSON(w, c.report)
	})
	mux.HandleFunc("GET /evidence", func(w http.ResponseWriter, r *http.Request) {
		c.refreshEvidence(r.Context(), time.Now())
		writeJSON(w, c.evidenceBody())
	})
	return mux
}
