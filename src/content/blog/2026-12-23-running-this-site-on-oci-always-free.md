---
title: "A Website That Survives Losing Its Servers"
pubDate: 2026-12-23T10:00:00Z
category: "Infra"
type: "article"
source: "Alex Gain"
draft: true
featured: true
summary: "How alexkri.net ended up on three clouds that do not need each other, for $0 a month, and why the first two designs were wrong."
tags:
  - "OCI"
  - "CloudflareWorkers"
  - "Terraform"
  - "CloudflareTunnel"
  - "Resilience"
  - "FinOps"
---

I wanted this site to show how I build infrastructure instead of just describing it. The first design moved everything onto one free VM. It would have worked. It would also have swapped a global CDN for a single server that Oracle is allowed to reclaim.

The second design had two of those servers, in separate availability domains. It was a good design with one flaw: Oracle had no servers. I asked for two free Arm machines for the better part of a day and got none.

That was the useful part. Two copies of the same thing, from the same provider, share the same bad day.

## Three clouds, two of them on duty

- **The site** is static HTML on Cloudflare Pages. No page waits for a server.
- **Backend one** is a Cloudflare Worker with a small SQLite database. It has no server to lose.
- **Backend two** is a small AMD machine in Oracle's Frankfurt region, with an eighth of a core and 1 GB of memory.

They are different platforms, written in different languages and released separately. The understudy is Google Cloud Run, which holds the server's container image and sleeps until somebody calls. Your browser turns to it only when the other two are gone, and gets there without passing through Cloudflare.

Your browser asks the first two itself, and the map on the front page shows what your browser could reach, not what one server claims about the other.

## A server nobody deploys to

CI has no credentials for the machine. It publishes an image, and the server checks for a new one every hour. It leaves the tunnel, starts the new release, and only comes back once the health check passes. If it does not pass, it returns to the previous image and refuses the bad one from then on.

It accepts no connections at all, not even SSH. It dials out to Cloudflare, and requests come back down that connection. Its only secret is the tunnel token, which lives in OCI Vault. Google gets its releases from CI directly, but there is no key to steal: it accepts a short-lived token from this repository's main branch and nothing else.

## Numbers that are allowed to be missing

An early version of the telemetry API filled gaps with plausible values. With its data source switched off, it still reported seven healthy containers. That is worse than an error, because it looks like an answer.

Now a value that cannot be measured is sent as null, and the page says so. The code shown in the topology is cut from the repository at build time, so if a file changes shape, the build fails instead of the page going stale.

## Breaking it every night

My first version of this page had a disaster simulator. You could click "lose a node" and watch boxes turn red. It looked convincing and proved nothing, because I had written both the question and the answer.

So I deleted it. Now the server breaks itself every night at 02:20 UTC, for real. It cuts its own tunnel, crashes its API, or installs a release that cannot pass its health check. The Worker asks it a question every second and writes down when the answers stop and when they come back.

Three rules keep the drills honest:

- **The prediction comes first.** Each fault has a maximum outage written down in the code. If reality is worse, the page says the prediction failed.
- **Half a measurement is no measurement.** If the server was already struggling, or the Worker missed too much, there is no verdict.
- **Safety beats data.** The server refuses to break itself unless the Worker is up and watching, and a cancelled drill is published too.

## What it does not survive

Cloudflare. It carries the site, the Worker and the tunnel. Cloud Run would still answer, but there would be no page left to ask it, and a second home for the site is not worth it here. I have not tested that one. I cannot switch off Cloudflare.

The results are on the [front page](/#drills), next to response times from real visitors and a list of what bots go looking for.
