import { useSyncExternalStore } from 'react';
import { INITIAL_STATE, getState, subscribe, type TelemetryState } from './telemetry';

export function useTelemetry(): TelemetryState {
  return useSyncExternalStore(subscribe, getState, () => INITIAL_STATE);
}
