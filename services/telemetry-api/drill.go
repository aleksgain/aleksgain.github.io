package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"sort"
	"sync"
	"time"
)

// Drills are real faults on production. Both nodes derive tonight's plan from the
// date alone, so nothing has to coordinate: one injects the fault, the other
// watches through the public URL, exactly as a visitor would.
const (
	drillHour, drillMinute = 2, 20 // UTC; clear of the hourly updates at :05 and :35
	probeInterval          = 500 * time.Millisecond
	probeUserAgent         = "alexkri-drill"
	brokenVersion          = "drill-broken"
)

var drillKinds = []string{"connector-kill", "api-crash", "bad-release"}

type drillPlan struct {
	ID     string    `json:"id"`
	Kind   string    `json:"kind"`
	Victim string    `json:"victim"`
	At     time.Time `json:"at"`
}

func planFor(t time.Time) drillPlan {
	t = t.UTC()
	at := time.Date(t.Year(), t.Month(), t.Day(), drillHour, drillMinute, 0, 0, time.UTC)
	day := at.Unix() / 86400
	victim := "a"
	if day%2 == 1 {
		victim = "b"
	}
	return drillPlan{ID: at.Format(time.DateOnly), Kind: drillKinds[(day/2)%int64(len(drillKinds))], Victim: victim, At: at}
}

func nextPlan(now time.Time) drillPlan {
	if p := planFor(now); p.At.After(now) {
		return p
	}
	return planFor(now.Add(24 * time.Hour))
}

// event is one line of events.jsonl. Fields are filled according to Type:
// release and drill come from the node's scripts, observation from observe().
type event struct {
	Type string    `json:"type"` // release | drill | observation
	Node string    `json:"node"`
	At   time.Time `json:"at"`

	ID      string `json:"id,omitempty"`
	Kind    string `json:"kind,omitempty"`
	Victim  string `json:"victim,omitempty"`
	Outcome string `json:"outcome,omitempty"` // release: ok|rolled_back|failed; drill: ran|skipped
	Reason  string `json:"reason,omitempty"`

	From          string `json:"from,omitempty"`
	To            string `json:"to,omitempty"`
	Drill         bool   `json:"drill,omitempty"`
	DrainSeconds  *int   `json:"drainSeconds,omitempty"`
	HealthSeconds *int   `json:"healthSeconds,omitempty"`

	Observed *observation `json:"observed,omitempty"`
}

// observation is what a client saw. Timeline has one character per probe, in
// order: the node that answered, "x" for a failure, "!" for the broken release.
type observation struct {
	IntervalMs        int      `json:"intervalMs"`
	Probes            int      `json:"probes"`
	Failed            int      `json:"failed"`
	LongestGapSeconds float64  `json:"longestGapSeconds"`
	P50Ms             *float64 `json:"p50Ms"`
	P95Ms             *float64 `json:"p95Ms"`
	FaultAtProbe      int      `json:"faultAtProbe"`
	Timeline          string   `json:"timeline"`
}

type probeResult struct {
	mark byte
	ms   float64
}

// observe probes url at a fixed rate until the deadline. Probes overlap, so a slow
// one never hides the ones behind it.
func observe(ctx context.Context, url string, faultAt time.Time, duration time.Duration) observation {
	client := &http.Client{
		Timeout: 4 * time.Second,
		// A new connection each time: reuse would pin the probe to one path.
		Transport: &http.Transport{DisableKeepAlives: true, Proxy: http.ProxyFromEnvironment},
	}
	n := int(duration / probeInterval)
	results := make([]probeResult, n)
	start := time.Now()
	ticker := time.NewTicker(probeInterval)
	defer ticker.Stop()
	var wg sync.WaitGroup
	for i := range n {
		wg.Add(1)
		go func() {
			defer wg.Done()
			results[i] = probeOnce(ctx, client, url)
		}()
		<-ticker.C
	}
	wg.Wait()
	return summarise(results, int(faultAt.Sub(start)/probeInterval))
}

func probeOnce(ctx context.Context, client *http.Client, url string) probeResult {
	fail := probeResult{mark: 'x'}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return fail
	}
	req.Header.Set("User-Agent", probeUserAgent)
	start := time.Now()
	resp, err := client.Do(req)
	if err != nil {
		return fail
	}
	defer resp.Body.Close()
	var t trace
	if resp.StatusCode != http.StatusOK || json.NewDecoder(io.LimitReader(resp.Body, 4096)).Decode(&t) != nil || len(t.Node) != 1 {
		return fail
	}
	r := probeResult{mark: t.Node[0], ms: msSince(start)}
	if t.Version == brokenVersion {
		r.mark = '!'
	}
	return r
}

func summarise(results []probeResult, faultAt int) observation {
	o := observation{IntervalMs: int(probeInterval / time.Millisecond), Probes: len(results), FaultAtProbe: max(0, faultAt)}
	timeline := make([]byte, len(results))
	var latencies []float64
	gap, longest := 0, 0
	for i, r := range results {
		timeline[i] = r.mark
		if r.mark == 'x' {
			o.Failed++
			gap++
			longest = max(longest, gap)
			continue
		}
		gap = 0
		latencies = append(latencies, r.ms)
	}
	o.Timeline = string(timeline)
	o.LongestGapSeconds = float64(longest) * probeInterval.Seconds()
	if len(latencies) > 0 {
		sort.Float64s(latencies)
		o.P50Ms = ptr(round(latencies[(len(latencies)-1)/2], 1))
		o.P95Ms = ptr(round(latencies[(len(latencies)-1)*95/100], 1))
	}
	return o
}

