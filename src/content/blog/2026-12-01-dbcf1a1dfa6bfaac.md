---
title: "Uncovering Hidden TCP Throttling in the Linux Kernel"
pubDate: "2026-11-25T00:00:00Z"
category: "Ops"
source: "CDN77"
sourceUrl: "https://www.cdn77.com/blog/debugging-nginx-linux-contribution"
tags:
  - "Linux"
  - "SRE"
  - "Observability"
---

Five hours of throttled nginx, zero TCP memory-pressure events in SNMP, and the healthy servers on identical kernel and config. The culprit: tcp_under_memory_pressure() also consults the cgroup, and vmpressure() throttles every socket in it for a second when reclaim frees less than ~40% of the ~2 MB it scanned. Free RAM on the box never enters the maths. A bpftrace kprobe caught rcv_ssthresh pinned at 4x MSS.
