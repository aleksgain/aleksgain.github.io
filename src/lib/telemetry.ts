// Polls both backends from this browser, each on its own clock, so what the page
// says about them is what this visitor can reach. Neither one is required: the UI
// keeps the last real snapshot of the server and says how old it is.

import { GCP_URL } from './gcp';
import { timedGet } from './timing';

export interface ServiceStatus {
  name: string;
  state: 'up' | 'down' | 'unknown';
  uptimeSeconds: number | null;
  memoryMb: number | null;
}

/** Mirrors liveTelemetry in services/telemetry-api/collector.go. null = not measurable. */
export interface Snapshot {
  node: string;
  region: string;
  version: string;
  timestamp: string;
  arch: string;
  cpus: number;
  hostUptimeSeconds: number | null;
  cpuPercent: number | null;
  loadAvg1m: number | null;
  memoryUsedMb: number | null;
  memoryTotalMb: number | null;
  requestsLastMinute: number;
  history: { windowMinutes: number; cpu: number[]; memoryPct: number[] } | null;
  services: ServiceStatus[];
}

export type Phase = 'connecting' | 'live' | 'offline';

/** The top level is the OCI server; `edge` is the Worker, which has no host to report on. */
export interface TelemetryState {
  phase: Phase;
  snapshot: Snapshot | null;
  receivedAt: number | null;
  /** How long the last poll took from this browser. */
  latencyMs: number | null;
  edge: { phase: Phase; colo: string | null; version: string | null; latencyMs: number | null };
  /** Cloud Run. Only called when the other two are gone; `standby` until then. */
  gcp: { phase: Phase | 'standby'; latencyMs: number | null };
}

export const API_BASE: string = (import.meta.env.PUBLIC_API_BASE ?? 'https://api.alexkri.net').replace(/\/$/, '');
export const GCP_BASE: string = (import.meta.env.PUBLIC_GCP_BASE ?? GCP_URL).replace(/\/$/, '');
export const EDGE_BASE: string = (import.meta.env.PUBLIC_EDGE_BASE ?? 'https://edge.alexkri.net').replace(/\/$/, '');

const STORAGE_KEY = 'cp-last-snapshot-oci';
const LIVE_INTERVAL = 10_000;
const MAX_BACKOFF = 60_000;
const RETRY_DELAY = 1_000;

export const INITIAL_STATE: TelemetryState = { phase: 'connecting', snapshot: null, receivedAt: null, latencyMs: null, edge: { phase: 'connecting', colo: null, version: null, latencyMs: null }, gcp: { phase: 'standby', latencyMs: null } };

let state = INITIAL_STATE;
let started = false;
const listeners = new Set<() => void>();

function set(patch: Partial<TelemetryState>) {
  state = { ...state, ...patch };
  if (state.phase === 'live' || state.edge.phase === 'live') state.gcp = INITIAL_STATE.gcp;
  listeners.forEach((fn) => fn());
}

function isSnapshot(v: unknown): v is Snapshot {
  const s = v as Snapshot | null;
  return typeof s?.node === 'string' && typeof s.region === 'string' && Array.isArray(s.services);
}

function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (saved && isSnapshot(saved.snapshot) && typeof saved.receivedAt === 'number') {
      set({ snapshot: saved.snapshot, receivedAt: saved.receivedAt });
    }
  } catch {
    // No storage, or an old format: start empty.
  }
}

function poller(url: string, onAnswer: (body: unknown, ms: number) => void, onLost: () => void) {
  let timer: number | undefined;
  let failures = 0;
  let lastMs = 0;

  return async function pull() {
    window.clearTimeout(timer);
    if (document.hidden) return; // visibilitychange starts it again
    try {
      // Tells the backend how long the previous poll took: its only source of visitor latency.
      const res = await timedGet(`${url}${lastMs ? `?ms=${lastMs}` : ''}`, 4000);
      if (!res.ok) throw new Error('unexpected response');
      const ms = Math.round(res.ms * 10) / 10;
      onAnswer(JSON.parse(res.body), ms);
      lastMs = ms;
      failures = 0;
    } catch {
      failures++;
      lastMs = 0;
      if (failures > 1) onLost(); // one quick retry first
    }
    const delay =
      failures === 0
        ? LIVE_INTERVAL
        : failures === 1
          ? RETRY_DELAY
          : Math.min(MAX_BACKOFF, LIVE_INTERVAL * 2 ** (failures - 2)) * (0.8 + Math.random() * 0.4);
    window.clearTimeout(timer);
    timer = window.setTimeout(pull, delay);
  };
}

const polls = [
  poller(
    `${EDGE_BASE}/api/infra/live`,
    (body, latencyMs) => {
      const b = body as { node?: string; colo?: string | null; version?: string };
      if (b?.node !== 'edge') throw new Error('unexpected response');
      set({ edge: { phase: 'live', colo: b.colo ?? null, version: b.version ?? null, latencyMs } });
    },
    () => {
      set({ edge: { ...state.edge, phase: 'offline', latencyMs: null } });
      void fallback();
    }
  ),
  poller(
    `${API_BASE}/api/infra/live`,
    (body, latencyMs) => {
      if (!isSnapshot(body)) throw new Error('unexpected response');
      const receivedAt = Date.now();
      set({ phase: 'live', snapshot: body, receivedAt, latencyMs });
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ snapshot: body, receivedAt }));
      } catch {
        // Private mode or full storage: the in-memory copy is enough.
      }
    },
    () => {
      set({ phase: 'offline', latencyMs: null });
      void fallback();
    }
  ),
];

/** Asked each time one of the others fails, and only if both have. */
async function fallback() {
  if (state.phase !== 'offline' || state.edge.phase !== 'offline') return;
  try {
    const res = await timedGet(`${GCP_BASE}/api/trace`, 8000); // it may have to wake up
    if (!res.ok || JSON.parse(res.body).node !== 'gcp') throw new Error('unexpected response');
    set({ gcp: { phase: 'live', latencyMs: Math.round(res.ms * 10) / 10 } });
  } catch {
    set({ gcp: { phase: 'offline', latencyMs: null } });
  }
}

export function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  if (!started) {
    started = true;
    restore();
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) polls.forEach((pull) => void pull());
    });
    polls.forEach((pull) => void pull());
  }
  return () => listeners.delete(fn);
}

export const getState = (): TelemetryState => state;

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return m > 0 ? `${m}m` : `${s}s`;
}

/** Short status for the header strip and the rail. */
export function statusLabel({ phase, edge, gcp }: Pick<TelemetryState, 'phase' | 'edge' | 'gcp'>): string {
  if (phase === 'live' && edge.phase === 'live') return 'WORKER + SERVER LIVE';
  if (phase === 'live') return edge.phase === 'offline' ? 'SERVER ONLY' : 'SERVER LIVE';
  if (edge.phase === 'live') return phase === 'offline' ? 'WORKER ONLY' : 'WORKER LIVE';
  if (gcp.phase === 'live') return 'CLOUD RUN ONLY';
  return gcp.phase === 'offline' ? 'OFFLINE' : 'CONNECTING';
}

export function ageLabel(s: TelemetryState): string {
  if (s.receivedAt === null) return 'never seen';
  return `last seen ${formatDuration((Date.now() - s.receivedAt) / 1000)} ago`;
}
