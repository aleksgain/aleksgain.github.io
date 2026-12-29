package main

import (
	"cmp"
	"fmt"
	"hash/fnv"
	"io"
	"slices"
	"time"
)

// Drills are real faults on production. This node breaks itself; the Worker on
// Cloudflare (services/edge) watches from outside and passes the verdict. Both
// derive tonight's plan from the date alone, so nothing has to coordinate.
const (
	drillHour, drillMinute = 2, 20           // UTC; clear of the hourly update at :05
	probeUserAgent         = "alexkri-drill" // the Worker's checks, left out of traffic figures
	brokenVersion          = "drill-broken"
)

// Must match KINDS in services/edge/src/drills.ts.
var drillKinds = []string{"connector-kill", "api-crash", "bad-release", "reboot", "disk-full", "slow", "registry-gone", "worker-gone", "rebuild"}

// kindFor must match kindFor in drills.ts: shuffled by the date, and each round
// has every kind once.
func kindFor(day int64) string {
	n := int64(len(drillKinds))
	hash := func(kind string) uint32 {
		f := fnv.New32a()
		fmt.Fprintf(f, "%d %s", day/n, kind)
		h := f.Sum32()
		h = (h ^ h>>16) * 0x85ebca6b
		h = (h ^ h>>13) * 0xc2b2ae35
		return h ^ h>>16
	}
	order := slices.SortedFunc(slices.Values(drillKinds), func(a, b string) int { return cmp.Compare(hash(a), hash(b)) })
	return order[day%n]
}

type drillPlan struct {
	ID   string    `json:"id"`
	Kind string    `json:"kind"`
	At   time.Time `json:"at"`
}

func planFor(t time.Time) drillPlan {
	t = t.UTC()
	at := time.Date(t.Year(), t.Month(), t.Day(), drillHour, drillMinute, 0, 0, time.UTC)
	return drillPlan{ID: at.Format(time.DateOnly), Kind: kindFor(at.Unix() / 86400), At: at}
}

func nextPlan(now time.Time) drillPlan {
	if p := planFor(now); p.At.After(now) {
		return p
	}
	return planFor(now.Add(24 * time.Hour))
}

// runPlan backs the -plan flag used by drill.sh.
func runPlan(w io.Writer) {
	p := planFor(time.Now())
	fmt.Fprintf(w, "%s %s %d\n", p.ID, p.Kind, p.At.Unix())
}

// event is one line of events.jsonl, written by the node's scripts.
type event struct {
	Type string    `json:"type"` // release | drill
	At   time.Time `json:"at"`

	ID      string `json:"id,omitempty"`
	Kind    string `json:"kind,omitempty"`
	Outcome string `json:"outcome,omitempty"` // release: ok|rolled_back|failed; drill: ran|skipped
	Reason  string `json:"reason,omitempty"`

	From          string `json:"from,omitempty"`
	To            string `json:"to,omitempty"`
	Drill         bool   `json:"drill,omitempty"`
	DrainSeconds  *int   `json:"drainSeconds,omitempty"`
	HealthSeconds *int   `json:"healthSeconds,omitempty"`

	Timeline     string `json:"timeline,omitempty"` // worker-gone: what this node saw of the Worker
	FaultAtProbe *int   `json:"faultAtProbe,omitempty"`
}