// drill joins the two halves of one night: what the victim did and what the
// observer saw. A verdict needs both.
type drill struct {
	ID          string       `json:"id"`
	Kind        string       `json:"kind"`
	Victim      string       `json:"victim"`
	Verdict     string       `json:"verdict"` // passed | failed | inconclusive | skipped
	Reason      string       `json:"reason,omitempty"`
	Observation *observation `json:"observation"`
	// How long until the victim answered a visitor again, if it was seen leaving.
	VictimBackSeconds *float64 `json:"victimBackSeconds"`
}

// maxGapSeconds is the prediction each drill is judged against.
var maxGapSeconds = map[string]float64{"connector-kill": 30, "api-crash": 10, "bad-release": 5}

func joinDrills(events []event) []drill {
	injected, observed, releases := map[string]event{}, map[string]event{}, map[string]event{}
	for _, e := range events {
		switch {
		case e.Type == "drill":
			injected[e.ID] = e
		case e.Type == "observation" && e.Observed != nil:
			observed[e.ID] = e
		case e.Type == "release" && e.Drill:
			releases[e.At.UTC().Format(time.DateOnly)] = e
		}
	}
	ids := map[string]bool{}
	for id := range injected {
		ids[id] = true
	}
	for id := range observed {
		ids[id] = true
	}
	out := make([]drill, 0, len(ids))
	for id := range ids {
		in, hasIn := injected[id]
		ob, hasOb := observed[id]
		d := drill{ID: id, Kind: in.Kind, Victim: in.Node}
		if hasOb {
			d.Observation, d.Kind, d.Victim = ob.Observed, ob.Kind, ob.Victim
		}
		switch {
		case hasIn && in.Outcome == "skipped":
			d.Verdict, d.Reason, d.Observation = "skipped", in.Reason, nil
		case !hasIn:
			d.Verdict, d.Reason = "inconclusive", "the victim did not report"
		case !hasOb:
			d.Verdict, d.Reason = "inconclusive", "the observer did not report"
		default:
			rel, hasRel := releases[id]
			judge(&d, hasRel && rel.Outcome == "rolled_back")
		}
		out = append(out, d)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID > out[j].ID })
	return out
}

func judge(d *drill, rolledBack bool) {
	o := d.Observation
	if o.Probes == 0 || len(d.Victim) != 1 || o.FaultAtProbe >= len(o.Timeline) {
		d.Verdict, d.Reason = "inconclusive", "the observation is incomplete"
		return
	}
	victim := d.Victim[0]
	before, after := o.Timeline[:o.FaultAtProbe], o.Timeline[o.FaultAtProbe:]
	served := false
	for i := range before {
		if before[i] == 'x' {
			d.Verdict, d.Reason = "inconclusive", "requests were already failing before the fault"
			return
		}
		served = served || before[i] == victim
	}
	if !served {
		// Passing here would only prove that an idle node is not missed.
		d.Verdict, d.Reason = "inconclusive", "Cloudflare was not using that node beforehand"
		return
	}
	// The longest stretch without the victim, up to its next answer.
	last, longest := 0, 0
	for i := range after {
		if after[i] == victim {
			longest = max(longest, i-last)
			last = i
		}
	}
	if longest > 1 {
		d.VictimBackSeconds = ptr(float64(longest) * probeInterval.Seconds())
	}
	for i := range o.Timeline {
		if o.Timeline[i] == '!' {
			d.Verdict, d.Reason = "failed", "the broken release reached visitors"
			return
		}
	}
	if limit := maxGapSeconds[d.Kind]; o.LongestGapSeconds > limit {
		d.Verdict, d.Reason = "failed", fmt.Sprintf("unreachable for %.1f s, predicted at most %.0f s", o.LongestGapSeconds, limit)
		return
	}
	if d.Kind == "bad-release" && !rolledBack {
		d.Verdict, d.Reason = "failed", "the node did not roll back"
		return
	}
	d.Verdict = "passed"
}

// runPlan and runObserver back the -plan and -observe flags used by drill.sh.
func runPlan(w io.Writer) {
	p := planFor(time.Now())
	fmt.Fprintf(w, "%s %s %s %d\n", p.ID, p.Kind, p.Victim, p.At.Unix())
}

func runObserver(ctx context.Context, w io.Writer, url string) error {
	at, err := time.Parse(time.RFC3339, os.Getenv("DRILL_AT"))
	if err != nil {
		return fmt.Errorf("DRILL_AT: %w", err)
	}
	duration, err := time.ParseDuration(envOr("DRILL_DURATION", "5m"))
	if err != nil {
		return fmt.Errorf("DRILL_DURATION: %w", err)
	}
	o := observe(ctx, url, at, duration)
	return json.NewEncoder(w).Encode(event{
		Type: "observation", Node: envOr("NODE_NAME", "local"), At: at,
		ID: os.Getenv("DRILL_ID"), Kind: os.Getenv("DRILL_KIND"), Victim: os.Getenv("DRILL_VICTIM"), Observed: &o,
	})
}
