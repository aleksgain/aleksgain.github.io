// Build-time only, so the analytics token never reaches a server or a browser.
// Every publish refreshes it. Returns null when not configured or unavailable.

import knownProbes from '../../services/telemetry-api/probes.json';
import type { ProbeCount } from './evidence';

export interface ZoneDay {
  date: string;
  requests: number;
  cached: number;
  visitors: number;
}

export interface ZoneStats {
  fetchedAt: string;
  days: ZoneDay[];
  requests: number;
  cachedPct: number;
  bytes: number;
  threats: number;
  countries: { name: string; requests: number }[];
}

export interface PathStats {
  /** Real pages only, last 24 hours. */
  pages: { path: string; title: string; requests: number }[];
  /** Well-known probe paths tried on the website, last 24 hours. */
  probes: ProbeCount[];
}

const ENDPOINT = 'https://api.cloudflare.com/client/v4/graphql';

const QUERY = `query ($zone: string!, $since: Date!, $until: Date!) {
  viewer {
    zones(filter: { zoneTag: $zone }) {
      httpRequests1dGroups(limit: 7, orderBy: [date_ASC], filter: { date_geq: $since, date_leq: $until }) {
        dimensions { date }
        sum { requests cachedRequests bytes threats countryMap { clientCountryName requests } }
        uniq { uniques }
      }
    }
  }
}`;

interface Group {
  dimensions: { date: string };
  sum: { requests: number; cachedRequests: number; bytes: number; threats: number; countryMap: { clientCountryName: string; requests: number }[] };
  uniq: { uniques: number };
}

/** The last seven complete days for the whole zone. */
export async function zoneStats(now = new Date()): Promise<ZoneStats | null> {
  const token = process.env.CLOUDFLARE_ANALYTICS_TOKEN;
  const zone = process.env.CLOUDFLARE_ZONE_ID;
  if (!token || !zone) return null;
  const day = (offset: number) => new Date(now.getTime() - offset * 86_400_000).toISOString().slice(0, 10);
  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: QUERY, variables: { zone, since: day(7), until: day(1) } }),
      signal: AbortSignal.timeout(8000),
    });
    const body = await res.json();
    if (body.errors?.length) throw new Error(body.errors[0].message);
    const groups: Group[] = body.data?.viewer?.zones?.[0]?.httpRequests1dGroups ?? [];
    return groups.length > 0 ? summarise(groups, now) : null;
  } catch (err) {
    console.warn(`[cloudflare] zone analytics unavailable: ${err instanceof Error ? err.message : err}`);
    return null;
  }
}

export function summarise(groups: Group[], now: Date): ZoneStats {
  const total = (pick: (g: Group) => number) => groups.reduce((sum, g) => sum + pick(g), 0);
  const requests = total((g) => g.sum.requests);
  const countries = new Map<string, number>();
  for (const g of groups) for (const c of g.sum.countryMap) countries.set(c.clientCountryName, (countries.get(c.clientCountryName) ?? 0) + c.requests);
  return {
    fetchedAt: now.toISOString(),
    days: groups.map((g) => ({ date: g.dimensions.date, requests: g.sum.requests, cached: g.sum.cachedRequests, visitors: g.uniq.uniques })),
    requests,
    cachedPct: requests ? Math.round((total((g) => g.sum.cachedRequests) / requests) * 100) : 0,
    bytes: total((g) => g.sum.bytes),
    threats: total((g) => g.sum.threats),
    countries: [...countries].map(([name, n]) => ({ name, requests: n })).sort((a, b) => b.requests - a.requests).slice(0, 6),
  };
}

const PATHS_QUERY = `query ($zone: string!, $since: Time!, $until: Time!, $host: string!) {
  viewer {
    zones(filter: { zoneTag: $zone }) {
      httpRequestsAdaptiveGroups(
        limit: 2000
        orderBy: [count_DESC]
        filter: { datetime_geq: $since, datetime_lt: $until, requestSource: "eyeball", clientRequestHTTPHost: $host }
      ) {
        count
        dimensions { clientRequestPath edgeResponseStatus }
      }
    }
  }
}`;

interface PathGroup {
  count: number;
  dimensions: { clientRequestPath: string; edgeResponseStatus: number };
}

/** The last 24 hours of paths on the website. `titles` maps every real page to its title. */
export async function pathStats(titles: Map<string, string>, host: string, now = new Date()): Promise<PathStats | null> {
  const token = process.env.CLOUDFLARE_ANALYTICS_TOKEN;
  const zone = process.env.CLOUDFLARE_ZONE_ID;
  if (!token || !zone) return null;
  try {
    const variables = { zone, host, since: new Date(now.getTime() - 86_400_000).toISOString(), until: now.toISOString() };
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: PATHS_QUERY, variables }),
      signal: AbortSignal.timeout(8000),
    });
    const body = await res.json();
    if (body.errors?.length) throw new Error(body.errors[0].message);
    return sortPaths(body.data?.viewer?.zones?.[0]?.httpRequestsAdaptiveGroups ?? [], titles);
  } catch (err) {
    console.warn(`[cloudflare] path analytics unavailable: ${err instanceof Error ? err.message : err}`);
    return null;
  }
}

/**
 * Keeps paths that are real pages or well-known probes and drops the rest: visitors
 * choose the path they request, so an unknown one must never be printed.
 */
export function sortPaths(groups: PathGroup[], titles: Map<string, string>): PathStats {
  const probeOf = new Map(knownProbes.map((p) => [p.path, p.category]));
  const pages = new Map<string, number>();
  const probes = new Map<string, number>();
  for (const { count, dimensions } of groups) {
    const path = dimensions.clientRequestPath.replace(/(.)\/$/, '$1');
    const status = dimensions.edgeResponseStatus;
    if (titles.has(path)) {
      if (status === 200 || status === 304) pages.set(path, (pages.get(path) ?? 0) + count);
    } else if (probeOf.has(path.toLowerCase())) {
      probes.set(path.toLowerCase(), (probes.get(path.toLowerCase()) ?? 0) + count);
    }
  }
  return {
    pages: [...pages].map(([path, requests]) => ({ path, title: titles.get(path)!, requests })).sort((a, b) => b.requests - a.requests).slice(0, 7),
    probes: [...probes].map(([path, count]) => ({ path, category: probeOf.get(path)!, count })).sort((a, b) => b.count - a.count),
  };
}
