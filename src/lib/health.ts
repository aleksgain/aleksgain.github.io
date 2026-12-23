import type { TopologyNodeId } from '../data/infrastructure';
import type { Evidence } from './evidence';
import type { TelemetryState } from './telemetry';

/** up = something proved it recently; down = proved missing; unknown = not checked yet. */
export type Health = 'up' | 'down' | 'unknown';
export type HealthMap = Partial<Record<TopologyNodeId, Health>>;

/**
 * State of the parts that can really be down. A node is only "up" if it
 * answered this browser or if the node that did still gets its reports.
 */
export function topologyHealth(
  t: Pick<TelemetryState, 'phase' | 'snapshot'>,
  evidence: Pick<Evidence, 'nodes'> | null
): HealthMap {
  if (t.phase !== 'live') {
    const all: Health = t.phase === 'offline' ? 'down' : 'unknown';
    return { 'cf-tunnel': all, 'node-a': all, 'node-b': all };
  }
  const node = (id: 'a' | 'b'): Health => {
    if (t.snapshot?.node === id) return 'up';
    if (!evidence) return 'unknown';
    const report = evidence.nodes.find((n) => n.node === id);
    return report && !report.stale ? 'up' : 'down';
  };
  return { 'cf-tunnel': 'up', 'node-a': node('a'), 'node-b': node('b') };
}
