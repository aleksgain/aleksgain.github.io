import { useSyncExternalStore } from 'react';
import type { Evidence } from './evidence';
import { API_BASE } from './telemetry';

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

async function load() {
  if (document.hidden) return;
  try {
    const res = await fetch(`${API_BASE}/api/evidence`, { cache: 'no-store', signal: AbortSignal.timeout(6000) });
    if (!res.ok) throw new Error(String(res.status));
    set({ phase: 'ready', data: (await res.json()) as Evidence });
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
