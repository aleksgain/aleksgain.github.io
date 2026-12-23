// Measures both request paths from the visitor's browser. Every figure shown is a
// timing taken here or reported by the API; the tunnel leg is the difference.
import type { TopologyNodeId } from '../data/infrastructure';
import { API_BASE } from './telemetry';
import { timedGet } from './timing';

export interface TraceHop {
  node: TopologyNodeId;
  label: string;
  ms: number;
  /** Derived by subtraction instead of being timed directly. */
  derived?: boolean;
}

export interface TraceResult {
  pop: string | null;
  staticHops: TraceHop[];
  /** null when the API path failed; the static path still completes. */
  apiHops: TraceHop[] | null;
}

const ms = (v: number) => Math.max(0, Math.round(v * 10) / 10);

export async function runTrace(): Promise<TraceResult> {
  const bust = Date.now();
  // Cloudflare answers this path at the edge, so it times the edge round trip alone.
  const edge = await timedGet(`/cdn-cgi/trace?${bust}`).catch(() => null);
  const pop = edge?.ok ? (/^colo=([A-Z]{3})$/m.exec(edge.body)?.[1] ?? null) : null;
  const page = await timedGet(`/favicon.svg?${bust}`);

  const staticHops: TraceHop[] = [];
  if (edge && pop) staticHops.push({ node: 'cloudflare-edge', label: `Edge ${pop}`, ms: ms(edge.ms) });
  staticHops.push({ node: 'pages', label: 'Pages asset', ms: ms(page.ms) });

  let apiHops: TraceHop[] | null = null;
  try {
    const api = await timedGet(`${API_BASE}/api/trace?${bust}`);
    if (!api.ok) throw new Error('api unavailable');
    const data = JSON.parse(api.body) as { node: string; serverMs: number };
    const node: TopologyNodeId = data.node === 'b' ? 'node-b' : 'node-a';
    const outside = api.ms - data.serverMs;
    apiHops = [
      pop && edge
        ? { node: 'cf-tunnel', label: 'Tunnel to Frankfurt', ms: ms(outside - edge.ms), derived: true }
        : { node: 'cf-tunnel', label: 'Edge + tunnel', ms: ms(outside), derived: true },
      { node, label: `Go API on node ${data.node.toUpperCase()}`, ms: Math.max(0, data.serverMs) },
    ];
  } catch {
    // Reported as an unavailable path.
  }
  return { pop, staticHops, apiHops };
}
