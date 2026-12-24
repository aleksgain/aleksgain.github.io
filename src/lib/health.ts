import type { TopologyNodeId } from '../data/infrastructure';
import type { Phase, TelemetryState } from './telemetry';

/** up = it answered this browser; down = it did not; unknown = still asking. */
export type Health = 'up' | 'down' | 'unknown';
export type HealthMap = Partial<Record<TopologyNodeId, Health>>;

const HEALTH: Record<Phase, Health> = { live: 'up', offline: 'down', connecting: 'unknown' };

export function topologyHealth(t: { phase: Phase; edge: Pick<TelemetryState['edge'], 'phase'> }): HealthMap {
  // The tunnel only counts as up if something answers through it.
  return { 'edge-worker': HEALTH[t.edge.phase], 'cf-tunnel': HEALTH[t.phase], 'node-oci': HEALTH[t.phase] };
}
