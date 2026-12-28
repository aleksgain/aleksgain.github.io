---
title: "A Website That Survives Losing Its Servers"
pubDate: 2026-12-27T09:00:00Z
category: "Infra"
type: "article"
source: "Alex Gain"
featured: true
summary: "How alexkri.net ended up on three clouds for the price of its domain name, why the first two designs were wrong, and what still takes it down."
image: /og/website-that-survives.png
tags:
  - "OCI"
  - "CloudflareWorkers"
  - "Terraform"
  - "CloudflareTunnel"
  - "Resilience"
  - "FinOps"
---

This is a blog. It does not need three clouds. I wanted it to show how I run infrastructure instead of just describing it, so the blog is the excuse and the way it runs is the point.

The first design moved everything onto one free VM. It would have worked. It would also have swapped a global CDN for a single server that Oracle is allowed to reclaim.

The second design had two of those servers, in separate availability domains. It was a good design with one flaw: Oracle had no servers. I asked for two free Arm machines for the better part of a day and got none.

That was the useful part. Two copies of the same thing, from the same provider, share the same bad day.

## Three clouds, two of them on duty

- **The site** is static HTML on Cloudflare Pages. No page waits for a server.
- **Backend one** is a Cloudflare Worker with a small SQLite database. It has no server to lose.
- **Backend two** is a small AMD machine in Oracle's Frankfurt region, with an eighth of a core and 1 GB of memory.

They run on different platforms, in different languages, and are released separately. The understudy is Google Cloud Run, which holds the server's container image and sleeps until somebody calls. Your browser turns to it only when the other two are gone, and gets there without passing through Cloudflare.

Your browser asks the first two itself, and the map on the front page shows what your browser could reach, not what one server claims about the other.

## The posts are files

The blog has no database. Every post is a Markdown file in a public GitHub repository, and it goes live the way code does: a pull request, checks, a build. Review and history come with it, and every clone is a full backup. The point is not the few dollars a database would cost. It is that nothing between a reader and a post can be down.

There is one small database, in the Worker. It holds the drill results, because those do not exist until the night they happen.

The same repository releases everything else, and GitHub does the work for free because it is public. That is a condition, not a gift, so it is on the diagram, below the clouds and away from the traffic.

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

The first three nights went like this. Crashing the API cost two seconds, against a limit of 20. A release built to fail cost 50, against a limit of 180: the server noticed, went back to the previous version and refused the bad one. Cutting the tunnel cost 63, against a limit of 120. The Worker was up all three times, or there would be no measurements.

## What it costs

For a while the top of this site said $0.00 a month. I had typed that in. On a site about not making numbers up, that was embarrassing, and it was also wrong: the domain name costs $11.86 a year.

So now it asks. Cloudflare and Oracle have billing APIs, and the Worker has read-only access to both. Google has no API that tells you what you have spent. It writes the bill to a database, and Cloud Run looks it up with its own identity. That bill can be days late, so until it arrives the page works Google's share out from measured usage, and says so. If one of them does not answer at all, there is no total.

The answer is $0.99 a month, and all of it is the name. Almost: Google's first bill was 0.00002 Czech crowns, which is about a millionth of a dollar.

Being free is a constraint, not a strategy, so the more useful question is what happens when it stops being free. On 26 December the site had room for about 300 times its traffic before Cloudflare's free plan was full. The first thing to run out would be database writes, not requests. A thousand times the traffic would cost about $5 more a month.

## What stops the bill

A budget alert is an email. It arrives after the money is spent, and only helps if I read it. So every cloud here has something that stops by itself:

- **Cloudflare** is on the free plan. Past the daily limits, the Worker returns errors instead of invoices.
- **Oracle** is an Always Free account. It cannot be charged unless I upgrade it.
- **Google** is the only one that would send a bill, so it is the only one that needed work. The service may use one small instance, and a spend cap switches it off when the month's money is gone.

I got that last one wrong at first. I had limited Cloud Run to one instance and assumed that limited the bill. It limits compute. Requests are charged separately, and anybody can send them.

All three fail in the same direction: I lose a backend, not money. The pages themselves are static files, so they stay up either way.

## What it does not survive

Cloudflare. It carries the site, the Worker and the tunnel. Cloud Run would still answer, but there would be no page left to ask it, and a second home for the site is not worth it here. I have not tested that one. I cannot switch off Cloudflare.

GitHub is the other one, but it takes away writing, not reading. Without it I cannot publish or release anything. Everything already out there keeps running, and so do the drills.

The results are on the [front page](/#drills), next to response times from real visitors and a list of what bots go looking for.
