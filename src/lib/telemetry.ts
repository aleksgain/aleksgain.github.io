// One poller shared by every widget on the page. The API is optional: when it is
// unreachable the UI keeps the last real snapshot and says how old it is.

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

export interface TelemetryState {
  phase: 'connecting' | 'live' | 'offline';
  snapshot: Snapshot | null;
  receivedAt: number | null;
  /** How long the last poll took from this browser. */
  latencyMs: number | null;
}

export const API_BASE: string = (import.meta.env.PUBLIC_API_BASE ?? 'https://api.alexkri.net').replace(/\/$/, '');

const STORAGE_KEY = 'cp-last-snapshot';
const LIVE_INTERVAL = 10_000;
const MAX_BACKOFF = 60_000;
const RETRY_DELAY = 1_000;

export const INITIAL_STATE: TelemetryState = { phase: 'connecting', snapshot: null, receivedAt: null, latencyMs: null };

let state = INITIAL_STATE;
let timer: number | undefined;
let failures = 0;
let lastMs = 0;
let started = false;
const listeners = new Set<() => void>();

function set(patch: Partial<TelemetryState>) {
  state = { ...state, ...patch };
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

async function pull() {
  window.clearTimeout(timer);
  if (document.hidden) return; // visibilitychange starts it again

  try {
    // Tells the API how long the previous poll took: its only source of visitor latency.
    const res = await timedGet(`${API_BASE}/api/infra/live${lastMs ? `?ms=${lastMs}` : ''}`, 4000);
    const body: unknown = res.ok ? JSON.parse(res.body) : null;
    if (!isSnapshot(body)) throw new Error('unexpected response');
    lastMs = Math.round(res.ms * 10) / 10;
    failures = 0;
    const receivedAt = Date.now();
    set({ phase: 'live', snapshot: body, receivedAt, latencyMs: lastMs });
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ snapshot: body, receivedAt }));
    } catch {
      // Private mode or full storage: the in-memory copy is enough.
    }
  } catch {
    failures++;
    lastMs = 0;
    // One quick retry first: during a failover the other node may answer.
    if (failures > 1) set({ phase: 'offline', latencyMs: null });
  }

  const delay =
    failures === 0
      ? LIVE_INTERVAL
      : failures === 1
        ? RETRY_DELAY
        : Math.min(MAX_BACKOFF, LIVE_INTERVAL * 2 ** (failures - 2)) * (0.8 + Math.random() * 0.4);
  window.clearTimeout(timer);
  timer = window.setTimeout(pull, delay);
}

export function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  if (!started) {
    started = true;
    restore();
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) void pull();
    });
    void pull();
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
export function statusLabel(s: TelemetryState): string {
  if (s.phase === 'live') return `LIVE · NODE ${s.snapshot?.node.toUpperCase()}`;
  if (s.phase === 'connecting') return 'CONNECTING';
  return 'OFFLINE';
}

export function ageLabel(s: TelemetryState): string {
  if (s.receivedAt === null) return 'no data yet';
  return `last seen ${formatDuration((Date.now() - s.receivedAt) / 1000)} ago`;
}
