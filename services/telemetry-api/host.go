package main

import (
	"bufio"
	"errors"
	"math"
	"os"
	"strconv"
	"strings"
)

// Docker does not namespace these files: read inside a container they already
// describe the host, so no /proc bind mount is needed.
const procRoot = "/proc"

type cpuSample struct{ idle, total uint64 }

func readCPU(path string) (cpuSample, error) {
	f, err := os.Open(path)
	if err != nil {
		return cpuSample{}, err
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	if !sc.Scan() {
		return cpuSample{}, errors.New("empty stat file")
	}
	fields := strings.Fields(sc.Text())
	if len(fields) < 6 || fields[0] != "cpu" {
		return cpuSample{}, errors.New("unexpected cpu line")
	}
	var s cpuSample
	// user nice system idle iowait irq softirq steal; guest time is already in user.
	for i, raw := range fields[1:min(len(fields), 9)] {
		v, err := strconv.ParseUint(raw, 10, 64)
		if err != nil {
			return cpuSample{}, err
		}
		s.total += v
		if i == 3 || i == 4 {
			s.idle += v
		}
	}
	return s, nil
}

// cpuPercent returns nil when the two samples cannot be compared.
func cpuPercent(prev, cur cpuSample) *float64 {
	if prev.total == 0 || cur.total <= prev.total || cur.idle < prev.idle {
		return nil
	}
	busy := 1 - float64(cur.idle-prev.idle)/float64(cur.total-prev.total)
	return ptr(round(math.Max(0, math.Min(1, busy))*100, 1))
}

func readMemory(path string) (usedMb, totalMb *int) {
	f, err := os.Open(path)
	if err != nil {
		return nil, nil
	}
	defer f.Close()
	var total, available uint64
	for sc := bufio.NewScanner(f); sc.Scan(); {
		fields := strings.Fields(sc.Text())
		if len(fields) < 2 {
			continue
		}
		v, _ := strconv.ParseUint(fields[1], 10, 64)
		switch fields[0] {
		case "MemTotal:":
			total = v
		case "MemAvailable:":
			available = v
		}
	}
	if total == 0 || available > total {
		return nil, nil
	}
	return ptr(int((total - available) / 1024)), ptr(int(total / 1024))
}

// readFirstFloat covers /proc/loadavg and /proc/uptime.
func readFirstFloat(path string) *float64 {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	fields := strings.Fields(string(data))
	if len(fields) == 0 {
		return nil
	}
	v, err := strconv.ParseFloat(fields[0], 64)
	if err != nil {
		return nil
	}
	return ptr(round(v, 2))
}

func selfRSSBytes() (uint64, bool) {
	data, err := os.ReadFile("/proc/self/statm")
	if err != nil {
		return 0, false
	}
	fields := strings.Fields(string(data))
	if len(fields) < 2 {
		return 0, false
	}
	pages, err := strconv.ParseUint(fields[1], 10, 64)
	return pages * uint64(os.Getpagesize()), err == nil
}

func ptr[T any](v T) *T { return &v }

func round(v float64, places int) float64 {
	p := math.Pow10(places)
	return math.Round(v*p) / p
}
