import { useSyncExternalStore } from 'react';
import type { Evidence } from './evidence';
import { API_BASE, EDGE_BASE } from './telemetry';

export interface EvidenceState {
  phase: 'loading' | 'ready' | 'offline';
  data: Evidence | null;
}

const INITIAL: EvidenceState = { phase: 'loading', data: null };
let state = INITIAL;
let started = false;
const listeners = new Set<() => void>();

function set(next: EvidenceState) {
  state = next;
  listeners.forEach((fn) => fn());
}

async function get(base: string): Promise<Evidence> {
  const res = await fetch(`${base}/api/evidence`, { cache: 'no-store', signal: AbortSignal.timeout(6000) });
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

async function load() {
  if (document.hidden) return;
  try {
    // The Worker knows both sides. If it is down, the server's own half will do.
    set({ phase: 'ready', data: await get(EDGE_BASE).catch(() => get(API_BASE)) });
  } catch {
    set({ phase: 'offline', data: state.data });
  }
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  if (!started) {
    started = true;
    void load();
    window.setInterval(load, 60_000);
  }
  return () => listeners.delete(fn);
}

/** Drill results and aggregates, shared by every widget on the page. */
export const useEvidence = (): EvidenceState => useSyncExternalStore(subscribe, () => state, () => INITIAL);
