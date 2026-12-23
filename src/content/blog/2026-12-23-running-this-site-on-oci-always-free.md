---
title: "A Website That Survives Losing Its Servers"
pubDate: 2026-12-23T10:00:00Z
category: "Infra"
type: "article"
source: "Alex Gain"
draft: true
featured: true
summary: "How alexkri.net became a static site at the edge with a live, two-node control plane on Oracle Cloud Always Free, and why the first design was wrong."
tags:
  - "OCI"
  - "Terraform"
  - "CloudflareTunnel"
  - "Resilience"
  - "FinOps"
---

I wanted this site to show how I build infrastructure instead of just describing it. The first design moved everything onto one free VM: Astro, a reverse proxy, a telemetry API and a metrics database. It would have worked. It would also have swapped a global CDN for a single server that Oracle is allowed to reclaim.

So the requirement became three words: functional, resilient, distributed.

## Two paths that share nothing but the front door

- **The site** is static HTML on Cloudflare Pages. No page waits for a server.
- **The live API** runs on two ARM64 nodes in Oracle's Frankfurt region, in separate availability domains.

They split at the Cloudflare edge. If both nodes disappear, you lose the live numbers and keep the website. The interface shows the last real snapshot and says how old it is.

## Two nodes for the price of none

Oracle halved the Always Free ARM allowance in 2026, to 2 OCPUs and 12 GB. That is one decent VM, or two small ones. The stack needs a few hundred megabytes, so two small ones win.

Both nodes join the same Cloudflare Tunnel by dialling out. There is no load balancer to pay for and there are no ingress rules, not even for SSH. If one connector drops, the other answers.

One detail is easy to miss: the tunnel connector does not check whether the application behind it is healthy. A node with a broken API would keep receiving traffic. So a node leaves the tunnel before it updates, and only rejoins once its API passes a health check.

## Servers nobody deploys to

CI has no credentials for these machines. It publishes an image, and each node checks for a new one every hour, half an hour apart. Node A goes first. If the release fails its health check, the node returns to the previous image and refuses the bad one from then on.

The only secret the nodes need is the tunnel token. It lives in OCI Vault, and an identity policy lets exactly these two instances read exactly that secret.

## Numbers that are allowed to be missing

An early version of the telemetry API filled gaps with plausible values. With its data source switched off, it still reported seven healthy containers. That is worse than an error, because it looks like an answer.

Now a value that cannot be measured is sent as null, and the page says "unavailable". The code shown in the topology is cut from the repository at build time, so if a file changes shape, the build fails instead of the page going stale.

## Breaking it every night

My first version of this page had a disaster simulator. You could click "lose node A" and watch boxes turn red. It looked convincing and proved nothing, because I had written both the question and the answer.

So I deleted it. Now a timer breaks one of the two nodes every night, for real. It kills the tunnel connector, crashes the API, or rolls out a release that cannot pass its health check. The other node sends two requests a second through the public address and records who answered.

Three rules keep the drills honest:

- **The prediction comes first.** Each fault has a maximum outage written down in the code. If reality is worse, the page says the prediction failed.
- **An idle node proves nothing.** If Cloudflare was not sending traffic to the victim beforehand, the result is inconclusive.
- **Safety beats data.** A drill is skipped unless the other node has reported healthy within the last 15 minutes, and the skip is published too.

The two nodes never talk to each other directly, since neither accepts connections. They agree on the plan by calculating it from the date, and swap results through a storage bucket.

## What it does not survive

Cloudflare. DNS, the site and the API all sit behind it, and a second provider is not worth it for a personal site. Losing Frankfurt also takes the live API with it, because Always Free compute only exists in one region. I have not tested either. I cannot switch off a region, or Cloudflare.

The results are on the [front page](/#drills), next to response times from real visitors and a list of what bots go looking for.
