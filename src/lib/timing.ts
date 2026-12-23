export interface Timed {
  ms: number;
  body: string;
  ok: boolean;
}

/** Times one GET. Prefers request-to-first-byte, which leaves out DNS and TLS setup. */
export async function timedGet(path: string, timeoutMs = 5000): Promise<Timed> {
  const url = new URL(path, window.location.href).href;
  const t0 = performance.now();
  const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
  const total = performance.now() - t0;
  const body = await res.text();
  const entry = performance.getEntriesByName(url, 'resource').at(-1) as PerformanceResourceTiming | undefined;
  const ttfb = entry && entry.requestStart > 0 ? entry.responseStart - entry.requestStart : 0;
  // The browser stops recording after 250 entries, which a long-lived tab would reach.
  performance.clearResourceTimings();
  return { ms: ttfb > 0 ? ttfb : total, body, ok: res.ok };
}
