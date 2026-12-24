// Measures every request path from the visitor's browser. Every figure shown is a
// timing taken here or reported by the API; the tunnel leg is the difference.
import type { TopologyNodeId } from '../data/infrastructure';
import { API_BASE, EDGE_BASE, GCP_BASE } from './telemetry';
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
  /** null when that backend did not answer; the other paths still complete. */
  workerHops: TraceHop[] | null;
  serverHops: TraceHop[] | null;
  cloudRunHops: TraceHop[] | null;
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

  const ask = (base: string, timeoutMs?: number) =>
    timedGet(`${base}/api/trace?${bust}`, timeoutMs)
      .then((res) => (res.ok ? { ms: res.ms, data: JSON.parse(res.body) as { edgePop?: string; serverMs?: number } } : null))
      .catch(() => null);
  const [worker, server, cloudRun] = [await ask(EDGE_BASE), await ask(API_BASE), await ask(GCP_BASE, 8000)];

  let serverHops: TraceHop[] | null = null;
  if (server) {
    const inside = Math.max(0, server.data.serverMs ?? 0);
    const outside = server.ms - inside;
    serverHops = [
      pop && edge
        ? { node: 'cf-tunnel', label: 'Tunnel to Frankfurt', ms: ms(outside - edge.ms), derived: true }
        : { node: 'cf-tunnel', label: 'Edge + tunnel', ms: ms(outside), derived: true },
      { node: 'node-oci', label: 'Go API on the server', ms: inside },
    ];
  }
  return {
    pop,
    staticHops,
    workerHops: worker && [{ node: 'edge-worker', label: `Worker${worker.data.edgePop ? ` in ${worker.data.edgePop}` : ''}`, ms: ms(worker.ms) }],
    serverHops,
    cloudRunHops: cloudRun && [{ node: 'node-gcp', label: 'Cloud Run in the US', ms: ms(cloudRun.ms) }],
  };
}
