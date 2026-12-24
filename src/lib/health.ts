import type { TopologyNodeId } from '../data/infrastructure';
import type { Evidence } from './evidence';
import type { TelemetryState } from './telemetry';

/** up = it answered; down = it did not; unknown = still asking. */
export type Health = 'up' | 'down' | 'unknown';
export type HealthMap = Partial<Record<TopologyNodeId, Health>>;

const HEALTH: Record<TelemetryState['gcp']['phase'], Health> = { live: 'up', offline: 'down', connecting: 'unknown', standby: 'unknown' };

/** The Worker and the server are judged by their answers to this browser. */
export function topologyHealth(
  t: { phase: TelemetryState['phase']; edge: Pick<TelemetryState['edge'], 'phase'>; gcp: Pick<TelemetryState['gcp'], 'phase'> },
  evidence: Pick<Evidence, 'backends'> | null
): HealthMap {
  // Cloud Run is on standby, so the Worker's check has to do until it is needed.
  const checked = t.gcp.phase === 'standby' ? evidence?.backends.gcp?.up : null;
  return {
    'edge-worker': HEALTH[t.edge.phase],
    'cf-tunnel': HEALTH[t.phase], // only counts as up if something answers through it
    'node-oci': HEALTH[t.phase],
    'node-gcp': checked == null ? HEALTH[t.gcp.phase] : checked ? 'up' : 'down',
  };
}
